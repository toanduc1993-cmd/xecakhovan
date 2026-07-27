const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { optimizeOrder } = require('../lib/tsp');
const { normalizeVisitWeekdays } = require('../lib/route_bridge');
const { freqToWeeks } = require('../lib/freq');
const { buildRoutePointHistory } = require('../lib/route_history');
const { decodePolyline } = require('../lib/polyline');
const { customerCoords } = require('../lib/points');
const required = true;

/**
 * rt.route — Tuyến viếng thăm (header). Tách biệt hoàn toàn với tp.route (tuyến giao hàng).
 */
class RtRoute extends Model {
    constructor(db) {
        super('rt_route', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            code: { datatype: DATATYPES.SHORT_STRING, unique: true, required, label: 'Mã tuyến' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên tuyến' },
            area: { datatype: DATATYPES.STRING, label: 'Địa bàn' },
            active: { datatype: DATATYPES.BOOLEAN, required, default: 'true', label: 'Đang dùng' },
            meta: { datatype: DATATYPES.JSONB, label: 'Meta' },
            // Trường cấp tuyến (guide 22). Tần suất/thứ per điểm bán vẫn ở rt.route.line.
            region: { datatype: 'VARCHAR(50)', label: 'Vùng/Nhóm' },
            unlimited: { datatype: DATATYPES.BOOLEAN, required, default: 'false', label: 'Không giới hạn' },
            visit_weekdays: { datatype: DATATYPES.JSONB, label: 'Ngày đi tuyến (thứ)' }, // int[] 2..8; []/[0] = không giới hạn
            start_date: { datatype: DATATYPES.DATE, label: 'Ngày bắt đầu' },
        }, db);
        this._query_search_fields = ['code', 'name', 'area', 'region'];
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            copy: auth.MANAGE,
            optimize: auth.MANAGE,
            list: auth.VIEW,
            route_points: auth.VIEW,
            route_point_history: auth.VIEW,
            route_directions: auth.VIEW,
            delete_preview: auth.MANAGE,
        };
    }

    /**
     * #1/#2/#4 — Danh sách tuyến enriched cho màn web admin (bám pattern rt.customer.ext.points).
     * Mỗi row có saleman_names (NV phụ trách đang hiệu lực) + point_count (số điểm bán active) + active.
     * arg { q?, limit?, offset? } → { rows, total, limit, offset }.
     */
    async list(arg) {
        arg = arg || {};
        const limit = Math.min(parseInt(arg.limit, 10) || 50, 200);
        const offset = parseInt(arg.offset, 10) || 0;
        const domains = [];
        if (arg.q && String(arg.q).trim()) {
            const q = `%${String(arg.q).trim()}%`;
            domains.push('|', '|', ['code', 'ILIKE', q], ['name', 'ILIKE', q], ['area', 'ILIKE', q]);
        }
        const [routes, total] = await Promise.all([
            this.search(domains, { orderBy: 'code ASC', limit, offset }),
            this.count(domains),
        ]);
        if (!routes.length) return { rows: [], total: 0, limit, offset };

        const ids = routes.map((r) => r.id);
        const [salemen, counts] = await Promise.all([
            this._salemen_by_route(ids),
            this._point_count_by_route(ids),
        ]);
        const rows = routes.map((r) => ({
            id: r.id, code: r.code, name: r.name, area: r.area, active: r.active,
            // Trường cấp tuyến (guide 22). unlimited=true → bỏ qua visit_weekdays khi hiển thị.
            region: r.region || '',
            unlimited: !!r.unlimited,
            visit_weekdays: r.unlimited ? [] : (Array.isArray(r.visit_weekdays) ? r.visit_weekdays : []),
            start_date: r.start_date || null,
            saleman_names: (salemen[r.id] || []).join(', ') || '—',
            point_count: counts[r.id] || 0,
        }));
        return { rows, total, limit, offset };
    }

    /**
     * #1 — {routeId: [tên NV,...]} từ rt.route.assignment đang hiệu lực (to_date null hoặc ≥ hôm nay),
     * include saleman.name. Soft-fail. Dedup tên theo từng tuyến, giữ thứ tự xuất hiện.
     */
    async _salemen_by_route(ids) {
        const out = {};
        if (!ids.length) return out;
        try {
            const Assign = this.db.getModel('rt.route.assignment');
            const today = new Date().toISOString().slice(0, 10);
            const rows = await Assign.search(
                ['&', ['route', 'IN', ids], '|', ['to_date', '=', null], ['to_date', '>=', today]],
                { includes: ['saleman'], fields: ['*', 'saleman.name'], limit: 100000 }
            );
            for (const a of rows) {
                const name = a.saleman_name || '';
                if (!name) continue;
                if (!out[a.route]) out[a.route] = [];
                if (!out[a.route].includes(name)) out[a.route].push(name);
            }
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message }, 'rt.route.list NV phụ trách soft-fail');
        }
        return out;
    }

    /** #2 — {routeId: số điểm bán active} từ rt.route.line (route IN ids, active). Soft-fail. */
    async _point_count_by_route(ids) {
        const out = {};
        if (!ids.length) return out;
        try {
            const Line = this.db.getModel('rt.route.line');
            const rows = await Line.search([['route', 'IN', ids], ['active', '=', true]], { fields: ['route'], limit: 100000 });
            for (const l of rows) out[l.route] = (out[l.route] || 0) + 1;
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message }, 'rt.route.list số điểm bán soft-fail');
        }
        return out;
    }

    /**
     * #5 — Khóa mã tuyến + chống trùng:
     * - Tạo mới: kiểm trùng `code` chủ động → ném lỗi thân thiện (không để lộ lỗi unique thô Postgres).
     * - Cập nhật: KHÔNG cho đổi `code` (bỏ qua field code trong payload).
     */
    async write(args, options) {
        args = args || {};
        const isNew = !args.id;
        // Chuẩn hoá trường cấp tuyến: unlimited=true → bỏ qua visit_weekdays (lưu []); chuẩn 2..8.
        // Core chưa serialize JSONB → truyền chuỗi JSON cho cột visit_weekdays (như rt.route.line.weekdays).
        const norm = { ...args };
        if (Object.prototype.hasOwnProperty.call(norm, 'unlimited')) norm.unlimited = !!norm.unlimited;
        if (norm.unlimited === true) {
            norm.visit_weekdays = '[]';
        } else if (Object.prototype.hasOwnProperty.call(norm, 'visit_weekdays')) {
            norm.visit_weekdays = JSON.stringify(normalizeVisitWeekdays(norm.visit_weekdays));
        }

        let result;
        if (isNew) {
            const code = String(norm.code || '').trim();
            if (!code) throw new Error('Thiếu mã tuyến');
            const dup = await this.first([['code', '=', code]]);
            if (dup) throw new Error(`Mã tuyến "${code}" đã tồn tại`);
            result = await this._write(Object.assign({}, norm, { code }), options);
        } else {
            // Update: không cho đổi mã — loại bỏ code khỏi payload để giữ nguyên giá trị gốc.
            const rest = { ...norm };
            delete rest.code; // update: không cho đổi mã tuyến
            result = await this._write(rest, options);
            // Cờ "Không giới hạn" đổi → rebuild bt_saleman_route (App pilot) để KH hiện đúng ngày.
            if (Object.prototype.hasOwnProperty.call(args, 'unlimited') && args.id != null) {
                try { await this.db.getModel('rt.route.line').syncBtRoute(args.id); } catch (e) { /* best-effort */ }
            }
        }
        if (result && typeof result.visit_weekdays === 'string') {
            try { result.visit_weekdays = JSON.parse(result.visit_weekdays); } catch (e) { /* giữ nguyên */ }
        }
        return result;
    }

    /**
     * Xem trước hậu quả khi XÓA CỨNG tuyến — view dựng hộp xác nhận có SỐ THẬT.
     * arg { id } → { route, point_count, assignment_count, visit_count, open_visit_count, has_open_visit }.
     */
    async delete_preview(arg) {
        arg = arg || {};
        const id = parseInt(arg.id, 10);
        if (!id) throw new Error('Thiếu tuyến');
        const route = await this.first([['id', '=', id]]);
        if (!route) throw new Error('Không tìm thấy tuyến');
        const Line = this.db.getModel('rt.route.line');
        const lines = await Line.search([['route', '=', id]], { fields: ['id'], limit: 100000 });
        const lineIds = lines.map((l) => l.id);
        const Assign = this.db.getModel('rt.route.assignment');
        const Visit = this.db.getModel('rt.visit');
        const [assignmentCount, visitCount, openVisitCount] = await Promise.all([
            Assign.count([['route', '=', id]]),
            lineIds.length ? Visit.count([['route_line', 'IN', lineIds]]) : 0,
            lineIds.length ? Visit.count([['route_line', 'IN', lineIds], ['status', 'IN', [0, 1]]]) : 0,
        ]);
        return {
            route: { id: route.id, code: route.code, name: route.name },
            point_count: lines.length,
            assignment_count: assignmentCount,
            visit_count: visitCount,
            open_visit_count: openVisitCount,
            has_open_visit: openVisitCount > 0,
        };
    }

    /**
     * XÓA CỨNG tuyến — override để KHÔNG dựa vào CASCADE của DB:
     * CASCADE xoá rt_route_line ở tầng CSDL → không đi qua rt.route.line.remove() → tombstone
     * KHÔNG được ghi → App sync_delta không biết điểm bán đã bị gỡ → KH ma trên máy sale.
     * Thứ tự: chặn nếu còn viếng thăm dở → gỡ line QUA MODEL (tombstone + sync bridge) →
     * gỡ assignment qua model (sys_log) → xoá rt_route → sys_log "Xóa tuyến" (dấu vết duy nhất).
     * rt_visit.route_line là SET NULL — lịch sử viếng thăm GIỮ NGUYÊN, chỉ mất liên kết tuyến.
     */
    async remove(domains, options) {
        const routes = await this.search(domains, { fields: ['id', 'code', 'name'], limit: 1000 });
        if (!routes.length) return super.remove(domains, options);
        const ids = routes.map((r) => r.id);

        const Line = this.db.getModel('rt.route.line');
        const lines = await Line.search([['route', 'IN', ids]], { fields: ['id', 'route'], limit: 100000 });
        if (lines.length) {
            const Visit = this.db.getModel('rt.visit');
            const open = await Visit.count([['route_line', 'IN', lines.map((l) => l.id)], ['status', 'IN', [0, 1]]]);
            if (open > 0) {
                const codes = routes.map((r) => r.code).join(', ');
                throw new Error(`Tuyến ${codes} đang có ${open} viếng thăm chưa kết thúc — cần kết thúc/huỷ các viếng thăm này trước khi xóa`);
            }
        }

        const pointsByRoute = {};
        for (const l of lines) pointsByRoute[l.route] = (pointsByRoute[l.route] || 0) + 1;
        for (const rid of ids) {
            if (pointsByRoute[rid]) await Line.remove([['route', '=', rid]], options);
        }
        const Assign = this.db.getModel('rt.route.assignment');
        await Assign.remove([['route', 'IN', ids]], options);

        const result = await super.remove(domains, options);
        const actor = this.user ? this.user.username : 'system';
        for (const r of routes) {
            await this.db.log(actor, 'Xóa tuyến', 'rt.route.delete',
                { route: r.id, code: r.code, name: r.name, points_removed: pointsByRoute[r.id] || 0 }, r.id);
        }
        return result;
    }

    /**
     * Import TUYẾN từ Excel (rows đã map qua lib/route_import.mapRouteRecord, kèm rec.row = số dòng).
     * dryRun → CHỈ kiểm tra, trả preview + summary, KHÔNG ghi. Trùng mã (DB hoặc trong file) → skip.
     * NV không tìm thấy → tuyến VẪN tạo, không gán, ghi cảnh báo (không chặn cả file).
     * Gọi từ controller.import_routes (đã req.required(MANAGE)) — không phơi qua execute.
     */
    async import_routes(arg) {
        const rows = (arg && arg.rows) || [];
        const dryRun = !!(arg && arg.dryRun);
        const Assign = this.db.getModel('rt.route.assignment');
        const salemanCache = {};
        const seenCodes = new Set();
        let created = 0;
        let skipped = 0;
        const errors = [];
        const warnings = [];
        const preview = [];
        let noSaleman = 0;

        for (const rec of rows) {
            const row = rec.row;
            try {
                if (rec.errors && rec.errors.length) {
                    errors.push({ row, code: rec.code, message: rec.errors.join('; ') });
                    if (dryRun) preview.push({ row, code: rec.code, name: rec.name, saleman: rec.saleman || '', status: 'error', message: rec.errors.join('; ') });
                    continue;
                }
                if (!rec.name) {
                    errors.push({ row, code: rec.code, message: 'Thiếu tên tuyến' });
                    if (dryRun) preview.push({ row, code: rec.code, name: '', saleman: rec.saleman || '', status: 'error', message: 'Thiếu tên tuyến' });
                    continue;
                }
                if (seenCodes.has(rec.code)) {
                    skipped += 1;
                    if (dryRun) preview.push({ row, code: rec.code, name: rec.name, saleman: rec.saleman || '', status: 'skip', message: 'Trùng mã với dòng phía trên trong file — sẽ bỏ qua' });
                    continue;
                }
                const exist = await this.first([['code', '=', rec.code]]);
                if (exist) {
                    skipped += 1;
                    if (dryRun) preview.push({ row, code: rec.code, name: rec.name, saleman: rec.saleman || '', status: 'skip', message: 'Trùng mã tuyến đã có — sẽ bỏ qua (không ghi đè)' });
                    continue;
                }
                seenCodes.add(rec.code);

                const salemanId = await this._resolve_saleman(rec.saleman, salemanCache);
                let warn = '';
                if (rec.saleman && !salemanId) {
                    warn = `Không tìm thấy nhân viên "${rec.saleman}" — tuyến được tạo KHÔNG gán NV`;
                    warnings.push({ row, code: rec.code, message: warn });
                    noSaleman += 1;
                }
                if (dryRun) {
                    preview.push({ row, code: rec.code, name: rec.name, saleman: rec.saleman || '', status: 'create', message: warn });
                    continue;
                }

                const route = await this.write({
                    code: rec.code,
                    name: rec.name,
                    region: rec.region,
                    area: rec.area,
                    unlimited: rec.unlimited,
                    visit_weekdays: rec.visit_weekdays,
                    start_date: rec.start_date,
                    active: rec.active,
                });
                if (salemanId) await Assign.write({ route: route.id, saleman: salemanId });
                created += 1;
            } catch (e) {
                errors.push({ row, code: rec.code, message: e.message });
                if (dryRun) preview.push({ row, code: rec.code, name: rec.name || '', saleman: rec.saleman || '', status: 'error', message: e.message });
            }
        }

        if (dryRun) {
            return {
                total: rows.length,
                dryRun: true,
                preview,
                summary: {
                    create: preview.filter((p) => p.status === 'create').length,
                    skip: skipped,
                    error: preview.filter((p) => p.status === 'error').length,
                    no_saleman: noSaleman,
                },
            };
        }
        return { total: rows.length, created, skipped, warnings, errors };
    }

    /** NV phụ trách theo username, fallback tên đầy đủ (chỉ khi khớp DUY NHẤT 1 người). Cache theo chuỗi. */
    async _resolve_saleman(ref, cache) {
        const key = String(ref || '').trim();
        if (!key) return null;
        if (cache[key] !== undefined) return cache[key];
        const User = this.db.getModel('user');
        let u = await User.first([['username', '=', key]]);
        if (!u) {
            const byName = await User.search([['name', '=', key]], { limit: 2 });
            u = byName.length === 1 ? byName[0] : null;
        }
        cache[key] = u ? u.id : null;
        return cache[key];
    }

    /** Lấy ma trận khoảng cách Goong (tái dùng transport/lib/directions). Key từ Admin (goong.api_key). */
    async _distance_matrix(points) {
        const Setting = this.db.getModel('res.setting');
        const enabled = await Setting.readStr('goong.enabled');
        const apiKey = await Setting.readStr('goong.api_key');
        if (enabled !== 'true' || !apiKey || apiKey === '-') {
            throw new Error('Chưa bật/cấu hình Goong (goong.enabled = true + goong.api_key trong Cấu hình)');
        }
        const DirectionsService = require('../../transport/lib/directions');
        const ds = new DirectionsService(apiKey);
        return ds.getDistanceMatrix(points);
    }

    async _line_points(routeId) {
        const Line = this.db.getModel('rt.route.line');
        const Cust = this.db.getModel('wh.customer');
        const lines = await Line.search([['route', '=', routeId], ['active', '=', true]], { orderBy: 'sequence ASC' });
        const ids = [...new Set(lines.map((l) => l.customer))];
        const custs = ids.length ? await Cust.search([['id', 'IN', ids]], { includes: ['address'], fields: ['*', 'address.lat', 'address.lng'] }) : [];
        // Toạ độ per-KH (rt_customer_ext) phủ lên address — bản đồ tuyến/directions/optimize.
        try {
            await this.db.getModel('rt.customer.ext').overlay_coords(custs);
        } catch (e) { /* thiếu model → dùng address */ }
        const byId = {};
        for (const c of custs) byId[c.id] = c;
        return lines.map((l) => {
            const c = byId[l.customer] || {};
            return { line: l, lat: c.address_lat ?? null, lng: c.address_lng ?? null };
        });
    }

    /**
     * T-BE-8.1 — eRouting: tối ưu thứ tự ghé điểm (Goong matrix + nearest-neighbor + 2-opt).
     * Cập nhật sequence; trả KPI trước/sau. Body: { route }
     */
    async optimize(arg) {
        arg = arg || {};
        const routeId = arg.route;
        const lp = await this._line_points(routeId);
        const usable = lp.filter((x) => x.lat != null && x.lng != null);
        if (usable.length < 2) {
            return { route: routeId, points: usable.length, before_distance_m: 0, after_distance_m: 0, order: usable.map((x) => x.line.id), message: 'Không đủ điểm có toạ độ để tối ưu' };
        }
        const matrix = await this._distance_matrix(usable.map((x) => ({ lat: x.lat, lng: x.lng })));
        const { order, before, after } = optimizeOrder(matrix, usable.length);

        const Line = this.db.getModel('rt.route.line');
        for (let pos = 0; pos < order.length; pos++) {
            const ln = usable[order[pos]].line;
            await Line.write({ id: ln.id, sequence: pos + 1 });
        }
        return {
            route: routeId,
            points: usable.length,
            before_distance_m: before,
            after_distance_m: after,
            order: order.map((i) => usable[i].line.id),
        };
    }

    /**
     * T-BE-5.3 — Sao chép tuyến: tạo tuyến mới (code/name mới) + nhân bản toàn bộ điểm bán.
     * Body: { id, code, name }
     */
    async copy(arg) {
        arg = arg || {};
        if (!arg.code) throw new Error('Thiếu mã tuyến mới');
        const src = await this.findById(arg.id);
        const newRoute = await this.write({
            code: arg.code,
            name: arg.name || `${src.name} (copy)`,
            area: src.area,
            region: src.region,
            unlimited: src.unlimited,
            visit_weekdays: Array.isArray(src.visit_weekdays) ? src.visit_weekdays : [],
            active: true,
        });
        const Line = this.db.getModel('rt.route.line');
        const lines = await Line.search([['route', '=', arg.id]]);
        for (const l of lines) {
            await Line.write({
                route: newRoute.id,
                customer: l.customer,
                freq: l.freq,
                weekdays: l.weekdays,
                sequence: l.sequence,
                active: l.active,
            });
        }
        return { id: newRoute.id, lines: lines.length };
    }

    /* ===================== Panel chi tiết tuyến (guide 23) ===================== */

    /**
     * Tab "Thông tin chung" + "Khách hàng" + "Bản đồ" panel tuyến. Trả header tuyến (gồm trường
     * cấp tuyến guide 22) + danh sách KH gộp rt.route.line (seq/freq/weekday) + wh.customer +
     * rt_customer_ext + nhóm KH, kèm tần suất tuần W1–W4 (freqToWeeks) và lat/lng cho bản đồ.
     * arg { route }.
     */
    async route_points(arg) {
        arg = arg || {};
        const routeId = parseInt(arg.route, 10);
        if (!routeId) throw new Error('Thiếu tuyến');
        const route = await this.first([['id', '=', routeId]]);
        if (!route) throw new Error('Không tìm thấy tuyến');

        const Line = this.db.getModel('rt.route.line');
        const lines = await Line.search([['route', '=', routeId], ['active', '=', true]], { orderBy: 'sequence ASC', limit: 100000 });
        const custIds = [...new Set(lines.map((l) => l.customer).filter((x) => x != null))];

        const Cust = this.db.getModel('wh.customer');
        const [salemen, custs, extById, groups] = await Promise.all([
            this._salemen_by_route([routeId]),
            custIds.length ? Cust.search([['id', 'IN', custIds]], {
                includes: ['address'],
                fields: ['*', 'address.lat', 'address.lng', 'address.line1', 'address.ward', 'address.district', 'address.province'],
                limit: 100000,
            }) : [],
            this._ext_by_customer(custIds),
            this._groups_by_customer(custIds),
        ]);
        const custById = {};
        for (const c of custs) custById[c.id] = c;

        const customers = lines.map((l) => {
            const c = custById[l.customer] || {};
            const ext = extById[l.customer] || {};
            // Toạ độ per-KH: ext ưu tiên, fallback res.address (helper dùng chung).
            const { lat, lng } = customerCoords(c, ext);
            const addr = c.address_raw || [c.address_line1, c.address_ward, c.address_district, c.address_province].filter(Boolean).join(', ');
            return {
                line_id: l.id, customer: l.customer, seq: l.sequence == null ? null : l.sequence,
                code: c.code || '', name: c.name || '', contact_number: c.contact_number || '', email: c.email || '',
                customer_type: ext.customer_type || '', area: ext.area || '', status: ext.status || '',
                group: groups[l.customer] || '', address: addr,
                freq: l.freq || '', weekday: Array.isArray(l.weekdays) ? l.weekdays : [],
                weeks: freqToWeeks(l.freq),
                lat: lat == null ? null : Number(lat), lng: lng == null ? null : Number(lng),
            };
        });

        return {
            route: {
                id: route.id, code: route.code, name: route.name, area: route.area || '',
                region: route.region || '', unlimited: !!route.unlimited,
                visit_weekdays: route.unlimited ? [] : (Array.isArray(route.visit_weekdays) ? route.visit_weekdays : []),
                start_date: route.start_date || null, active: !!route.active,
                saleman_names: (salemen[routeId] || []).join(', ') || '—',
                point_count: customers.length,
            },
            customers,
        };
    }

    /**
     * Tab "Lịch sử KH": nhật ký THÊM/BỚT điểm bán khỏi tuyến từ sys_log (rt.route.line +
     * rt.route.line.delete). arg { route, from?, to?, q? } → { rows: [{#,ma_kh,ten_kh,ngay,nguoi,hanh_dong}] }.
     */
    async route_point_history(arg) {
        arg = arg || {};
        const routeId = parseInt(arg.route, 10);
        if (!routeId) throw new Error('Thiếu tuyến');
        const Log = this.db.getModel('sys.log');
        const logs = await Log.search(
            [['category', 'IN', ['rt.route.line', 'rt.route.line.delete']]],
            { orderBy: 'created_at ASC', limit: 20000 }
        );
        // KH ứng viên: customer ở các log TẠO line thuộc tuyến này (mọi line từng ở tuyến đều có log tạo).
        const custIds = [...new Set(logs
            .filter((l) => String(l.action || '').indexOf('tạo') === 0 && l.info && Number(l.info.route) === routeId && l.info.customer != null)
            .map((l) => l.info.customer))];
        const custById = {};
        if (custIds.length) {
            const custs = await this.db.getModel('wh.customer').search([['id', 'IN', custIds]], { fields: ['id', 'code', 'name'], limit: 100000 });
            for (const c of custs) custById[c.id] = { code: c.code, name: c.name };
        }
        const rows = buildRoutePointHistory(logs, { routeId, custById, from: arg.from || null, to: arg.to || null, q: arg.q || null });
        return { rows };
    }

    /**
     * Tab "Bản đồ" — lộ trình BÁM ĐƯỜNG qua Goong Directions (BE proxy, KHÔNG lộ goong.api_key).
     * Đọc điểm theo seq (_line_points), gọi Directions, decode overview_polyline → coords [lng,lat].
     * Cache theo (route + line/seq/có-toạ-độ) trên this.db để tiết kiệm quota; arg.refresh bỏ cache.
     * Mọi nhánh lỗi → { ok:false, reason, coords:[] } (client fallback nối thẳng) — KHÔNG ném.
     * arg { route, refresh? }.
     */
    async route_directions(arg) {
        arg = arg || {};
        const routeId = parseInt(arg.route, 10);
        if (!routeId) throw new Error('Thiếu tuyến');

        const lp = await this._line_points(routeId);
        const usable = lp.filter((x) => x.lat != null && x.lng != null);
        const skipped = await this._skipped_codes(lp);

        if (usable.length < 2) return { ok: false, reason: 'not_enough_points', coords: [], skipped };
        const MAX_WAYPOINTS = 25; // ngưỡng an toàn Directions (origin + waypoints)
        if (usable.length > MAX_WAYPOINTS) return { ok: false, reason: 'too_many', coords: [], skipped };

        // optimize=true → XEM TRƯỚC thứ tự ghé ngắn nhất (KHÔNG ghi sequence). Cache tách theo cờ.
        const optimize = !!arg.optimize;
        // Cache theo nội dung tuyến (line id + seq + có toạ độ) + cờ optimize. Đổi seq/thêm/bớt/toạ độ → miss.
        const cacheKey = (optimize ? 'opt:' : '') + lp.map((x) => `${x.line.id}-${x.line.sequence}-${(x.lat != null && x.lng != null) ? 1 : 0}`).join(',');
        const cache = this.db._rt_directions_cache || (this.db._rt_directions_cache = new Map());
        if (!arg.refresh) {
            const hit = cache.get(`${routeId}:${optimize ? 'opt' : 'cur'}`);
            if (hit && hit.key === cacheKey) return hit.payload;
        }

        // Key services chỉ đọc server-side — guard như _distance_matrix (chặn khi tắt/“-”).
        const Setting = this.db.getModel('res.setting');
        const enabled = await Setting.readStr('goong.enabled');
        const apiKey = await Setting.readStr('goong.api_key');
        if (enabled !== 'true' || !apiKey || apiKey === '-') return { ok: false, reason: 'disabled', coords: [], skipped };

        try {
            // Thứ tự ghé: mặc định theo seq; optimize → Goong matrix + nearest-neighbor + 2-opt (KHÔNG lưu).
            let ordered = usable;
            if (optimize && usable.length >= 2) {
                const matrix = await this._distance_matrix(usable.map((x) => ({ lat: x.lat, lng: x.lng })));
                const { order } = optimizeOrder(matrix, usable.length);
                ordered = order.map((i) => usable[i]);
            }
            const ds = this._directions_service(apiKey);
            const origin = { lat: ordered[0].lat, lng: ordered[0].lng };
            const waypoints = ordered.slice(1).map((x) => ({ lat: x.lat, lng: x.lng }));
            const dir = await ds.getDirections(origin, waypoints);
            const coords = decodePolyline(dir.overview_polyline || '', 5);
            if (!coords.length) return { ok: false, reason: 'api_error', detail: 'Goong không trả lộ trình (overview_polyline rỗng)', coords: [], skipped };
            const payload = {
                ok: true,
                coords,
                total_distance_m: dir.total_distance || 0,
                total_duration_s: dir.total_duration || 0,
                skipped,
                optimized: optimize,
                order: ordered.map((x) => x.line.id), // thứ tự line (đánh số lại pin phía client)
            };
            cache.set(`${routeId}:${optimize ? 'opt' : 'cur'}`, { key: cacheKey, payload });
            return payload;
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message, routeId }, 'rt.route.route_directions Goong lỗi');
            // Phơi message lỗi (KHÔNG chứa api_key) để chẩn đoán: 401/403=key sai loại, 429=hết quota...
            return { ok: false, reason: 'api_error', detail: String((e && e.message) || 'lỗi không xác định').slice(0, 200), coords: [], skipped };
        }
    }

    /** Mã KH của các điểm thiếu toạ độ (cho client đánh dấu "chưa có toạ độ"). */
    async _skipped_codes(lp) {
        const ids = (lp || []).filter((x) => x.lat == null || x.lng == null).map((x) => x.line && x.line.customer).filter((x) => x != null);
        if (!ids.length) return [];
        const custs = await this.db.getModel('wh.customer').search([['id', 'IN', ids]], { fields: ['id', 'code'], limit: 100000 });
        return custs.map((c) => c.code).filter(Boolean);
    }

    /** Seam tạo DirectionsService (override được trong test để mock Goong). */
    _directions_service(apiKey) {
        const DirectionsService = require('../../transport/lib/directions');
        return new DirectionsService(apiKey);
    }

    /** {customerId: rt_customer_ext record} cho danh sách KH của tuyến. Soft-fail. */
    async _ext_by_customer(custIds) {
        const out = {};
        if (!custIds.length) return out;
        try {
            const Ext = this.db.getModel('rt.customer.ext');
            const rows = await Ext.search([['customer', 'IN', custIds]], { limit: 100000 });
            for (const r of rows) out[r.customer] = r;
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message }, 'rt.route.route_points ext soft-fail');
        }
        return out;
    }

    /** {customerId: 'Nhóm A, Nhóm B'} qua sale.customer.group. Soft-fail. */
    async _groups_by_customer(custIds) {
        const out = {};
        if (!custIds.length) return out;
        try {
            const Member = this.db.getModel('sale.customer.group.member');
            const members = await Member.search([['customer', 'IN', custIds]], {
                includes: ['customer_group'], fields: ['*', 'customer_group.name'], limit: 100000,
            });
            for (const m of members) {
                const name = m.customer_group_name || '';
                if (!name) continue;
                out[m.customer] = out[m.customer] ? `${out[m.customer]}, ${name}` : name;
            }
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message }, 'rt.route.route_points nhóm KH soft-fail');
        }
        return out;
    }
}

module.exports = RtRoute;

const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { optimizeOrder } = require('../lib/tsp');
const { normalizeVisitWeekdays } = require('../lib/route_bridge');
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
        const byId = {};
        for (const c of custs) byId[c.id] = c;
        return lines.map((l) => {
            const c = byId[l.customer] || {};
            return { line: l, lat: c.address_lat ?? c.lat ?? null, lng: c.address_lng ?? c.lng ?? null };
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
}

module.exports = RtRoute;

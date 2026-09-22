const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { isAdminUser } = require('../lib/admin_user');
const { buildPointRows, splitCustomerFields, buildHistoryRows, customerCoords, normalizeCustomerFields, normalizePosType, normalizeExternalCode } = require('../lib/points');
// Phân khúc N1–N4 → nhóm thực: dùng CHUNG helper với App (btnet là chủ sở hữu cấu hình segments).
const { parseSegments, segmentOfCustomer, resolveSegmentGroup, applySegmentGroup } = require('../../btnet/lib/segments');
const { normalizeAdmin } = require('../lib/import_points');
const { resolveCoords, sleep, GEOCODE_THROTTLE_MS } = require('../lib/geocode');
const { routesOfCustomer } = require('../lib/route_membership');
const { notesByVisit } = require('../lib/visit_notes');
const { photoIdOf } = require('../lib/reports');
const required = true;

/**
 * rt.customer.ext — Hồ sơ điểm bán mở rộng (1-1 với wh.customer) cho màn "Quản lý điểm bán" DMS.
 * Giữ các trường KHÔNG có trên wh.customer (theo khach_hang.xlsx): loại KH, trạng thái,
 * địa chỉ giao hàng, khu vực, người liên hệ, chức vụ. Tách riêng để không đụng model dùng chung.
 * Các trường còn lại của màn lấy từ wh.customer/res.address/sale.customer.group/rt.route (method points).
 */
class RtCustomerExt extends Model {
    constructor(db) {
        super('rt_customer_ext', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            customer: { datatype: DATATYPES.INTEGER, required, unique: true, label: 'Điểm bán', relationship: { model: 'wh.customer', ondelete: 'CASCADE' } },
            customer_type: { datatype: DATATYPES.SHORT_STRING, label: 'Loại KH' },
            status: { datatype: DATATYPES.SHORT_STRING, required, default: "'active'", label: 'Trạng thái' },
            delivery_address: { datatype: DATATYPES.STRING_LONG, label: 'Địa chỉ giao hàng' },
            area: { datatype: DATATYPES.SHORT_STRING, label: 'Khu vực' },
            contact_name: { datatype: DATATYPES.STRING, label: 'Người liên hệ' }, // = CHỦ CỬA HÀNG (34A tái dùng, không tạo cột mới)
            contact_title: { datatype: DATATYPES.SHORT_STRING, label: 'Chức vụ' },
            zalo_phone: { datatype: DATATYPES.SHORT_STRING, label: 'SĐT Zalo' },
            zalo_account: { datatype: DATATYPES.SHORT_STRING, label: 'Tên TK Zalo' },
            facebook_url: { datatype: DATATYPES.STRING, label: 'Link Facebook' },
            // Toạ độ CỬA HÀNG (per-KH) — KHÔNG dùng res_address.lat/lng vì find_or_create tái sử dụng
            // bản ghi địa chỉ (nhiều KH cùng ward+line1 dùng chung 1 res_address → ghi là đè cả loạt).
            lat: { datatype: DATATYPES.FLOAT, label: 'Vĩ độ' },
            lng: { datatype: DATATYPES.FLOAT, label: 'Kinh độ' },
            coords_accuracy_m: { datatype: DATATYPES.FLOAT, label: 'Độ chính xác GPS (m)' },
            coords_updated_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Cập nhật toạ độ lúc' },
            coords_updated_by: { datatype: DATATYPES.INTEGER, label: 'Người cập nhật toạ độ', relationship: { model: 'user' } },
            coords_source: { datatype: DATATYPES.SHORT_STRING, label: 'Nguồn toạ độ' }, // 'sale_gps' | 'geocode' | 'admin' | 'import' | 'address_migrated'
            coords_client_uuid: { datatype: DATATYPES.STRING, label: 'UUID lần cập nhật toạ độ (idempotent)' },
            // true = toạ độ address dùng chung (sai) — helper KHÔNG fallback, chờ sale đi lấy lại.
            coords_untrusted: { datatype: DATATYPES.BOOLEAN, required, default: 'false', label: 'Toạ độ không đáng tin' },
            // C2 — Loại điểm bán: 'btnet' (mặc định, rỗng ⇒ btnet) | 'vnpost' (≈ bưu điện xã cũ). KHÔNG seed.
            pos_type: { datatype: DATATYPES.SHORT_STRING, label: 'Loại điểm bán' },
            // C2 — Mã đơn vị VNPOST 6 số — KHOÁ GHÉP tồn kho btcom26 (C3). Chỉ dùng khi pos_type='vnpost';
            // unique trong phạm vi vnpost (index partial, migration 1792000000002). KHÔNG ép vào wh.customer.code.
            external_code: { datatype: DATATYPES.SHORT_STRING, label: 'Mã điểm VNPOST' },
        }, db);
    }

    /**
     * C2 — Chuẩn hoá + kiểm 2 trường loại điểm bán TRƯỚC khi ghi ext (mutate `data`):
     * - pos_type (nếu có gửi) → 'btnet'|'vnpost'.
     * - external_code: rỗng → null; phải 6 chữ số; chỉ giữ khi loại HIỆU LỰC là vnpost (btnet → null);
     *   không trùng với điểm vnpost khác (index partial ở DB là lưới cuối, đây là lỗi tiếng Việt rõ).
     * @param {object} data ext fields sắp ghi
     * @param {number|null} customerId KH đang sửa (loại trừ khỏi kiểm trùng)
     * @param {string|null} currentPosType loại hiện có (khi payload không gửi pos_type)
     */
    async _validate_pos_fields(data, customerId, currentPosType) {
        if (!data || (!('pos_type' in data) && !('external_code' in data))) return data;
        if ('pos_type' in data) data.pos_type = normalizePosType(data.pos_type);
        const eff = 'pos_type' in data ? data.pos_type : normalizePosType(currentPosType);
        if ('external_code' in data) {
            data.external_code = normalizeExternalCode(data.external_code);
        }
        if (eff !== 'vnpost') {
            if (data.external_code) throw new Error('Mã điểm VNPOST chỉ dùng cho điểm bán loại VNPOST');
            // LUÔN null hoá (kể cả payload không gửi external_code): đổi vnpost→btnet mà mã cũ nằm lại DB
            // thì đổi lại vnpost mã "sống lại" và index partial ném lỗi SQL thô nếu đã cấp cho điểm khác.
            data.external_code = null;
            return data;
        }
        if (data.external_code) {
            const dom = [['external_code', '=', data.external_code], ['pos_type', '=', 'vnpost']];
            if (customerId) dom.push(['customer', '<>', customerId]);
            const dup = await this.first(dom, { fields: ['customer'] });
            if (dup) throw new Error(`Mã điểm VNPOST ${data.external_code} đã dùng cho điểm bán #${dup.customer}`);
        }
        return data;
    }

    /**
     * 08/09 — QUY TẮC: điểm VNPOST có Mã KH (wh_customer.code) = Mã điểm VNPOST (external_code), hệ thống
     * KHÔNG sinh mã riêng. Kiểm mã chưa bị KH khác dùng; ném lỗi rõ. `exceptId` = chính KH đang sửa.
     */
    async _assert_customer_code_free(code, exceptId) {
        const Cust = this.db.getModel('wh.customer');
        const dom = [['code', '=', code]];
        if (exceptId) dom.push(['id', '<>', exceptId]);
        const dup = await Cust.first(dom, { fields: ['id', 'code', 'name'] });
        if (dup) throw new Error(`Mã ${code} đã dùng cho KH khác: ${dup.code} - ${dup.name || ''}`.trim());
    }

    /**
     * 08/09 — Đồng bộ Mã KH theo Mã điểm VNPOST cho KH ĐÃ CÓ (save_full / chuyển loại). Không đổi gì nếu đã bằng.
     * wh.customer.write() xoá `code` khi UPDATE → đi qua _write (core) có chủ đích, kèm sys_log.
     * Trả true nếu có đổi.
     */
    async _sync_customer_code(customerId, externalCode) {
        if (!externalCode) return false;
        const Cust = this.db.getModel('wh.customer');
        const cur = await Cust.first([['id', '=', customerId]], { fields: ['id', 'code', 'name'] });
        if (!cur || cur.code === externalCode) return false;
        await this._assert_customer_code_free(externalCode, customerId);
        await Cust._write({ id: customerId, code: externalCode });
        if (this.db.log) {
            await this.db.log(this.user ? this.user.username : 'system', 'Đổi Mã KH theo Mã điểm VNPOST', 'customer',
                { customer: customerId, from: cur.code, to: externalCode }, customerId);
        }
        return true;
    }

    /** C2 — tập customer id có ext pos_type='vnpost' (lọc 2 lối vào; BTNET = phần bù). */
    async _vnpost_customer_ids() {
        const rows = await this.search([['pos_type', '=', 'vnpost']], { fields: ['customer'], limit: 100000 });
        return [...new Set(rows.map((r) => r.customer).filter((x) => x != null))];
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            save: auth.MANAGE,
            save_full: auth.MANAGE,
            create_full: auth.MANAGE,
            set_status: auth.MANAGE,
            points: auth.VIEW,
            detail: auth.VIEW,
            history: auth.VIEW,
            missing_coords: auth.VIEW,
            set_coords: auth.MANAGE,
            coords_audit: auth.VIEW,
            coords_cleanup: auth.MANAGE,
            coords_todo: auth.VIEW,
            import_points: auth.MANAGE,
            convert_to_vnpost: auth.MANAGE, // 08/09 — import chuyển loại BTNET → VNPOST; trong method còn CHẶN chỉ Admin
            vnpost_stock_live: auth.VIEW, // C3 — tab Tồn kho panel điểm bán VNPOST (gọi btcom26 theo nhu cầu)
        };
    }

    /**
     * C3 — Tab "Tồn kho" panel điểm bán VNPOST: { customer, force? } → kết quả 1 điểm của lib/vnpost_stock_live
     * (ok/items/as_of/cached hoặc ok:false + reason/message). Không lưu tồn. Lỗi cấu hình provider → ok:false.
     */
    async vnpost_stock_live(arg) {
        const customer = parseInt(arg && arg.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        const { fetchStockFor, getBtcom26Provider } = require('../lib/vnpost_stock_live');
        let provider;
        try {
            provider = await getBtcom26Provider(this.db);
        } catch (e) {
            return { customer, ok: false, reason: 'upstream_auth', message: e.message };
        }
        const r = await fetchStockFor(this.db, provider, [customer], { force: !!(arg && arg.force) });
        return Object.assign({ server_time: r.server_time }, r.results[0] || { customer, ok: false, reason: 'no_external_code' });
    }

    /**
     * upsert_by_customer(customer, fields) — CỔNG GHI DUY NHẤT của rt_customer_ext (PHẦN B).
     * ORM kiểm `required` TRƯỚC insert và KHÔNG tự áp default → INSERT thiếu status /
     * coords_untrusted ném `Trường "..." là bắt buộc` (chính là lỗi approve/coords bị che).
     * - INSERT (KH chưa có dòng ext): tự bù status='active' + coords_untrusted=false nếu thiếu.
     * - UPDATE: KHÔNG đụng status/coords_untrusted hiện có (không hồi sinh KH inactive)
     *   trừ khi caller truyền tường minh.
     */
    async upsert_by_customer(customer, fields, options) {
        const cid = parseInt(customer, 10);
        if (!cid) throw new Error('Thiếu điểm bán');
        const existed = await this.first([['customer', '=', cid]]);
        const data = Object.assign({}, fields, { customer: cid });
        if (existed) {
            data.id = existed.id;
        } else {
            if (data.status == null || data.status === '') data.status = 'active';
            if (data.coords_untrusted == null) data.coords_untrusted = false;
        }
        return this.write(data, options);
    }

    /**
     * 08/09 — Import CHUYỂN LOẠI sang VNPOST: rows [{ code, external_code }], dryRun.
     * KH tạo trước khi tách loại (đang BTNET) → pos_type='vnpost' + external_code; SAU CHUYỂN Mã KH = Mã điểm VNPOST.
     * Cột mã điểm để trống → lấy Mã KH hiện tại nếu đã đúng dạng (000010, 000010.HA…), không thì dòng lỗi.
     * - Không tìm thấy Mã KH → 'invalid' (dòng khác vẫn xử lý). Mã VNPOST sai/trùng (hệ thống hoặc trong file) → 'invalid'.
     * - Đã VNPOST cùng mã (hoặc file không cho mã) → 'skip'; đã VNPOST mã khác → 'update' (đổi mã).
     * - Ghi qua CỔNG DUY NHẤT upsert_by_customer sau _validate_pos_fields (không tạo KH mới, không đụng trường khác).
     * Trả dryRun: { preview:[{row, code, name, status, message}], summary:{total, convert, update, skip, invalid} }
     *      ghi:  { converted, updated, skipped, errors:[{row, code, message}] }.
     */
    async convert_to_vnpost(arg) {
        // Chỉ Admin (cờ core admin HOẶC nhóm quyền Administrator) — kiểm ngay trong method để gọi RPC thẳng cũng không qua.
        if (!(await isAdminUser(this.db, this.user))) throw new Error('Chức năng chuyển loại điểm bán chỉ dành cho Admin');
        arg = arg || {};
        const rows = Array.isArray(arg.rows) ? arg.rows : [];
        const dryRun = !!arg.dryRun;
        const Cust = this.db.getModel('wh.customer');
        const preview = [];
        const errors = [];
        const summary = { total: rows.length, convert: 0, update: 0, skip: 0, invalid: 0 };
        let converted = 0, updated = 0, skipped = 0;
        const usedExternal = new Map(); // external_code → customer id (đang dùng trong hệ thống)
        const ex = await this.search([['pos_type', '=', 'vnpost'], ['external_code', '<>', null]], { fields: ['customer', 'external_code'], limit: 100000 });
        for (const e of ex) if (e.external_code) usedExternal.set(String(e.external_code), e.customer);
        const inFile = new Set();
        const seenCodes = new Set();
        const bad = (i, r, message) => { summary.invalid += 1; if (dryRun) preview.push({ row: i + 2, code: r.code || '', name: '', status: 'invalid', message }); else errors.push({ row: i + 2, code: r.code || '', message }); };
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i] || {};
            const code = String(r.code || '').trim();
            if (!code) { bad(i, r, 'Thiếu Mã KH'); continue; }
            if (seenCodes.has(code.toLowerCase())) { bad(i, r, 'Mã KH lặp lại trong file'); continue; }
            seenCodes.add(code.toLowerCase());
            let externalCode = null;
            try { externalCode = normalizeExternalCode(r.external_code); } catch (e) { bad(i, r, e.message); continue; }
            const cust = await Cust.first([['code', '=', code]], { fields: ['id', 'code', 'name'] });
            if (!cust) { bad(i, r, 'Không tìm thấy Mã KH trong hệ thống'); continue; }
            const ext = await this.first([['customer', '=', cust.id]], { fields: ['id', 'pos_type', 'external_code'] });
            const curType = normalizePosType(ext && ext.pos_type);
            const curCode = ext && ext.external_code ? String(ext.external_code) : null;
            if (!externalCode) {
                // Mã điểm để trống → giữ mã đang có: mã điểm hiện tại (đã VNPOST) hoặc Mã KH nếu đúng dạng.
                if (curCode) externalCode = curCode;
                else { try { externalCode = normalizeExternalCode(cust.code); } catch (e) { externalCode = null; } }
                if (!externalCode) { bad(i, r, `Thiếu Mã điểm VNPOST và Mã KH hiện tại (${cust.code}) không theo dạng 6 số — mã này sẽ là Mã KH`); continue; }
            }
            const owner = usedExternal.get(externalCode);
            if (owner != null && owner !== cust.id) { bad(i, r, `Mã điểm VNPOST ${externalCode} đã dùng cho điểm bán khác`); continue; }
            if (inFile.has(externalCode)) { bad(i, r, `Mã điểm VNPOST ${externalCode} trùng trong file`); continue; }
            if (externalCode !== cust.code) {
                const dupCode = await Cust.first([['code', '=', externalCode], ['id', '<>', cust.id]], { fields: ['id', 'code'] });
                if (dupCode) { bad(i, r, `Mã ${externalCode} đã là Mã KH của KH khác — không thể đổi mã`); continue; }
            }
            inFile.add(externalCode);
            const renames = externalCode !== cust.code ? ` · Mã KH ${cust.code} → ${externalCode}` : '';
            let status, message;
            if (curType === 'vnpost' && externalCode === curCode && externalCode === cust.code) {
                status = 'skip'; message = `Đã là VNPOST (mã ${curCode}) — bỏ qua`;
            } else if (curType === 'vnpost') {
                status = 'update'; message = `Đã là VNPOST — mã điểm ${curCode || '—'} → ${externalCode}${renames}`;
            } else {
                status = 'convert'; message = `BTNET → VNPOST · mã ${externalCode}${renames}`;
            }
            summary[status] += 1;
            if (dryRun) { preview.push({ row: i + 2, code: cust.code, name: cust.name || '', status, message }); continue; }
            if (status === 'skip') { skipped += 1; continue; }
            try {
                const data = { pos_type: 'vnpost', external_code: externalCode };
                await this._validate_pos_fields(data, cust.id, curType);
                await this.upsert_by_customer(cust.id, data);
                await this._sync_customer_code(cust.id, externalCode);
                if (status === 'update') updated += 1; else converted += 1;
                if (this.db.log) {
                    await this.db.log(this.user ? this.user.username : 'system', 'Chuyển loại điểm bán sang VNPOST', 'customer.ext',
                        { customer: cust.id, code: cust.code, from: curType, external_code: data.external_code }, cust.id);
                }
            } catch (e) {
                errors.push({ row: i + 2, code: cust.code, message: e.message });
            }
        }
        if (dryRun) return { preview, summary };
        return { converted, updated, skipped, errors };
    }

    /* ===================== Import backup DMS (điểm bán) ===================== */

    /** Lazy-load + cache các entity con của 1 parent (kèm tên đã chuẩn hoá để so khớp). */
    async _entity_children(ctx, parentId) {
        if (!ctx.children[parentId]) {
            const r = await this.pool.query('SELECT id, name FROM res_address_entity WHERE parent = $1', [parentId]);
            ctx.children[parentId] = r.rows.map((e) => ({ id: e.id, _norm: normalizeAdmin(e.name) }));
        }
        return ctx.children[parentId];
    }

    /**
     * Resolve ward_id từ tên Tỉnh/Quận/Phường (backup DMS) qua res_address_entity.
     * Khớp theo tên đã bỏ prefix + bỏ dấu. Thử Phường thẳng dưới Tỉnh (2 cấp), nếu không
     * có thì qua Quận/Huyện (3 cấp). Không khớp → null.
     */
    async _resolve_ward_id(ctx, p) {
        const np = normalizeAdmin(p.province);
        const nw = normalizeAdmin(p.ward);
        if (!np || !nw) return null;
        const provId = ctx.provinces[np];
        if (!provId) return null;
        const lvl2 = await this._entity_children(ctx, provId);
        const direct = lvl2.find((e) => e._norm === nw);
        if (direct) return direct.id;
        const nd = normalizeAdmin(p.district);
        if (nd) {
            const dist = lvl2.find((e) => e._norm === nd);
            if (dist) {
                const lvl3 = await this._entity_children(ctx, dist.id);
                const w = lvl3.find((e) => e._norm === nw);
                if (w) return w.id;
            }
        }
        return null;
    }

    /**
     * import_points({ rows }) — tạo điểm bán mới từ backup DMS (đã map qua lib/import_points).
     * Trùng Mã KH → BỎ QUA (không ghi đè). Resolve địa chỉ → res.address (find_or_create);
     * không resolve được → vẫn tạo KH, chỉ thiếu địa chỉ hành chính (đếm unresolved_address).
     * Tạo wh.customer (code/name/SĐT/email/address_raw/meta) + rt_customer_ext (loại/trạng thái/…).
     * KH import được gắn nhóm "DMS import" + meta.dms_import.source='dms_backup' để dễ tách báo cáo.
     */
    async import_points(arg) {
        const rows = (arg && arg.rows) || [];
        // dryRun = XEM TRƯỚC: chỉ kiểm tra từng dòng (trùng mã → bỏ qua, thiếu địa chỉ hành chính…)
        // và trả preview + summary, KHÔNG tạo điểm bán, KHÔNG tạo nhóm DMS. Dùng cho bước "xem trước".
        const dryRun = !!(arg && arg.dryRun);
        // C2 — lối vào import: 'btnet' (mặc định) | 'vnpost' → mọi điểm import qua đây TỰ GÁN pos_type.
        // VNPOST: bắt buộc "Mã điểm VNPOST" 6 số, không trùng (trong DB lẫn trong file) → thiếu/sai = dòng lỗi.
        const posType = normalizePosType(arg && arg.pos_type);
        const usedExternal = new Set();
        if (posType === 'vnpost') {
            const ex = await this.search([['pos_type', '=', 'vnpost'], ['external_code', '<>', null]], { fields: ['external_code'], limit: 100000 });
            for (const e of ex) if (e.external_code) usedExternal.add(String(e.external_code));
        }
        const Cust = this.db.getModel('wh.customer', this.user ? { user: this.user } : undefined);
        const Address = this.db.getModel('res.address');

        const ctx = { provinces: {}, children: {} };
        const pr = await this.pool.query("SELECT id, name FROM res_address_entity WHERE parent IS NULL");
        for (const e of pr.rows) {
            ctx.provinces[normalizeAdmin(e.name)] = e.id;
        }

        // Nhãn KH đến từ backup DMS: nhóm "DMS import" (find-or-create) — hiện ở cột Nhóm KH +
        // lọc được trong báo cáo, KHÔNG đụng customer_type (giữ Loại KH thật). Bỏ qua khi dryRun.
        let dmsGroupId = null;
        if (!dryRun) {
            const Group = this.db.getModel('sale.customer.group');
            let dmsGroup = await Group.first([['code', '=', 'DMS_IMPORT']]);
            if (!dmsGroup) {
                dmsGroup = await Group.write({ code: 'DMS_IMPORT', name: 'DMS import' });
            }
            dmsGroupId = dmsGroup.id;
        }
        const now = new Date();

        let created = 0;
        let skipped = 0;
        let skippedPhone = 0;
        let unresolved = 0;
        let missingCoords = 0;
        const errors = [];
        const preview = [];
        for (let i = 0; i < rows.length; i++) {
            const p = rows[i];
            try {
                let externalCode = null;
                if (posType === 'vnpost' && p) {
                    // 08/09 — VNPOST: Mã KH = Mã điểm VNPOST (cột "Mã khách hàng" nếu có bị bỏ qua).
                    try {
                        externalCode = normalizeExternalCode(p.external_code);
                    } catch (e) {
                        externalCode = null;
                        if (dryRun) preview.push({ row: i + 2, code: p.code || '', name: p.name || '', status: 'invalid', message: e.message });
                        else errors.push({ row: i + 2, code: p.code || '', message: e.message });
                        continue;
                    }
                    if (!externalCode) {
                        const msg = 'Thiếu Mã điểm VNPOST (bắt đầu bằng 6 chữ số) — mã này chính là Mã KH';
                        if (dryRun) preview.push({ row: i + 2, code: p.code || '', name: p.name || '', status: 'invalid', message: msg });
                        else errors.push({ row: i + 2, code: p.code || '', message: msg });
                        continue;
                    }
                    if (usedExternal.has(externalCode)) {
                        const msg = `Mã điểm VNPOST ${externalCode} đã tồn tại (trong hệ thống hoặc trùng trong file)`;
                        if (dryRun) preview.push({ row: i + 2, code: p.code || externalCode, name: p.name || '', status: 'invalid', message: msg });
                        else errors.push({ row: i + 2, code: p.code || externalCode, message: msg });
                        continue;
                    }
                    usedExternal.add(externalCode);
                    p.code = externalCode; // Mã KH = Mã điểm VNPOST → "Trùng mã" bên dưới kiểm theo mã này
                }
                if (!p || !p.code) {
                    if (dryRun) preview.push({ row: i + 2, code: (p && p.code) || '', name: (p && p.name) || '', status: 'invalid', message: 'Thiếu mã khách hàng' });
                    continue;
                }
                const exist = await Cust.first([['code', '=', p.code]]);
                if (exist) {
                    skipped += 1;
                    if (dryRun) preview.push({ row: i + 2, code: p.code, name: p.name || '', status: 'skip', message: 'Trùng mã — sẽ bỏ qua' });
                    continue;
                }
                // Lỗ hổng #1 — chặn trùng SĐT (như save_full/create_customer): trùng → KHÔNG tạo.
                const phone = p.contact_number ? String(p.contact_number).trim() : '';
                if (phone) {
                    const dupPhone = await Cust.first([['contact_number', '=', phone]]);
                    if (dupPhone) {
                        skippedPhone += 1;
                        const msg = `Trùng SĐT với KH: ${dupPhone.code || ''} - ${dupPhone.name || ''}`;
                        if (dryRun) preview.push({ row: i + 2, code: p.code, name: p.name || '', status: 'skip', message: msg });
                        else errors.push({ row: i + 2, code: p.code, message: msg });
                        continue;
                    }
                }

                let addressId = null;
                let addrRec = null;
                const wardId = await this._resolve_ward_id(ctx, p);
                if (wardId) {
                    if (!dryRun) {
                        addrRec = await Address.find_or_create({ ward_id: wardId, line1: p.line1 || '' });
                        addressId = addrRec.id;
                    }
                } else {
                    unresolved += 1;
                }
                if (dryRun) {
                    // Ứng viên thiếu toạ độ: file không có lat/lng (geocode chỉ chạy ở lần ghi thật).
                    if (!(Number(p.lat) && Number(p.lng))) missingCoords += 1;
                    preview.push({ row: i + 2, code: p.code, name: p.name || '', status: 'create', message: wardId ? '' : 'Thiếu địa chỉ hành chính (vẫn tạo, chưa gắn toạ độ)' });
                    continue;
                }

                // Lỗ hổng #2 — gắn toạ độ per-KH vào rt_customer_ext (KHÔNG ghi res_address —
                // bản ghi địa chỉ DÙNG CHUNG nhiều KH, ghi vào là đè toạ độ cả loạt):
                // (1) lat/lng trong file ('import') → (2) thừa hưởng toạ độ addr trùng ('geocode')
                // → (3) geocode Goong ('geocode') → không được thì để trống, KHÔNG chặn import.
                let extCoords = null;
                const fLat = Number(p.lat), fLng = Number(p.lng);
                if (Number.isFinite(fLat) && Number.isFinite(fLng) && fLat !== 0 && fLng !== 0) {
                    extCoords = { lat: fLat, lng: fLng, source: 'import' };
                } else if (addrRec && addrRec.lat != null && addrRec.lng != null) {
                    // Địa chỉ trùng (KH cũ cùng chỗ) đã có toạ độ geocode → dùng lại, khỏi tốn quota.
                    extCoords = { lat: Number(addrRec.lat), lng: Number(addrRec.lng), source: 'geocode' };
                } else {
                    const geoText = [p.line1, p.ward, p.district, p.province].filter(Boolean).join(', ');
                    const coords = await resolveCoords(this.db, { address_raw: geoText }, { log: this.log, geocoder: this._geocoder });
                    if (coords.lat != null && coords.lng != null) {
                        extCoords = { lat: coords.lat, lng: coords.lng, source: 'geocode' };
                    }
                    // Goong tính quota theo request → giãn nhịp đúng số lần ĐÃ gọi API thật.
                    if (coords.geocoded) await sleep(GEOCODE_THROTTLE_MS);
                }
                if (!extCoords) missingCoords += 1;

                const custArgs = {
                    code: p.code,
                    name: p.name || p.code,
                    contact_number: p.contact_number || null,
                    email: p.email || null,
                    address_raw: p.line1 || null,
                    // Đánh dấu nguồn DMS: nhóm "DMS import" + meta.dms_import (giữ Hạn mức/thanh toán).
                    groups: [{ id: dmsGroupId }],
                    meta: { dms_import: Object.assign({ source: 'dms_backup', imported_at: now }, (p.meta && p.meta.dms_import) || {}) },
                };
                if (addressId) custArgs.address = addressId;
                const cust = await Cust.write(custArgs);

                await this.upsert_by_customer(cust.id, Object.assign({
                    customer_type: p.customer_type || null,
                    status: p.status || 'active',
                    delivery_address: p.delivery_address || null,
                    area: p.area || null,
                    contact_name: p.contact_name || null,
                    contact_title: p.contact_title || null,
                    pos_type: posType,
                    external_code: posType === 'vnpost' ? externalCode : null,
                }, extCoords ? {
                    lat: extCoords.lat, lng: extCoords.lng,
                    coords_source: extCoords.source, coords_updated_at: now,
                } : {}));
                created += 1;
            } catch (e) {
                errors.push({ row: i + 2, code: p && p.code, message: e.message });
                if (dryRun) preview.push({ row: i + 2, code: p && p.code, name: (p && p.name) || '', status: 'error', message: e.message });
            }
        }
        if (dryRun) {
            const willCreate = preview.filter((r) => r.status === 'create').length;
            return { total: rows.length, dryRun: true, preview, summary: { create: willCreate, skip: skipped, skip_phone: skippedPhone, missing_coords: missingCoords, invalid: preview.filter((r) => r.status === 'invalid').length, error: preview.filter((r) => r.status === 'error').length, unresolved_address: unresolved } };
        }
        return { total: rows.length, created, skipped, dup_phone: skippedPhone, missing_coords: missingCoords, unresolved_address: unresolved, errors };
    }

    /**
     * Phủ toạ độ EXT lên danh sách wh.customer đã join address (ghi đè address_lat/address_lng
     * bằng rt_customer_ext.lat/lng khi có) — để MỌI chỗ đọc `address_lat ?? lat` sẵn có nhận đúng
     * toạ độ per-KH mà không phải sửa từng công thức. Soft-fail: lỗi → giữ nguyên danh sách.
     * (Toạ độ cửa hàng ≠ toạ độ địa chỉ dùng chung — xem lib/points.customerCoords.)
     */
    async overlay_coords(customers) {
        const list = Array.isArray(customers) ? customers : [];
        const ids = list.map((c) => c && c.id).filter((x) => x != null);
        if (!ids.length) return list;
        try {
            const exts = await this.search([['customer', 'IN', ids]], { fields: ['customer', 'lat', 'lng', 'coords_source', 'coords_untrusted', 'pos_type', 'external_code'], limit: 100000 });
            const by = {};
            for (const e of exts) by[e.customer] = e;
            for (const c of list) {
                const e = by[c.id];
                // C2 — overlay loại điểm bán + mã VNPOST (KH không có ext ⇒ btnet) cho App/sync.
                c.pos_type = normalizePosType(e && e.pos_type);
                c.external_code = c.pos_type === 'vnpost' ? ((e && e.external_code) || null) : null;
                if (!e) continue;
                if (e.lat != null && e.lng != null) {
                    c.address_lat = e.lat;
                    c.address_lng = e.lng;
                    c.coords_source = e.coords_source || 'ext';
                } else if (e.coords_untrusted) {
                    // Toạ độ address dùng chung = sai → XOÁ khỏi row (cả 2 cặp field mà reader đọc)
                    // để mọi nơi hiện "chưa có toạ độ" thay vì toạ độ của KH khác.
                    c.address_lat = null;
                    c.address_lng = null;
                    c.lat = null;
                    c.lng = null;
                    c.coords_source = null;
                }
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.overlay_coords soft-fail — dùng toạ độ address');
        }
        return list;
    }

    /**
     * 4.3 — Rà điểm bán CHƯA CÓ TOẠ ĐỘ (ext KHÔNG có VÀ res.address cũng không): admin biết quy mô.
     * (KH import cũ không lat/lng → App hiện "Trong bán kính · Không xác định", geofence lọt lưới.)
     * @returns {{total: number, rows: {id, code, name}[]}} rows giới hạn 200 (AI-R19)
     */
    async missing_coords(arg) {
        arg = arg || {};
        const limit = Math.min(parseInt(arg.limit, 10) || 200, 200);
        const from = `FROM wh_customer c
                      LEFT JOIN res_address a ON a.id = c.address
                      LEFT JOIN rt_customer_ext e ON e.customer = c.id
                      WHERE (e.lat IS NULL OR e.lng IS NULL)
                        AND (c.address IS NULL OR a.lat IS NULL OR a.lng IS NULL
                             OR COALESCE(e.coords_untrusted, false))`;
        const total = await this.pool.query(`SELECT COUNT(*) AS n ${from}`);
        const rows = await this.pool.query({
            text: `SELECT c.id, c.code, c.name ${from} ORDER BY c.code ASC LIMIT $1`,
            values: [limit],
        });
        return { total: Number(total.rows[0].n) || 0, rows: rows.rows };
    }

    /** Tập customer id thiếu toạ độ (cho bộ lọc points coords=missing) — ext ưu tiên, fallback address. */
    async _missing_coords_ids() {
        const r = await this.pool.query(`SELECT c.id FROM wh_customer c
            LEFT JOIN res_address a ON a.id = c.address
            LEFT JOIN rt_customer_ext e ON e.customer = c.id
            WHERE (e.lat IS NULL OR e.lng IS NULL)
              AND (c.address IS NULL OR a.lat IS NULL OR a.lng IS NULL
                   OR COALESCE(e.coords_untrusted, false)) LIMIT 100000`);
        return r.rows.map((x) => x.id);
    }

    /* ===================== Rà soát toạ độ điểm bán (Cài đặt) ===================== */

    // Điều kiện SQL dùng chung cho bộ rà soát toạ độ (CHỈ ĐỌC, không tham số ngoài).
    // share = số KH dùng chung 1 res_address; flags tính per-KH.
    static get _COORDS_FLAGS_CTE() {
        return `WITH share AS (
            SELECT address, COUNT(*) AS n FROM wh_customer WHERE address IS NOT NULL GROUP BY address
        ), f AS (
            SELECT c.id, c.code, c.name,
                (e.lat IS NOT NULL AND e.lng IS NOT NULL) AS has_ext,
                (a.lat IS NOT NULL AND a.lng IS NOT NULL) AS has_addr,
                COALESCE(s.n, 0) > 1 AS shared,
                COALESCE(e.coords_untrusted, false) AS untrusted,
                COALESCE(e.coords_source = 'sale_gps', false) AS by_sale,
                EXISTS (SELECT 1 FROM rt_route_line l WHERE l.customer = c.id AND l.active = true) AS in_route
            FROM wh_customer c
            LEFT JOIN rt_customer_ext e ON e.customer = c.id
            LEFT JOIN res_address a ON a.id = c.address
            LEFT JOIN share s ON s.address = c.address
        )`;
    }

    /**
     * coords_audit() — Báo cáo rà soát toạ độ (CHỈ ĐỌC, quyền VIEW). Người dùng không có quyền
     * SQL trên production → mọi rà soát đi qua đây. Phân loại per-KH:
     * - thieu_toa_do: không ext, không address coords (hoặc đã đánh dấu untrusted — hiển thị "chưa có")
     * - toa_do_nghi_sai: chưa có ext + address DÙNG CHUNG (>1 KH) có toạ độ → gần như chắc chắn sai
     * - toa_do_dang_tin: có ext (sale/admin xác nhận) HOẶC address RIÊNG có toạ độ
     * - da_lay_boi_sale: ext.coords_source='sale_gps'
     * in_route = CÙNG 4 chỉ số nhưng chỉ KH đang thuộc tuyến active (nhóm quan trọng nhất).
     */
    async coords_audit() {
        const sum = await this.pool.query(`${RtCustomerExt._COORDS_FLAGS_CTE}
            SELECT
                COUNT(*)::int AS tong_kh,
                COUNT(*) FILTER (WHERE NOT has_ext AND (NOT has_addr OR untrusted))::int AS thieu_toa_do,
                COUNT(*) FILTER (WHERE NOT has_ext AND has_addr AND shared AND NOT untrusted)::int AS toa_do_nghi_sai,
                COUNT(*) FILTER (WHERE has_ext OR (has_addr AND NOT shared AND NOT untrusted))::int AS toa_do_dang_tin,
                COUNT(*) FILTER (WHERE has_ext AND by_sale)::int AS da_lay_boi_sale,
                COUNT(*) FILTER (WHERE in_route)::int AS ir_tong_kh,
                COUNT(*) FILTER (WHERE in_route AND NOT has_ext AND (NOT has_addr OR untrusted))::int AS ir_thieu,
                COUNT(*) FILTER (WHERE in_route AND NOT has_ext AND has_addr AND shared AND NOT untrusted)::int AS ir_nghi_sai,
                COUNT(*) FILTER (WHERE in_route AND (has_ext OR (has_addr AND NOT shared AND NOT untrusted)))::int AS ir_dang_tin,
                COUNT(*) FILTER (WHERE in_route AND has_ext AND by_sale)::int AS ir_sale
            FROM f`);
        const s = sum.rows[0] || {};
        // Nhóm dùng chung địa chỉ (mức độ nghiêm trọng) — sắp giảm dần theo số KH, cap 200 (AI-R19).
        const groups = await this.pool.query(`SELECT a.id AS address_id,
                COALESCE(a.ward, '') AS ward, COALESCE(a.line1, '') AS line1, a.lat, a.lng,
                COUNT(c.id)::int AS so_kh,
                json_agg(json_build_object('id', c.id, 'code', c.code, 'name', c.name) ORDER BY c.code) AS customers
            FROM wh_customer c
            JOIN res_address a ON a.id = c.address
            GROUP BY a.id, a.ward, a.line1, a.lat, a.lng
            HAVING COUNT(c.id) > 1
            ORDER BY COUNT(c.id) DESC, a.id ASC
            LIMIT 200`);
        return {
            summary: {
                tong_kh: Number(s.tong_kh) || 0,
                thieu_toa_do: Number(s.thieu_toa_do) || 0,
                toa_do_nghi_sai: Number(s.toa_do_nghi_sai) || 0,
                toa_do_dang_tin: Number(s.toa_do_dang_tin) || 0,
                da_lay_boi_sale: Number(s.da_lay_boi_sale) || 0,
            },
            in_route: {
                tong_kh: Number(s.ir_tong_kh) || 0,
                thieu_toa_do: Number(s.ir_thieu) || 0,
                toa_do_nghi_sai: Number(s.ir_nghi_sai) || 0,
                toa_do_dang_tin: Number(s.ir_dang_tin) || 0,
                da_lay_boi_sale: Number(s.ir_sale) || 0,
            },
            shared_groups: groups.rows,
        };
    }

    /**
     * coords_cleanup({ dryRun }) — Dọn toạ độ dùng chung (quyền MANAGE, khuôn dry-run như Import):
     * - Address RIÊNG (share=1) CÓ toạ độ + ext CHƯA có → CHÉP sang ext (coords_source='address_migrated')
     *   — đáng tin vì không KH nào khác ghi đè được.
     * - Address DÙNG CHUNG (share>1) CÓ toạ độ + ext CHƯA có → đánh dấu coords_untrusted=true
     *   (KHÔNG chép toạ độ) → helper không fallback → App hiện "chưa có toạ độ", sale đi lấy lại.
     * - KHÔNG bao giờ ghi/xoá res_address. Idempotent: SQL ứng viên tự loại KH đã xử lý.
     */
    async coords_cleanup(arg) {
        arg = arg || {};
        const dryRun = !!arg.dryRun;
        const CTE = `WITH share AS (
            SELECT address, COUNT(*) AS n FROM wh_customer WHERE address IS NOT NULL GROUP BY address
        )`;
        // Ứng viên CHÉP: địa chỉ riêng, address có toạ độ, ext chưa có toạ độ.
        const copy = await this.pool.query(`${CTE}
            SELECT c.id, c.code, c.name, a.lat, a.lng
            FROM wh_customer c
            JOIN res_address a ON a.id = c.address
            JOIN share s ON s.address = c.address
            LEFT JOIN rt_customer_ext e ON e.customer = c.id
            WHERE s.n = 1 AND a.lat IS NOT NULL AND a.lng IS NOT NULL
              AND (e.lat IS NULL OR e.lng IS NULL)
            ORDER BY c.code ASC`);
        // Ứng viên ĐÁNH DẤU: địa chỉ dùng chung có toạ độ, ext chưa có toạ độ, chưa đánh dấu.
        const mark = await this.pool.query(`${CTE}
            SELECT c.id, c.code, c.name
            FROM wh_customer c
            JOIN res_address a ON a.id = c.address
            JOIN share s ON s.address = c.address
            LEFT JOIN rt_customer_ext e ON e.customer = c.id
            WHERE s.n > 1 AND a.lat IS NOT NULL AND a.lng IS NOT NULL
              AND (e.lat IS NULL OR e.lng IS NULL)
              AND NOT COALESCE(e.coords_untrusted, false)
            ORDER BY c.code ASC`);
        const total = await this.pool.query('SELECT COUNT(*) AS n FROM wh_customer');
        const tong = Number(total.rows[0].n) || 0;
        const khongDoi = Math.max(0, tong - copy.rows.length - mark.rows.length);

        if (dryRun) {
            const preview = []
                .concat(copy.rows.slice(0, 20).map((r) => ({ customer: r.id, code: r.code, name: r.name, action: 'copy', lat: r.lat, lng: r.lng })))
                .concat(mark.rows.slice(0, 20).map((r) => ({ customer: r.id, code: r.code, name: r.name, action: 'mark' })));
            return { dryRun: true, se_chep_toa_do: copy.rows.length, se_danh_dau_can_lay_lai: mark.rows.length, khong_doi: khongDoi, preview };
        }

        // Ghi thật — upsert ext theo lô (map ext hiện có để giữ đúng bản ghi 1-1).
        const now = new Date();
        for (const r of copy.rows) {
            await this.upsert_by_customer(r.id, {
                lat: Number(r.lat), lng: Number(r.lng),
                coords_source: 'address_migrated', coords_updated_at: now, coords_untrusted: false,
            });
        }
        for (const r of mark.rows) {
            await this.upsert_by_customer(r.id, { coords_untrusted: true });
        }
        return { dryRun: false, da_chep_toa_do: copy.rows.length, da_danh_dau_can_lay_lai: mark.rows.length, khong_doi: khongDoi };
    }

    /**
     * coords_todo() — KH TRONG TUYẾN cần lấy lại toạ độ (thiếu hoặc không đáng tin), kèm tuyến +
     * nhân viên phụ trách → giao việc cho đúng sale. Quyền VIEW. arg.limit cap 5000 (phục vụ export).
     */
    async coords_todo(arg) {
        arg = arg || {};
        const limit = Math.min(parseInt(arg.limit, 10) || 200, 5000);
        const r = await this.pool.query({
            text: `WITH share AS (
                SELECT address, COUNT(*) AS n FROM wh_customer WHERE address IS NOT NULL GROUP BY address
            ), cand AS (
                SELECT c.id, c.code, c.name,
                    (e.lat IS NOT NULL AND e.lng IS NOT NULL) AS has_ext,
                    (a.lat IS NOT NULL AND a.lng IS NOT NULL) AS has_addr,
                    COALESCE(s.n, 0) > 1 AS shared,
                    COALESCE(e.coords_untrusted, false) AS untrusted
                FROM wh_customer c
                LEFT JOIN rt_customer_ext e ON e.customer = c.id
                LEFT JOIN res_address a ON a.id = c.address
                LEFT JOIN share s ON s.address = c.address
                WHERE EXISTS (SELECT 1 FROM rt_route_line l WHERE l.customer = c.id AND l.active = true)
            )
            SELECT cd.id, cd.code, cd.name,
                CASE WHEN cd.untrusted OR (cd.shared AND cd.has_addr)
                     THEN 'Toạ độ không đáng tin (địa chỉ dùng chung)'
                     ELSE 'Chưa có toạ độ' END AS ly_do,
                (SELECT string_agg(DISTINCT r2.code, ', ')
                   FROM rt_route_line l2 JOIN rt_route r2 ON r2.id = l2.route
                  WHERE l2.customer = cd.id AND l2.active = true) AS tuyen,
                (SELECT string_agg(DISTINCT COALESCE(u.name, u.username), ', ')
                   FROM rt_route_line l3
                   JOIN rt_route_assignment ra ON ra.route = l3.route
                   JOIN account u ON u.id = ra.saleman
                  WHERE l3.customer = cd.id AND l3.active = true) AS nhan_vien
            FROM cand cd
            WHERE NOT cd.has_ext AND (NOT cd.has_addr OR cd.untrusted OR cd.shared)
            ORDER BY cd.code ASC
            LIMIT $1`,
            values: [limit],
        });
        return { total: r.rows.length, rows: r.rows };
    }

    /** Upsert hồ sơ ext theo customer (1-1). Dùng cho form sửa của màn điểm bán. */
    async save(arg) {
        arg = arg || {};
        if (!arg.customer) throw new Error('Thiếu điểm bán');
        const existing = await this.first([['customer', '=', arg.customer]]);
        const data = {
            customer: arg.customer,
            customer_type: arg.customer_type == null ? null : arg.customer_type,
            status: arg.status || 'active',
            delivery_address: arg.delivery_address == null ? null : arg.delivery_address,
            area: arg.area == null ? null : arg.area,
            contact_name: arg.contact_name == null ? null : arg.contact_name,
            contact_title: arg.contact_title == null ? null : arg.contact_title,
        };
        if (existing) data.id = existing.id;
        const rec = await this.write(data);
        return { id: rec.id, customer: arg.customer };
    }

    /* ===================== Panel chi tiết điểm bán (#19/#20) ===================== */

    /**
     * detail({ customer }) — gộp dữ liệu cho panel chi tiết:
     * wh.customer (trường chung) + res.address (+lat/lng) + rt_customer_ext + nhóm KH +
     * tuyến đang gán (rt.route.line + bt_saleman_route) + N viếng thăm gần nhất (bt.saleman.checkin).
     */
    async detail(arg) {
        arg = arg || {};
        const customer = parseInt(arg.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        const Cust = this.db.getModel('wh.customer');
        const [c] = await Cust.search([['id', '=', customer]], {
            includes: ['address'],
            fields: ['*', 'address.ward', 'address.district', 'address.province', 'address.line1', 'address.lat', 'address.lng'],
            limit: 1,
        });
        if (!c) throw new Error('Không tìm thấy điểm bán');

        const [ext, groups, routes, visits, segment] = await Promise.all([
            this.first([['customer', '=', customer]]),
            this._customer_groups([customer]),
            this._assigned_routes(customer),
            this._recent_visits(customer, parseInt(arg.visits_limit, 10) || 20),
            this._customer_segment(customer),
        ]);

        // Toạ độ per-KH: rt_customer_ext ưu tiên, fallback res.address (dữ liệu cũ).
        const coords = customerCoords(c, ext);

        // Người cập nhật toạ độ — resolve tên hiển thị (soft-fail).
        let coordsUpdatedBy = '';
        if (ext && ext.coords_updated_by != null) {
            try {
                const User = this.db.getModel('user');
                const u = await User.findById(ext.coords_updated_by);
                coordsUpdatedBy = (u && (u.name || u.username)) || String(ext.coords_updated_by);
            } catch (e) {
                coordsUpdatedBy = String(ext.coords_updated_by);
            }
        }

        return {
            customer: {
                id: c.id, code: c.code || '', name: c.name || '', billing_name: c.billing_name || '',
                email: c.email || '', contact_number: c.contact_number || '', address_raw: c.address_raw || '',
                tax_code: c.tax_code || '', notes: c.notes || '', birthday: c.birthday || '',
                lat: coords.lat == null ? '' : coords.lat, lng: coords.lng == null ? '' : coords.lng,
                created_at: c.created_at, updated_at: c.updated_at,
                address: {
                    ward: c.address_ward || '', district: c.address_district || '',
                    province: c.address_province || '', line1: c.address_line1 || '',
                },
            },
            ext: {
                customer_type: (ext && ext.customer_type) || '',
                status: (ext && ext.status) || 'active',
                delivery_address: (ext && ext.delivery_address) || '',
                area: (ext && ext.area) || '',
                contact_name: (ext && ext.contact_name) || '', // = chủ cửa hàng
                contact_title: (ext && ext.contact_title) || '',
                zalo_phone: (ext && ext.zalo_phone) || '',
                zalo_account: (ext && ext.zalo_account) || '',
                facebook_url: (ext && ext.facebook_url) || '',
                pos_type: normalizePosType(ext && ext.pos_type),
                external_code: (ext && ext.external_code) || '',
            },
            // 34A — phân khúc HIỆN TẠI (N1..N4 | null) suy từ nhóm thực: màn Sửa không "mù".
            segment,
            // BE-5 — khối toạ độ cho panel: giá trị đang dùng + nguồn + ai/khi nào cập nhật.
            coords: {
                lat: coords.lat, lng: coords.lng,
                source: coords.source, // 'sale_gps'|'geocode'|'admin'|'import'|'ext'|'address'|null
                accuracy_m: (ext && ext.coords_accuracy_m) || null,
                updated_at: (ext && ext.coords_updated_at) || null,
                updated_by: coordsUpdatedBy,
            },
            groups: groups[customer] || '',
            routes,
            visits,
        };
    }

    /**
     * BE-5 — Admin sửa tay toạ độ điểm bán (quyền MANAGE). Ghi rt_customer_ext
     * (coords_source='admin') + sys_log CŨ → MỚI. KHÔNG đụng res_address.
     */
    async set_coords(arg) {
        arg = arg || {};
        const customer = parseInt(arg.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        const lat = Number(arg.lat), lng = Number(arg.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
            throw new Error('Toạ độ không hợp lệ');
        }
        const existed = await this.first([['customer', '=', customer]]);
        await this.upsert_by_customer(customer, {
            lat, lng,
            coords_updated_at: new Date(),
            coords_updated_by: this.user ? this.user.id : null,
            coords_source: 'admin',
            coords_untrusted: false, // admin đã xác nhận toạ độ → bỏ cờ "không đáng tin"
        });
        try {
            const SysLog = this.db.getModel('sys.log');
            await SysLog.write({
                username: (this.user && (this.user.username || String(this.user.id))) || 'system',
                category: 'rt.customer.ext',
                action: 'cập nhật toạ độ (admin)',
                objectid: customer,
                info: {
                    old: { lat: existed ? existed.lat : null, lng: existed ? existed.lng : null },
                    new: { lat, lng }, source: 'admin',
                },
            });
        } catch (e) {
            this.log.warn({ err: e.message }, 'set_coords sys_log soft-fail');
        }
        return { customer, lat, lng };
    }

    /**
     * create_full(arg) — THÊM ĐIỂM BÁN LẺ từ web admin (quyền MANAGE). Tái dùng đúng luồng
     * bt.saleman.create_customer (App F4): bắt buộc name/SĐT/ward_id, chặn trùng SĐT,
     * res.address.find_or_create + toạ độ ghi vào rt_customer_ext PER-KH (ưu tiên lat/lng gửi lên
     * = 'admin', fallback geocode Goong = 'geocode' — lỗi geocode KHÔNG chặn tạo). KHÔNG ghi
     * lat/lng vào res_address (bản ghi địa chỉ dùng chung). Tách trường bằng splitCustomerFields.
     * arg { name, contact_number, ward_id, address_raw|line1, lat?, lng?, groups?[],
     *       customer_type?, area?, contact_name?, contact_title?, delivery_address?, notes? }
     * @returns {{id, code, name, lat, lng}}
     */
    async create_full(arg) {
        arg = arg || {};
        if (!arg.name || !String(arg.name).trim()) throw new Error('Thiếu tên điểm bán');
        if (!arg.contact_number || !String(arg.contact_number).trim()) throw new Error('Thiếu số điện thoại');
        if (!arg.ward_id) throw new Error('Thiếu phường/xã — điểm bán phải gắn địa chỉ hành chính (theo core res.address)');
        arg = normalizeCustomerFields(arg); // 34A: email/MST/Zalo/FB — validate nhẹ khi có nhập
        // Phân khúc N1–N4: validate SỚM (fail trước khi tạo, tránh KH nửa vời).
        if (arg.segment) await resolveSegmentGroup(this.db, arg.segment);

        const Cust = this.db.getModel('wh.customer');
        const phone = String(arg.contact_number).trim();
        const dup = await Cust.first([['contact_number', '=', phone]]);
        if (dup) throw new Error(`Số điện thoại đã tồn tại ở KH: ${dup.code} - ${dup.name}`);
        // BẮT BUỘC (gói gộp C): Chủ cửa hàng + Nhóm KH khi TẠO. (Import Excel MIỄN TRỪ —
        // import_points ghi ext trực tiếp, không qua create_full.)
        if (!arg.contact_name || !String(arg.contact_name).trim()) throw new Error('Vui lòng nhập Chủ cửa hàng');
        if (!arg.segment) throw new Error('Vui lòng chọn Nhóm KH (N1–N4)');

        // Địa chỉ hành chính từ ward_id (KHÔNG ghi lat/lng vào đây — dùng chung nhiều KH).
        const coords = await resolveCoords(this.db, arg, { log: this.log, geocoder: this._geocoder });
        const Address = this.db.getModel('res.address');
        const addr = await Address.find_or_create({ ward_id: arg.ward_id, line1: arg.line1 || arg.address_raw || '' });

        const { general, ext } = splitCustomerFields(arg);
        await this._validate_pos_fields(ext, null, null); // C2 — trước khi tạo KH (fail sớm)
        const custArgs = Object.assign({}, general, { contact_number: phone, address: addr.id });
        // 08/09 — điểm VNPOST: Mã KH = Mã điểm VNPOST (bắt buộc), không sinh mã hệ thống.
        if (ext.pos_type === 'vnpost') {
            if (!ext.external_code) throw new Error('Điểm bán VNPOST bắt buộc có Mã điểm VNPOST — mã này chính là Mã KH');
            await this._assert_customer_code_free(ext.external_code, null);
            custArgs.code = ext.external_code;
        }
        if (Array.isArray(arg.groups) && arg.groups.length) {
            custArgs.groups = arg.groups.map((g) => (g && typeof g === 'object' ? { id: g.id } : { id: g }));
        }
        const rec = await Cust.write(custArgs);
        const full = rec.code ? rec : await Cust.findById(rec.id);

        // Hồ sơ đi tuyến: LUÔN khởi tạo active (ngừng hoạt động đi qua set_status, không qua đây).
        // Toạ độ per-KH: gửi tay từ form = 'admin'; suy từ geocode = 'geocode'.
        const extData = Object.assign({}, ext, { status: 'active' });
        if (coords.lat != null && coords.lng != null) {
            extData.lat = coords.lat;
            extData.lng = coords.lng;
            extData.coords_source = coords.geocoded ? 'geocode' : 'admin';
            extData.coords_updated_at = new Date();
            extData.coords_updated_by = this.user ? this.user.id : null;
        }
        await this.upsert_by_customer(full.id, extData);
        // Phân khúc → nhóm thực (hoán đổi qua member; KH mới → chỉ thêm).
        if (arg.segment) await applySegmentGroup(this.db, full.id, arg.segment);
        return { id: full.id, code: full.code, name: full.name, lat: coords.lat, lng: coords.lng };
    }

    /**
     * Áp địa chỉ hành chính khi payload có `ward_id` (App sửa KH / panel web).
     *
     * Dựng/khớp `res_address` từ (ward_id, line1) như lúc TẠO KH rồi gán `address`; `address_raw`
     * giữ đúng phần số nhà/đường để hiển thị. Không gửi `ward_id` → không đụng địa chỉ cũ.
     * Không gửi kèm `address_raw` → giữ nguyên text hiện có của KH.
     *
     * KHÔNG ghi lat/lng vào res_address: bản ghi này DÙNG CHUNG cho mọi KH cùng (xã + số nhà);
     * toạ độ riêng của điểm bán nằm ở rt_customer_ext.
     */
    async _apply_ward(customer, arg, general) {
        if (!Object.prototype.hasOwnProperty.call(arg, 'ward_id')) return;
        if (arg.ward_id == null || arg.ward_id === '') return;
        const wardId = parseInt(arg.ward_id, 10);
        if (!wardId) throw new Error('Phường/Xã không hợp lệ');
        const Entity = this.db.getModel('res.address.entity');
        const ward = await Entity.findById(wardId);
        if (!ward) throw new Error('Phường/Xã không tồn tại');

        let line1 = Object.prototype.hasOwnProperty.call(general, 'address_raw') ? general.address_raw : null;
        if (line1 == null) {
            const Cust = this.db.getModel('wh.customer');
            const cur = await Cust.findById(customer);
            line1 = (cur && cur.address_raw) || '';
        }
        line1 = String(line1 == null ? '' : line1).trim();

        const Address = this.db.getModel('res.address');
        const addr = await Address.find_or_create({ ward_id: wardId, line1 });
        general.address = addr.id;
        general.address_raw = line1;
    }

    /**
     * save_full(arg) — sửa trực tiếp (quyền MANAGE), ghi ĐÚNG NƠI theo field:
     * trường chung → wh.customer.write; trường đi tuyến → rt_customer_ext (upsert). sys_log tự audit.
     * Chặn trùng SĐT (contact_number) với KH khác.
     */
    async save_full(arg) {
        arg = arg || {};
        const customer = parseInt(arg.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        arg = normalizeCustomerFields(arg); // 34A: validate nhẹ khi có nhập

        // BẮT BUỘC (gói gộp C) — kiểm GIÁ TRỊ HIỆU LỰC SAU KHI ÁP changes, KHÔNG kiểm
        // "changes có chứa trường không" (save_full chỉ nhận trường THAY ĐỔI → kiểm kiểu đó
        // là chặn oan KH đã đủ thông tin mà sale chỉ sửa mỗi SĐT).
        const existingExt = await this.first([['customer', '=', customer]]);
        const effContact = Object.prototype.hasOwnProperty.call(arg, 'contact_name')
            ? arg.contact_name
            : (existingExt && existingExt.contact_name);
        if (!effContact || !String(effContact).trim()) throw new Error('Vui lòng nhập Chủ cửa hàng');
        const effSegment = arg.segment || await this._customer_segment(customer);
        if (!effSegment) throw new Error('Vui lòng chọn Nhóm KH (N1–N4)');

        const { general, ext } = splitCustomerFields(arg);
        // Địa chỉ hành chính: client gửi `ward_id` (+ `address_raw` = số nhà/đường), BE tự dựng
        // bản ghi res_address rồi gán `wh_customer.address`. KHÔNG nhận `address` (id) từ client.
        await this._apply_ward(customer, arg, general);
        await this._validate_pos_fields(ext, customer, existingExt && existingExt.pos_type); // C2
        {
            // 08/09 — fail SỚM: VNPOST không mã / mã trùng KH khác → ném trước khi ghi bất cứ gì.
            const t = 'pos_type' in ext ? ext.pos_type : normalizePosType(existingExt && existingExt.pos_type);
            if (t === 'vnpost') {
                const c = 'external_code' in ext ? ext.external_code : (existingExt && existingExt.external_code) || null;
                if (!c) throw new Error('Điểm bán VNPOST bắt buộc có Mã điểm VNPOST — mã này chính là Mã KH');
                await this._assert_customer_code_free(c, customer);
            }
        }

        // Chặn trùng SĐT (trừ chính nó).
        if (general.contact_number) {
            const Cust = this.db.getModel('wh.customer');
            const dup = await Cust.first([['contact_number', '=', general.contact_number], ['id', '<>', customer]]);
            if (dup) throw new Error(`Trùng SĐT với điểm bán: ${dup.code || ''} ${dup.name || ''}`.trim());
        }

        // Trường chung → wh.customer (chỉ khi có field gửi lên).
        if (Object.keys(general).length) {
            const Cust = this.db.getModel('wh.customer');
            await Cust.write(Object.assign({ id: customer }, general));
        }

        // Trường đi tuyến → rt_customer_ext (chỉ ghi đè field gửi lên) — qua CỔNG upsert chung.
        if (Object.keys(ext).length) {
            await this.upsert_by_customer(customer, ext);
        }
        // 08/09 — điểm VNPOST: Mã KH = Mã điểm VNPOST. Loại/mã HIỆU LỰC sau khi áp changes; đổi loại sang
        // vnpost mà chưa có mã → chặn (mã chính là Mã KH). Đổi mã → đổi luôn Mã KH (kiểm trùng).
        const effType = 'pos_type' in ext ? ext.pos_type : normalizePosType(existingExt && existingExt.pos_type);
        if (effType === 'vnpost') {
            const effCode = 'external_code' in ext ? ext.external_code : (existingExt && existingExt.external_code) || null;
            if (!effCode) throw new Error('Điểm bán VNPOST bắt buộc có Mã điểm VNPOST — mã này chính là Mã KH');
            await this._sync_customer_code(customer, effCode);
        }
        // 34A — đổi phân khúc: CHỈ HOÁN ĐỔI nhóm N1–N4, GIỮ nhóm vùng/chiến dịch (applySegmentGroup).
        // Luồng duyệt của App (rt.customer.draft.approve) áp changes qua đây → tự được luôn.
        if (arg.segment) await applySegmentGroup(this.db, customer, arg.segment);
        return { customer };
    }

    /**
     * set_status({ customer, status }) — Ngừng hoạt động / Kích hoạt lại điểm bán (quyền MANAGE).
     * KHÔNG có xóa cứng KH — wh.customer bị 15+ bảng tham chiếu (công nợ/đơn/loyalty/báo cáo...).
     * - inactive: TỰ GỠ KHỎI TUYẾN bằng CỜ rt_route_line.active=false (không xóa cứng dòng tuyến)
     *   + ghi rt_tombstone để App gỡ điểm qua sync_delta.deleted (App hiện xử lý gỡ qua tombstone;
     *   delta cũng đẩy kèm line active=false cho client đọc cờ). Bridge bt_saleman_route rebuild
     *   qua rt.route.line.write(route). today_route lọc active=true → KH biến khỏi App ngay.
     * - active: KHÔNG tự bật lại dòng tuyến cũ (tránh KH bất ngờ hiện lại trong tuyến của sale)
     *   — admin gán lại thủ công; thêm lại tuyến cũ sẽ TÁI DÙNG dòng inactive (rt.route.line.write).
     * sys_log tự audit qua this.write (đổi trường status).
     */
    async set_status(arg) {
        arg = arg || {};
        const customer = parseInt(arg.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        const status = arg.status;
        if (status !== 'active' && status !== 'inactive') {
            throw new Error('Trạng thái không hợp lệ (chỉ nhận active | inactive)');
        }
        await this.upsert_by_customer(customer, { status });

        let lines_deactivated = 0;
        if (status === 'inactive') {
            const Line = this.db.getModel('rt.route.line');
            const Tomb = this.db.getModel('rt.tombstone');
            const at = new Date();
            const lines = await Line.search([['customer', '=', customer], ['active', '=', true]]);
            for (const l of lines) {
                // route truyền kèm để rt.route.line.write rebuild bridge bt_saleman_route.
                await Line.write({ id: l.id, route: l.route, active: false });
                await Tomb.write({ model: 'rt.route.line', ref_id: l.id, route: l.route, at });
                lines_deactivated += 1;
            }
        }
        return { customer, status, lines_deactivated };
    }

    /**
     * history({ customer }) — tab Lịch sử: đọc sys_log của wh.customer (objectid=customer) +
     * rt_customer_ext (objectid=ext.id), tái dựng cũ→mới qua chuỗi snapshot. Làm giàu: nếu thay đổi
     * đến từ yêu cầu sửa của sale (approved rt.customer.draft, license_data.edit_for=customer) → kèm người gửi.
     */
    async history(arg) {
        arg = arg || {};
        const customer = parseInt(arg.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        const Log = this.db.getModel('sys.log');
        const ext = await this.first([['customer', '=', customer]]);

        const queries = [Log.search([['category', '=', 'wh.customer'], ['objectid', '=', customer]], { orderBy: 'created_at ASC', limit: 500 })];
        if (ext) queries.push(Log.search([['category', '=', 'rt.customer.ext'], ['objectid', '=', ext.id]], { orderBy: 'created_at ASC', limit: 500 }));
        const logSets = await Promise.all(queries);
        const logs = [].concat(...logSets).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

        const edits = await this._edit_requests(customer);
        return { rows: buildHistoryRows(logs, edits) };
    }

    /**
     * 34A — Phân khúc hiện tại của KH (N1..N4) suy từ nhóm thực qua cấu hình bt.saleman.segments.
     * Không thuộc rổ nào → null (chưa phân khúc). Soft-fail null.
     */
    async _customer_segment(customerId) {
        try {
            const Setting = this.db.getModel('res.setting');
            const cfg = parseSegments(await Setting.readStr('bt.saleman.segments'));
            const Member = this.db.getModel('sale.customer.group.member');
            const members = await Member.search([['customer', '=', customerId]], {
                includes: ['customer_group'], fields: ['*', 'customer_group.code'], limit: 1000,
            });
            const refs = [];
            for (const m of members) {
                if (m.customer_group_code) refs.push(m.customer_group_code);
                if (m.customer_group != null) refs.push(m.customer_group);
            }
            return segmentOfCustomer(cfg, refs);
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext phân khúc soft-fail');
            return null;
        }
    }

    /** Yêu cầu SỬA của sale đã duyệt (cho enrichment người gửi). Soft-fail. */
    async _edit_requests(customer) {
        try {
            const Draft = this.db.getModel('rt.customer.draft');
            const drafts = await Draft.search([['created_customer', '=', customer], ['status', '=', 1]], { limit: 200 });
            const editDrafts = drafts.filter((d) => d.license_data && d.license_data.edit_for);
            if (!editDrafts.length) return [];
            const userIds = [...new Set([].concat(...editDrafts.map((d) => [d.approver, d.saleman])).filter((x) => x != null))];
            const User = this.db.getModel('user');
            const users = await User.search([['id', 'IN', userIds]], { fields: ['id', 'username', 'name'], limit: 1000 });
            const byId = {};
            for (const u of users) byId[u.id] = u;
            return editDrafts.map((d) => ({
                approver: (byId[d.approver] && byId[d.approver].username) || '',
                saleman_name: (byId[d.saleman] && (byId[d.saleman].name || byId[d.saleman].username)) || '',
                // approved_at thật (BE-1); draft cũ trước khi có cột → fallback updated_at như trước.
                approved_at: d.approved_at || d.updated_at,
            }));
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.history yêu cầu sửa soft-fail');
            return [];
        }
    }

    /**
     * Tuyến đang gán cho KH — đọc rt.* qua route_membership (mã/tên tuyến + NV phụ trách theo
     * assignment hiệu lực + thứ ghé). KHÔNG còn đọc bt_saleman_route (bảng cũ lệch → thiếu tuyến).
     * @returns {{code,name,staff,day_of_week}[]} Soft-fail [].
     */
    async _assigned_routes(customer) {
        try {
            return await routesOfCustomer(this.db, customer);
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.detail tuyến (rt.*) soft-fail');
            return [];
        }
    }

    /** N viếng thăm gần nhất (bt.saleman.checkin) theo KH: giờ + NV + loại. Soft-fail. */
    async _recent_visits(customer, limit) {
        try {
            const Checkin = this.db.getModel('bt.saleman.checkin');
            const rows = await Checkin.search([['customer_id', '=', customer]], {
                includes: ['saleman_id'], fields: ['*', 'saleman_id.name'],
                orderBy: 'checkin_at DESC', limit: Math.min(limit || 20, 200),
            });
            // 64A.2 — cầu nối checkin ↔ rt_visit qua client_uuid, MỘT truy vấn visit dùng
            // chung cho cả ghi chú lẫn ảnh (trước dùng notesByClientUuid — nó tự query visit
            // lần nữa). Ghi chú thật nằm ở rt_visit_step bước 5 (bt_saleman_checkin.note rỗng).
            const visitBy = await this._visits_by_client_uuid(rows.map((r) => r.client_uuid));
            const visitIds = Object.values(visitBy).map((v) => v.id);
            const [notes, displayBy] = await Promise.all([
                notesByVisit(this.db, visitIds),
                this._display_photos(visitIds),
            ]);
            return rows.map((r) => {
                const v = r.client_uuid != null ? visitBy[r.client_uuid] : undefined;
                const n = v ? notes[v.id] : undefined;
                return {
                    checkin_at: r.checkin_at, staff: r.saleman_id_name || '',
                    checkin_type: r.checkin_type || '',
                    note: n !== undefined ? n : (r.note || ''),
                    visit_id: v ? v.id : null,
                    checkout_at: (v && v.checkout_at) || null,
                    checkin_photo: (v && v.checkin_photo) || null,
                    display_photos: v ? (displayBy[v.id] || []) : [],
                    outcome: (v && v.outcome) || 'normal',
                };
            });
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.detail viếng thăm soft-fail');
            return [];
        }
    }

    /** 64A.2 — rt_visit theo client_uuid (MỘT truy vấn) → {client_uuid: {id, checkout_at, checkin_photo}}. */
    async _visits_by_client_uuid(clientUuids) {
        const out = {};
        const uuids = [...new Set((clientUuids || []).filter(Boolean))];
        if (!uuids.length) return out;
        const Visit = this.db.getModel('rt.visit');
        const visits = await Visit.search([['client_uuid', 'IN', uuids]], {
            fields: ['id', 'client_uuid', 'checkout_at', 'checkin_photo', 'outcome'], limit: 500,
        });
        for (const v of visits) {
            out[v.client_uuid] = v;
        }
        return out;
    }

    /** 64A.2 — Ảnh trưng bày theo visit, MỘT truy vấn (mẫu rt.report._display_photos). */
    async _display_photos(visitIds) {
        const out = {};
        const ids = (visitIds || []).filter(Boolean);
        if (!ids.length) return out;
        const Step = this.db.getModel('rt.visit.step');
        const steps = await Step.search([['visit', 'IN', ids], ['step', '=', 'display_photo']], { limit: 20000 });
        for (const s of steps) {
            const ph = (Array.isArray(s.photos) ? s.photos : []).map(photoIdOf).filter(Boolean);
            out[s.visit] = (out[s.visit] || []).concat(ph);
        }
        return out;
    }

    /**
     * Danh sách điểm bán (màn "Quản lý điểm bán") — phân trang + ghép 16 cột từ:
     * wh.customer + res.address + sale.customer.group + rt.route (qua rt.route.line) + rt_customer_ext.
     * arg { q?, limit?, offset? } → { rows, total, limit, offset }.
     */
    async points(arg) {
        arg = arg || {};
        const limit = Math.min(parseInt(arg.limit, 10) || 50, 200);
        const offset = parseInt(arg.offset, 10) || 0;
        const Cust = this.db.getModel('wh.customer');

        const domains = [];
        if (arg.q && String(arg.q).trim()) {
            const q = `%${String(arg.q).trim()}%`;
            domains.push('|', ['code', 'ILIKE', q], ['name', 'ILIKE', q]);
        }
        // 4.3 — chỉ báo "Chưa có toạ độ": lọc theo tập id thiếu lat/lng trên res.address.
        if (arg.coords === 'missing') {
            const ids = await this._missing_coords_ids();
            if (!ids.length) return { rows: [], total: 0, limit, offset };
            domains.push(['id', 'IN', ids]);
        }
        // Lọc trạng thái hoạt động — MẶC ĐỊNH chỉ hiện đang hoạt động (KH không có ext = active).
        const status = (arg.status === 'all' || arg.status === 'inactive') ? arg.status : 'active';
        if (status !== 'all') {
            const inactiveIds = await this._inactive_customer_ids();
            if (status === 'inactive') {
                if (!inactiveIds.length) return { rows: [], total: 0, limit, offset };
                domains.push(['id', 'IN', inactiveIds]);
            } else if (inactiveIds.length) {
                domains.push('!', ['id', 'IN', inactiveIds]);
            }
        }
        // C2 — 2 lối vào: pos_type 'btnet' (mặc định = KHÔNG phải vnpost) | 'vnpost' | 'all'.
        const posType = arg.pos_type === 'all' ? 'all' : normalizePosType(arg.pos_type);
        if (posType !== 'all') {
            const vnIds = await this._vnpost_customer_ids();
            if (posType === 'vnpost') {
                if (!vnIds.length) return { rows: [], total: 0, limit, offset };
                domains.push(['id', 'IN', vnIds]);
            } else if (vnIds.length) {
                domains.push('!', ['id', 'IN', vnIds]);
            }
        }
        // #6 — lọc theo tình trạng gán tuyến (all|assigned|unassigned) ở mức truy vấn (trước phân trang).
        const routeStatus = (arg.route_status === 'assigned' || arg.route_status === 'unassigned') ? arg.route_status : 'all';
        if (routeStatus !== 'all') {
            const assignedIds = await this._assigned_customer_ids();
            if (routeStatus === 'assigned') {
                if (!assignedIds.length) return { rows: [], total: 0, limit, offset }; // chưa KH nào gán tuyến
                domains.push(['id', 'IN', assignedIds]);
            } else if (assignedIds.length) {
                domains.push('!', ['id', 'IN', assignedIds]); // unassigned = NOT IN (ORM không có 'NOT IN' → dùng '!')
            }
        }
        const opts = {
            includes: ['address'],
            // #11 — thêm lat/lng (res.address) cho cột "Định vị".
            fields: ['*', 'address.ward', 'address.district', 'address.province', 'address.line1', 'address.lat', 'address.lng'],
            orderBy: 'code ASC', limit, offset,
        };
        const [customers, total] = await Promise.all([
            Cust.search(domains, opts),
            Cust.count(domains),
        ]);
        if (!customers.length) return { rows: [], total: 0, limit, offset };

        const custIds = customers.map((c) => c.id);
        const [extByCustomer, groupsByCustomer, routesByCustomer, lastVisitByCustomer] = await Promise.all([
            this._ext_by_customer(custIds),
            this._customer_groups(custIds),
            this._routes_by_customer(custIds),
            this._last_visit_by_customer(custIds),
        ]);
        const rows = buildPointRows(customers, { extByCustomer, groupsByCustomer, routesByCustomer, lastVisitByCustomer });
        return { rows, total, limit, offset };
    }

    /**
     * #11 — {customerId: checkin_at} lần check-in gần nhất mỗi KH (MAX) từ bt_saleman_checkin.
     * Đọc theo lô custIds, order DESC rồi giữ bản ghi đầu mỗi KH. Soft-fail (cross-module).
     */
    async _last_visit_by_customer(custIds) {
        const out = {};
        if (!custIds.length) return out;
        try {
            const Checkin = this.db.getModel('bt.saleman.checkin');
            const rows = await Checkin.search([['customer_id', 'IN', custIds]], {
                fields: ['customer_id', 'checkin_at'], orderBy: 'checkin_at DESC', limit: 100000,
            });
            for (const r of rows) {
                if (r.customer_id == null || r.checkin_at == null) continue;
                if (!(r.customer_id in out)) out[r.customer_id] = r.checkin_at; // bản ghi đầu = mới nhất (đã order DESC)
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.points lần thăm gần nhất soft-fail');
        }
        return out;
    }

    /**
     * #6 — Tập DISTINCT customer có ít nhất 1 bản ghi trong rt.route.line (= đã gán tuyến).
     * Số phần tử bị chặn bởi số điểm bán (không phải số dòng). Với dữ liệu RẤT lớn, có thể thay
     * bằng IN_SUBQUERY (NOT EXISTS) để khỏi tải mảng id — hiện đủ cho quy mô pilot.
     */
    async _assigned_customer_ids() {
        const Line = this.db.getModel('rt.route.line');
        const rows = await Line.search([], { fields: ['customer'], limit: 100000 });
        return [...new Set(rows.map((l) => l.customer).filter((x) => x != null))];
    }

    /** Tập customer id có hồ sơ ext status='inactive' (KH không có ext = active mặc định). */
    async _inactive_customer_ids() {
        const rows = await this.search([['status', '=', 'inactive']], { fields: ['customer'], limit: 100000 });
        return [...new Set(rows.map((r) => r.customer).filter((x) => x != null))];
    }

    /** {customerId: ext record} cho trang hiện tại. */
    async _ext_by_customer(custIds) {
        const out = {};
        if (!custIds.length) return out;
        const rows = await this.search([['customer', 'IN', custIds]], { limit: 100000 });
        for (const r of rows) out[r.customer] = r;
        return out;
    }

    /** {customerId: 'Nhóm A, Nhóm B'} qua sale.customer.group. Soft-fail. */
    async _customer_groups(custIds) {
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
            this.log.warn({ err: e.message }, 'rt.customer.ext.points nhóm KH soft-fail');
        }
        return out;
    }

    /** {customerId: 'TUYEN1, TUYEN2'} mã tuyến DMS (rt.route) qua rt.route.line. Soft-fail. */
    async _routes_by_customer(custIds) {
        const out = {};
        if (!custIds.length) return out;
        try {
            const Line = this.db.getModel('rt.route.line');
            const lines = await Line.search([['customer', 'IN', custIds]], {
                includes: ['route'], fields: ['*', 'route.code'], limit: 100000,
            });
            for (const l of lines) {
                const code = l.route_code || '';
                if (!code) continue;
                const cur = out[l.customer] ? out[l.customer].split(', ') : [];
                if (!cur.includes(code)) { cur.push(code); out[l.customer] = cur.join(', '); }
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.points mã tuyến soft-fail');
        }
        return out;
    }
}

module.exports = RtCustomerExt;

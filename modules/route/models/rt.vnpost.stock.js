const core = require('template-core');
const { DATATYPES, Model } = core.models;
const moment = require('moment');
const auth = require('../auth');
const required = true;

/**
 * rt.vnpost.stock — C3: tồn kho điểm bán VNPOST đồng bộ từ btcom26 (chỉ đọc, KHÔNG nối SKU DMS).
 * Bảng rt_vnpost_stock, KHOÁ NGHIỆP VỤ (external_code, sku) — unique index; id serial để App/tombstone
 * tham chiếu. qty theo đơn vị lẻ, CÓ THỂ ÂM (has_shortage cấp điểm). Upsert idempotent qua ON CONFLICT.
 * Nguồn: docs/dms-plan/btcom26/HUONG-DAN-TICH-HOP-DMS.md v1.0.
 */
const UPSERT_COLS = ['external_code', 'sku', 'outlet_name', 'outlet_type', 'outlet_status', 'name', 'unit', 'unit_box',
    'items_per_box', 'qty', 'has_shortage', 'barcode', 'category_l1', 'category_l2', 'category_l3',
    'last_changed_at', 'synced_at', 'as_of'];

class RtVnpostStock extends Model {
    constructor(db) {
        super('rt_vnpost_stock', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            external_code: { datatype: DATATYPES.SHORT_STRING, required, label: 'Mã điểm VNPOST' },
            sku: { datatype: DATATYPES.SHORT_STRING, required, label: 'SKU btcom26' },
            outlet_name: { datatype: DATATYPES.STRING, label: 'Tên điểm (btcom26)' },
            outlet_type: { datatype: DATATYPES.SHORT_STRING, label: 'Loại điểm VNPOST' },
            outlet_status: { datatype: DATATYPES.SHORT_STRING, label: 'Trạng thái điểm' }, // ACTIVE | LOCKED
            name: { datatype: DATATYPES.STRING, label: 'Tên sản phẩm' },
            unit: { datatype: DATATYPES.SHORT_STRING, label: 'ĐVT lẻ' },
            unit_box: { datatype: DATATYPES.SHORT_STRING, label: 'ĐVT thùng' },
            items_per_box: { datatype: DATATYPES.INTEGER, label: 'Quy đổi thùng' },
            qty: { datatype: DATATYPES.DECIMAL_3, required, default: '0', label: 'Tồn (đơn vị lẻ, có thể âm)' },
            has_shortage: { datatype: DATATYPES.BOOLEAN, required, default: 'false', label: 'Điểm có bán vượt tồn' },
            barcode: { datatype: DATATYPES.SHORT_STRING, label: 'Barcode' },
            category_l1: { datatype: DATATYPES.STRING, label: 'Ngành hàng' },
            category_l2: { datatype: DATATYPES.STRING, label: 'Nhóm hàng' },
            category_l3: { datatype: DATATYPES.STRING, label: 'Nhóm sản phẩm' },
            last_changed_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Đổi gần nhất (btcom26)' },
            synced_at: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Đồng bộ lúc' },
            as_of: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Mốc dữ liệu (as_of)' },
        }, db);
        this._unique = ['external_code', 'sku'];
        this.name = 'rt.vnpost.stock';
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            by_customer: auth.VIEW,
            status: auth.VIEW,
            logs: auth.VIEW,
            run_sync: auth.MANAGE,   // ⚠ KHÔNG đặt tên 'sync' — trùng Model.sync() (schema) của core + RPC chặn method 'sync'
            queue_sync: auth.MANAGE,
        };
    }

    /** Ánh xạ 1 item btcom26 (+ outlet) → dòng bảng. Không tin kiểu: ép số, null an toàn. */
    static rowFrom(outlet, item, ctx) {
        const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
        const ts = (v) => (v ? moment.parseZone(v).toDate() : null);
        return {
            external_code: String(outlet.outlet_code),
            sku: String(item.sku),
            outlet_name: outlet.outlet_name || null,
            outlet_type: outlet.outlet_type || null,
            outlet_status: outlet.status || null,
            name: item.name || null,
            unit: item.unit || null,
            unit_box: item.unit_box || null,
            items_per_box: num(item.items_per_box),
            qty: num(item.qty) != null ? num(item.qty) : 0,
            has_shortage: !!outlet.has_shortage,
            barcode: item.barcode || null,
            category_l1: item.category_l1 || null,
            category_l2: item.category_l2 || null,
            category_l3: item.category_l3 || null,
            last_changed_at: ts(item.last_changed_at),
            synced_at: ctx.synced_at,
            as_of: ts(ctx.as_of),
        };
    }

    /**
     * Upsert theo (external_code, sku) — 1 câu INSERT … ON CONFLICT cho cả lô (idempotent: chạy lại
     * cùng dữ liệu → không đổi nội dung). updated_at = NOW() khi có đổi để sync_delta bắt được.
     * Trả số dòng ghi.
     */
    async upsert_rows(rows, opts = {}) {
        if (!rows || !rows.length) return 0;
        const client = opts._client || this.pool;
        let total = 0;
        for (let i = 0; i < rows.length; i += 500) {
            const chunk = rows.slice(i, i + 500);
            const values = [];
            const tuples = chunk.map((r) => {
                const ph = UPSERT_COLS.map((c) => { values.push(r[c] === undefined ? null : r[c]); return `$${values.length}`; });
                return `(${ph.join(', ')})`;
            });
            const updates = UPSERT_COLS.filter((c) => !['external_code', 'sku'].includes(c)).map((c) => `${c} = EXCLUDED.${c}`);
            // updated_at chỉ nhảy khi CỘT NGHIỆP VỤ đổi (synced_at/as_of luôn cập nhật) → full hằng tuần không
            // làm App tải lại toàn bộ; delta lọc theo updated_at.
            const biz = UPSERT_COLS.filter((c) => !['external_code', 'sku', 'synced_at', 'as_of'].includes(c));
            const distinct = `(${biz.map((c) => `${this.tableName}.${c}`).join(', ')}) IS DISTINCT FROM (${biz.map((c) => `EXCLUDED.${c}`).join(', ')})`;
            const text = `INSERT INTO ${this.tableName} (${UPSERT_COLS.join(', ')}) VALUES ${tuples.join(', ')}
                ON CONFLICT (external_code, sku) DO UPDATE SET ${updates.join(', ')},
                updated_at = CASE WHEN ${distinct} THEN NOW() ELSE ${this.tableName}.updated_at END`;
            const rs = await client.query({ text, values });
            total += rs.rowCount || chunk.length;
        }
        return total;
    }

    /**
     * Sau FULL thành công: xoá dòng của các điểm TRONG PHẠM VI không còn xuất hiện (mất khỏi btcom26)
     * + ghi tombstone (model 'rt.vnpost.stock', ref_id = id dòng) để App gỡ qua sync_delta.deleted.
     * @returns số dòng xoá
     */
    async purge_missing(scopeCodes, seenCodes, opts = {}) {
        const seen = new Set(seenCodes || []);
        const gone = (scopeCodes || []).filter((c) => !seen.has(c));
        if (!gone.length) return 0;
        return this._delete_with_tombstone({ codes: gone }, opts);
    }

    /**
     * Sau FULL: SKU không còn ở điểm (btcom26 gỡ khỏi danh mục, full không trả) → dòng có synced_at
     * cũ hơn mốc lượt (không được upsert trong lượt này) là dòng "ma" → xoá + tombstone.
     */
    async purge_stale(seenCodes, startedAt, opts = {}) {
        if (!seenCodes || !seenCodes.length || !startedAt) return 0;
        return this._delete_with_tombstone({ codes: [...new Set(seenCodes)], before: startedAt }, opts);
    }

    /**
     * Xoá theo lô mã điểm (≤1000/lô, tránh vượt 65535 bind params) + tombstone 1 câu INSERT…SELECT / lô
     * (model 'rt.vnpost.stock', ref_id = id dòng, ref_key = external_code để sync_delta lọc theo phạm vi sale).
     */
    async _delete_with_tombstone({ codes, before }, opts = {}) {
        const at = opts.at || new Date();
        let total = 0;
        for (let i = 0; i < codes.length; i += 1000) {
            const chunk = codes.slice(i, i + 1000);
            const where = `external_code = ANY($1)${before ? ' AND synced_at < $3' : ''}`;
            const values = before ? [chunk, at, before] : [chunk, at];
            try {
                await this.pool.query({
                    text: `INSERT INTO rt_tombstone (model, ref_id, ref_key, at, created_at, updated_at)
                           SELECT 'rt.vnpost.stock', id, external_code, $2, NOW(), NOW() FROM ${this.tableName} WHERE ${where}`,
                    values,
                });
            } catch (e) {
                this.log.warn({ err: e.message }, 'rt.vnpost.stock tombstone soft-fail (App gỡ ở full sync kế tiếp)');
            }
            const rs = await this.pool.query({ text: `DELETE FROM ${this.tableName} WHERE ${where}`, values });
            total += rs.rowCount || 0;
        }
        return total;
    }

    /** Mã điểm VNPOST trong phạm vi đồng bộ: ext pos_type='vnpost', ĐANG hoạt động, có external_code. */
    async scope_codes() {
        const Ext = this.db.getModel('rt.customer.ext');
        const rows = await Ext.search([['pos_type', '=', 'vnpost'], ['status', '<>', 'inactive'], ['external_code', '<>', null]], { fields: ['customer', 'external_code'], limit: 100000 });
        return [...new Set(rows.map((r) => r.external_code && String(r.external_code).trim()).filter(Boolean))];
    }

    /** Panel điểm bán → tab Tồn kho: dòng tồn của 1 KH (map qua external_code). */
    async by_customer(arg) {
        const customer = parseInt(arg && arg.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        const Ext = this.db.getModel('rt.customer.ext');
        const ext = await Ext.first([['customer', '=', customer]], { fields: ['pos_type', 'external_code'] });
        if (!ext || ext.pos_type !== 'vnpost' || !ext.external_code) return { customer, external_code: null, synced_at: null, rows: [] };
        const rows = await this.search([['external_code', '=', String(ext.external_code)]], { orderBy: 'name ASC', limit: 5000 });
        const synced = rows.reduce((m, r) => (r.synced_at && (!m || r.synced_at > m) ? r.synced_at : m), null);
        return { customer, external_code: ext.external_code, synced_at: synced, rows };
    }

    /**
     * 4B — Dòng tồn cho SYNC APP: các KH (id DMS) trong phạm vi sale là điểm vnpost (map qua external_code),
     * kèm `customer`. sinceToken → chỉ dòng synced_at > token (delta). 2 truy vấn gộp, không N+1.
     * Một external_code có thể gắn nhiều KH (dữ liệu lệch) → nhân dòng theo KH để App khớp theo customer.
     */
    async for_customers(customerIds, sinceToken) {
        const ids = [...new Set((customerIds || []).filter((x) => x != null))];
        if (!ids.length) return [];
        const Ext = this.db.getModel('rt.customer.ext');
        const exts = await Ext.search([['customer', 'IN', ids], ['pos_type', '=', 'vnpost'], ['external_code', '<>', null]], { fields: ['customer', 'external_code'], limit: 100000 });
        const custByCode = {};
        for (const e of exts) {
            const code = e.external_code && String(e.external_code).trim();
            if (!code) continue;
            (custByCode[code] = custByCode[code] || []).push(e.customer);
        }
        const codes = Object.keys(custByCode);
        if (!codes.length) return [];
        const dom = [['external_code', 'IN', codes]];
        // Delta theo updated_at (nhất quán các nhóm sync khác + sync_token): synced_at = mốc LƯỢT (cố định
        // cả lượt) nên lọc theo nó sẽ mất trang ghi sau khi App đã lấy token giữa chừng.
        if (sinceToken) dom.push(['updated_at', '>', sinceToken]);
        const rows = await this.search(dom, { orderBy: 'external_code ASC, sku ASC', limit: 200000 });
        const out = [];
        for (const r of rows) for (const customer of custByCode[r.external_code] || []) out.push(Object.assign({}, r, { customer }));
        return out;
    }

    /** Trạng thái đồng bộ gần nhất (settings + log cuối) cho màn admin + placeholder màn VNPOST. */
    async status() {
        const { SETTING_IDS } = require('../lib/vnpost_stock_sync');
        const Setting = this.db.getModel('res.setting');
        const read = async (id) => { try { return await Setting.readStr(id); } catch (e) { return null; } };
        const Log = this.db.getModel('rt.vnpost.stock.sync.log');
        const [last] = await Log.search([], { orderBy: 'id DESC', limit: 1 });
        const total = await this.count([]);
        return {
            last_sync: await read(SETTING_IDS.last_sync),
            last_success_at: await read(SETTING_IDS.last_success_at),
            last_full_at: await read(SETTING_IDS.last_full_at),
            last_run: last || null,
            rows_total: total,
            scope_outlets: (await this.scope_codes()).length,
        };
    }

    async logs(arg) {
        const limit = Math.min(parseInt(arg && arg.limit, 10) || 30, 200);
        const Log = this.db.getModel('rt.vnpost.stock.sync.log');
        return Log.search([], { orderBy: 'id DESC', limit });
    }

    /**
     * Chạy đồng bộ TRỰC TIẾP (task runner / test): arg { mode: 'incremental'|'full', force?: bool } — logic ở
     * lib/vnpost_stock_sync. Trả { ok, status, ... }; KHÔNG ném khi lỗi dữ liệu (đã ghi log), ném khi thiếu cấu hình.
     * (Tên run_sync — KHÔNG dùng 'sync': trùng Model.sync() tạo bảng của core và RPC chặn method 'sync'.)
     */
    async run_sync(arg) {
        arg = arg || {};
        const mode = arg.mode === 'full' ? 'full' : 'incremental';
        const { syncVnpostStock } = require('../lib/vnpost_stock_sync');
        const provider = arg._provider || await this._provider();
        const triggered_by = arg.triggered_by || (this.user ? `manual:${this.user.username || this.user.id}` : 'schedule');
        return syncVnpostStock(this.db, { mode, provider, model: this, force: !!arg.force, now: arg._now, triggered_by });
    }

    /**
     * Nút "Đồng bộ ngay/toàn bộ" trên web: KHÔNG chạy trong request HTTP (full ~13' vì throttle → timeout,
     * log kẹt). Kiểm cấu hình + không có lượt đang chạy, rồi tạo dòng sys.schedule chạy 1 lần NGAY
     * (runner tick ≤60s, Bull queue). Trả { queued, schedule_id, mode }.
     */
    async queue_sync(arg) {
        arg = arg || {};
        const mode = arg.mode === 'full' ? 'full' : 'incremental';
        await this._provider(); // lỗi cấu hình → ném rõ ngay tại nút bấm
        const { isRunning, queueManualRun } = require('../lib/vnpost_stock_sync');
        const running = await isRunning(this.db);
        if (running) throw new Error(`Đang có lượt đồng bộ chạy (log #${running.id}, bắt đầu ${running.started_at instanceof Date ? running.started_at.toISOString() : running.started_at}) — chờ xong rồi bấm lại`);
        const who = this.user ? `manual:${this.user.username || this.user.id}` : 'manual';
        const row = await queueManualRun(this.db, mode, who);
        return { queued: true, schedule_id: row && row.id, mode, message: `Đã xếp lịch đồng bộ ${mode === 'full' ? 'TOÀN BỘ' : 'incremental'} — chạy trong ≤1 phút, xem nhật ký bên dưới` };
    }

    async _provider() {
        const SP = this.db.getModel('sys.service.provider');
        const p = await SP.get_provider('btcom26');
        if (!p) throw new Error('Chưa tạo provider btcom26 — System → Settings → Providers → thêm "btcom26 — tồn kho VNPOST"');
        if (!p.isConfigured()) throw new Error('Provider btcom26 chưa có baseUrl/apiKey');
        return p;
    }
}

module.exports = RtVnpostStock;

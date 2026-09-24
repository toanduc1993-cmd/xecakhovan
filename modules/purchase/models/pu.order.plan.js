const core = require('template-core');
const { DATATYPES, Model } = core.models;
const moment = require('moment');

const auth = require('../auth');

const required = true;

/** Giá 1 ĐVCB từ 1 dòng pu_order_line (price ghi theo `unit`, không phải ĐVCB). */
const PRICE_PER_BASE = 'CASE WHEN ol.qty_base > 0 THEN ol.price * ol.quantity / ol.qty_base ELSE ol.price END';

/**
 * Kế hoạch đặt hàng theo (chủ hàng × kho × tháng).
 *
 * Bảng dùng để người mua lên kế hoạch mua theo 5 tuần trong 1 tháng, dựa trên lịch sử
 * Nhập/Xuất/Tồn cuối của 3 tháng gần nhất và đơn giá + ĐVT của lần nhập kho gần nhất.
 * Chỉ để THAM KHẢO, không tự động sinh PO.
 *
 * `analyze(...)` tính sống (không ghi). `save(...)` chốt snapshot Nhập/Xuất/Tồn +
 * SL người mua nhập theo tuần cho từng SP.
 */
class PurchaseOrderPlan extends Model {
    constructor(db) {
        super('pu_order_plan', {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            owner: { datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            warehouse: { datatype: DATATYPES.INTEGER, required, label: 'Kho', relationship: { model: 'wh.warehouse' } },
            month: { datatype: DATATYPES.DATE, required, label: 'Tháng (ngày 1)' },
            note: { datatype: DATATYPES.STRING_LONG, label: 'Ghi chú', default: '' },
        }, db);
        this._unique = ['owner', 'warehouse', 'month'];
    }

    permissions() {
        return {
            read: auth.PLAN_VIEW.id,
            analyze: auth.PLAN_VIEW.id,
            by_key: auth.PLAN_VIEW.id,
            list: auth.PLAN_VIEW.id,
            save: auth.PLAN_SAVE.id,
            write: auth.PLAN_SAVE.id,
            delete: auth.PLAN_SAVE.id,
            remove: auth.PLAN_SAVE.id,
            compare: auth.PLAN_VIEW.id,
            save_notes: auth.PLAN_SAVE.id,
            history: auth.PLAN_HISTORY.id,
            remove_plan: auth.PLAN_SAVE.id,
        };
    }

    /**
     * Danh sách kế hoạch đã lưu — kèm tên chủ hàng, tên kho và số dòng SP,
     * sắp xếp mới nhất trước. Không phân trang (số kế hoạch tính theo tháng thường nhỏ).
     */
    async list() {
        return this._query(`
            SELECT p.id, p.owner, s.name AS owner_name,
                   p.warehouse, w.name AS warehouse_name,
                   p.month, p.note, p.created_at, p.updated_at,
                   COALESCE(cnt.n, 0) AS line_count
            FROM pu_order_plan p
            LEFT JOIN wh_storer s ON p.owner = s.id
            LEFT JOIN wh_warehouse w ON p.warehouse = w.id
            LEFT JOIN (
                SELECT plan, COUNT(*) AS n
                FROM pu_order_plan_line
                GROUP BY plan
            ) cnt ON cnt.plan = p.id
            ORDER BY p.month DESC, p.updated_at DESC`);
    }

    async sync() {
        await super.sync();
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS ${this.tableName}_owner_wh_month_idx `
            + `ON ${this.tableName}(owner, warehouse, month)`);
    }

    // ---------------------------------------------------------------- helpers

    static _n(v) { const x = Number(v); return isFinite(x) ? x : 0; }

    async _query(text, values) {
        const rs = await this.pool.query({ text, values });
        return rs.rows;
    }

    /** {rows[]} → {[product]: row} */
    static _byProduct(rows) {
        const map = {};
        for (const r of rows) map[r.product] = r;
        return map;
    }

    /** Ngày 1 của tháng chứa `month` (chuẩn hóa để _unique khớp). */
    static _monthStart(month) {
        return moment(month).startOf('month').toDate();
    }

    // ---------------------------------------------------------- data queries

    /**
     * Tồn cuối tháng của mỗi SP tại kho + chủ hàng — tồn tại thời điểm ĐẦU tháng liền sau.
     *
     * Dùng lại engine `wh.report.instock_to_date` để nhất quán với báo cáo XNT
     * (/warehouse/report/xnt). Kết quả: {[product]: qty_base}.
     */
    async _stock_at(warehouse, owner, products, at_date) {
        if (!products.length) return {};
        const Report = this.db.getModel('wh.report');
        const rows = await Report.instock_to_date({
            warehouse, owner, start: at_date,
        });
        const set = new Set(products);
        const out = {};
        for (const r of rows) {
            if (set.has(Number(r.product))) out[r.product] = PurchaseOrderPlan._n(r.quantity);
        }
        return out;
    }

    /**
     * Tổng Nhập kho + Xuất kho trong tháng của mỗi SP tại kho + chủ hàng.
     *
     * Nhập = SUM(quantity > 0), Xuất = SUM(-quantity < 0) từ `inventory_between`.
     * Kết quả: {[product]: {inbound, outbound}}.
     */
    async _movement(warehouse, owner, products, start, end) {
        if (!products.length) return {};
        const Report = this.db.getModel('wh.report');
        const rows = await Report.inventory_between({
            warehouse, owner, start, end,
        });
        const set = new Set(products);
        const out = {};
        for (const r of rows) {
            const pid = Number(r.product);
            if (!set.has(pid)) continue;
            if (!out[pid]) out[pid] = { inbound: 0, outbound: 0 };
            const q = PurchaseOrderPlan._n(r.quantity);
            if (q > 0) out[pid].inbound += q;
            else out[pid].outbound += -q;
        }
        return out;
    }

    /**
     * Đơn giá mua + ĐVT theo lần NHẬP KHO gần nhất của mỗi SP (mọi kho, mọi NCC).
     *
     * Chỉ tính đơn ở trạng thái đã nhập/nhập một phần/hoàn thành (50/51/80) — cùng bộ
     * trạng thái mà `pu.order.risk.recent_purchases` đang dùng để định nghĩa "đã nhập kho".
     * Giá lấy `pu_order_line.price` (theo ĐVT trên PO), KHÔNG quy về ĐVCB — để đúng ý
     * "đơn giá mua theo PO" trên UI.
     *
     * Kết quả: {[product]: {price, unit_id, unit_name, receive_date}}.
     */
    async _last_po_price(owner, products) {
        if (!products.length) return {};
        const rows = await this._query(`
            WITH recv AS (
                SELECT ol.product, ol.price, ol.unit,
                       u.display_name AS unit_name,
                       MAX(il.receive_date) AS receive_date
                FROM wh_inventory_line il
                JOIN pu_order_line ol ON il.order_line_id = ol.id
                JOIN pu_order o ON ol.order_id = o.id
                LEFT JOIN res_unit u ON ol.unit = u.id
                WHERE il.status = 3 AND il.receive_date IS NOT NULL
                  AND o.status IN (50, 51, 80) AND o.owner = $1
                  AND ol.product = ANY($2)
                GROUP BY ol.product, ol.id, ol.price, ol.unit, u.display_name
            )
            SELECT DISTINCT ON (product)
                   product, price, unit AS unit_id, unit_name, receive_date
            FROM recv ORDER BY product, receive_date DESC`,
        [PurchaseOrderPlan._n(owner), products]);
        return PurchaseOrderPlan._byProduct(rows);
    }

    /** Thông tin cơ bản của product: code, name. */
    async _products(products) {
        if (!products.length) return {};
        const rows = await this._query(
            `SELECT id AS product, code, name FROM product WHERE id = ANY($1)`,
            [products]);
        return PurchaseOrderPlan._byProduct(rows);
    }

    // ------------------------------------------------------------- analyze

    /**
     * Tính bảng Nhập/Xuất/Tồn cuối 3 tháng gần nhất + đơn giá PO gần nhất cho danh sách
     * SP đã chọn. KHÔNG ghi DB.
     *
     * @param {number} owner        chủ hàng
     * @param {number} warehouse    kho
     * @param {string|Date} month   tháng đang lập kế hoạch (được chuẩn hóa về ngày 1)
     * @param {number[]} product_ids danh sách SP người dùng đã chọn
     */
    async analyze(owner, warehouse, month, product_ids) {
        const own = PurchaseOrderPlan._n(owner);
        const wh = PurchaseOrderPlan._n(warehouse);
        if (!own || !wh) throw new Error('Thiếu chủ hàng hoặc kho');

        const m0 = PurchaseOrderPlan._monthStart(month);
        const products = (product_ids || []).map(Number).filter((x) => x > 0);

        // 3 tháng gần nhất (T-1 = tháng liền trước m0, T-2, T-3)
        const spans = [1, 2, 3].map((k) => {
            const s = moment(m0).subtract(k, 'month').startOf('month');
            const e = s.clone().endOf('month');
            const nextStart = s.clone().add(1, 'month').startOf('month').toDate();
            return { k, start: s.toDate(), end: e.toDate(), nextStart };
        });

        if (!products.length) {
            return {
                owner: own, warehouse: wh, month: m0,
                spans: spans.map((s) => ({ k: s.k, start: s.start, end: s.end })),
                lines: [],
            };
        }

        // 3 movement × 3 tồn cuối + last-po + products (chạy song song)
        const [mv1, mv2, mv3, st1, st2, st3, price, prods] = await Promise.all([
            this._movement(wh, own, products, spans[0].start, spans[0].end),
            this._movement(wh, own, products, spans[1].start, spans[1].end),
            this._movement(wh, own, products, spans[2].start, spans[2].end),
            this._stock_at(wh, own, products, spans[0].nextStart),
            this._stock_at(wh, own, products, spans[1].nextStart),
            this._stock_at(wh, own, products, spans[2].nextStart),
            this._last_po_price(own, products),
            this._products(products),
        ]);

        const mv = [mv1, mv2, mv3];
        const st = [st1, st2, st3];

        const lines = products.map((p) => {
            const pr = prods[p] || {};
            const pp = price[p] || {};
            const months = [0, 1, 2].map((i) => ({
                inbound: PurchaseOrderPlan._n(mv[i][p] && mv[i][p].inbound),
                outbound: PurchaseOrderPlan._n(mv[i][p] && mv[i][p].outbound),
                end: PurchaseOrderPlan._n(st[i][p]),
            }));
            return {
                product: p,
                code: pr.code || '',
                name: pr.name || '',
                // T-3, T-2, T-1 (thứ tự cột trong ảnh trái → phải)
                m3: months[2],
                m2: months[1],
                m1: months[0],
                last_price: PurchaseOrderPlan._n(pp.price),
                last_unit: pp.unit_id || null,
                last_unit_name: pp.unit_name || '',
                last_receive_date: pp.receive_date || null,
            };
        });

        return {
            owner: own, warehouse: wh, month: m0,
            spans: spans.map((s) => ({ k: s.k, start: s.start, end: s.end })),
            lines,
        };
    }

    // ---------------------------------------------------------------- save

    /**
     * Chốt kế hoạch: upsert header + rewrite toàn bộ dòng SP.
     *
     * Snapshot Nhập/Xuất/Tồn được tính lại tại thời điểm save (không tin số client gửi
     * lên) để đảm bảo lịch sử đúng. Client chỉ cần gửi `products` + `weeks` (SL 5 tuần)
     * + `note` (nếu có).
     *
     * @param {object} payload
     *   {owner, warehouse, month, note, lines:[{product, w1_qty..w5_qty}]}
     */
    async save(payload) {
        const p = payload || {};
        const owner = PurchaseOrderPlan._n(p.owner);
        const warehouse = PurchaseOrderPlan._n(p.warehouse);
        if (!owner || !warehouse) throw new Error('Thiếu chủ hàng hoặc kho');
        const month = PurchaseOrderPlan._monthStart(p.month);
        const client_lines = Array.isArray(p.lines) ? p.lines : [];
        const product_ids = client_lines.map((l) => Number(l.product)).filter((x) => x > 0);

        // Tính lại snapshot từ dữ liệu hiện tại (không tin client)
        const fresh = await this.analyze(owner, warehouse, month, product_ids);
        const freshByProd = {};
        for (const l of fresh.lines) freshByProd[l.product] = l;

        // Upsert header
        const head = { owner, warehouse, month, note: p.note || '' };
        const existed = await this.first([
            ['owner', '=', owner],
            ['warehouse', '=', warehouse],
            ['month', '=', month],
        ]);
        if (existed) head.id = existed.id;
        const saved = await this.write(head);
        const plan_id = existed ? existed.id : saved.id;

        // Rewrite toàn bộ dòng
        const Lines = this.db.getModel('pu.order.plan.line', this.context);
        await Lines.remove([['plan', '=', plan_id]]);

        for (const cl of client_lines) {
            const pid = Number(cl.product);
            if (!pid) continue;
            const snap = freshByProd[pid];
            if (!snap) continue;
            await Lines._write({
                plan: plan_id,
                product: pid,
                in_m3: snap.m3.inbound, out_m3: snap.m3.outbound, end_m3: snap.m3.end,
                in_m2: snap.m2.inbound, out_m2: snap.m2.outbound, end_m2: snap.m2.end,
                in_m1: snap.m1.inbound, out_m1: snap.m1.outbound, end_m1: snap.m1.end,
                last_price: snap.last_price,
                last_unit: snap.last_unit,
                w1_qty: PurchaseOrderPlan._n(cl.w1_qty),
                w2_qty: PurchaseOrderPlan._n(cl.w2_qty),
                w3_qty: PurchaseOrderPlan._n(cl.w3_qty),
                w4_qty: PurchaseOrderPlan._n(cl.w4_qty),
                w5_qty: PurchaseOrderPlan._n(cl.w5_qty),
            }, {}, { no_db_log: true });
        }

        try {
            const SysLog = this.db.getModel('sys.log');
            await SysLog.write({
                username: (this.user && this.user.username) || 'system',
                category: 'pu.order.plan',
                action: 'chốt kế hoạch đặt hàng',
                objectid: plan_id,
                info: {
                    owner, warehouse, month,
                    lines: client_lines.length,
                },
            });
        } catch (e) {
            this.log.warn({ err: e.message }, 'pu.order.plan sys_log soft-fail');
        }

        return { id: plan_id };
    }

    /**
     * So sánh kế hoạch với thực tế mua trong tháng: kế hoạch (tổng 5 tuần từ plan.line)
     * ↔ thực tế đã nhập kho (từ `wh.report.inventory_between`, chỉ phần INBOUND).
     *
     * Trả về theo union SKU (SP có trong kế hoạch OR có nhập trong tháng), kèm delta số
     * tuyệt đối + %, giải trình `note` từ plan.line.
     *
     * @returns {{plan, lines:[{product, code, name, unit_name, planned, actual, delta,
     *            delta_pct, last_price, note, in_plan, in_actual}]}}
     *          plan = null nếu chưa có kế hoạch — vẫn trả actual để tham chiếu.
     */
    async compare(owner, warehouse, month) {
        const own = PurchaseOrderPlan._n(owner);
        const wh = PurchaseOrderPlan._n(warehouse);
        if (!own || !wh) throw new Error('Thiếu chủ hàng hoặc kho');
        const m0 = PurchaseOrderPlan._monthStart(month);
        const mEnd = moment(m0).endOf('month').toDate();

        const plan = await this.by_key(own, wh, m0);

        // Thực tế đã nhập kho trong tháng (không cần giới hạn theo tập SP — hiện cả SP
        // ngoài kế hoạch để người mua thấy nhập gì "chệch hướng").
        const Report = this.db.getModel('wh.report');
        const mv = await Report.inventory_between({
            warehouse: wh, owner: own, start: m0, end: mEnd,
        });
        const actualByProduct = {};
        for (const r of mv) {
            const q = PurchaseOrderPlan._n(r.quantity);
            if (q <= 0) continue; // chỉ đếm inbound
            const pid = Number(r.product);
            actualByProduct[pid] = (actualByProduct[pid] || 0) + q;
        }

        // Đơn giá trung bình thực tế trong tháng (bình quân gia quyền theo SL đã nhận).
        // Giá quy về ĐVCB — cùng đơn vị với last_price đã snapshot lúc lưu plan (đều /ĐVCB).
        // Chỉ tính từ dòng phiếu kho có gắn với PO (order_line_id IS NOT NULL); dòng nhập
        // thủ công không có giá PO thì bỏ qua khỏi trung bình.
        const priceRows = await this._query(`
            SELECT ol.product,
                   SUM(il.qty_approved * ${PRICE_PER_BASE}) AS num,
                   SUM(il.qty_approved) AS den
            FROM wh_inventory_line il
            JOIN pu_order_line ol ON il.order_line_id = ol.id
            JOIN wh_location lo ON il.location = lo.id
            WHERE il.status = 3
              AND il.receive_date >= $1 AND il.receive_date <= $2
              AND il.owner = $3 AND lo.warehouse = $4
              AND il.qty_approved > 0 AND ol.qty_base > 0
            GROUP BY ol.product`,
        [m0, mEnd, own, wh]);
        const avgPriceByProduct = {};
        for (const r of priceRows) {
            const den = PurchaseOrderPlan._n(r.den);
            if (den > 0) avgPriceByProduct[r.product] = PurchaseOrderPlan._n(r.num) / den;
        }

        // Tập SP: hợp của (trong kế hoạch) + (thực tế nhập trong tháng)
        const planLines = (plan && plan.lines) || [];
        const productSet = new Set();
        for (const l of planLines) productSet.add(l.product);
        for (const p of Object.keys(actualByProduct)) productSet.add(Number(p));
        const products = Array.from(productSet);

        if (!products.length) {
            return { plan, lines: [] };
        }

        const prods = await this._products(products);
        const planByProduct = {};
        for (const l of planLines) planByProduct[l.product] = l;

        const lines = products.map((p) => {
            const pl = planByProduct[p];
            const info = prods[p] || {};
            const planned = pl
                ? PurchaseOrderPlan._n(pl.w1_qty) + PurchaseOrderPlan._n(pl.w2_qty)
                    + PurchaseOrderPlan._n(pl.w3_qty) + PurchaseOrderPlan._n(pl.w4_qty)
                    + PurchaseOrderPlan._n(pl.w5_qty)
                : 0;
            const actual = PurchaseOrderPlan._n(actualByProduct[p]);
            const delta = actual - planned;
            const delta_pct = planned > 0 ? delta / planned : null;
            return {
                product: p,
                code: info.code || '',
                name: info.name || '',
                planned, actual, delta, delta_pct,
                last_price: pl ? PurchaseOrderPlan._n(pl.last_price) : 0,
                avg_actual_price: avgPriceByProduct[p] || null,
                note: pl ? (pl.note || '') : '',
                in_plan: !!pl,
                in_actual: actual > 0,
            };
        });
        lines.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

        return { plan, lines };
    }

    /**
     * Lưu giải trình chênh lệch (một note / SP) vào plan.line đã có.
     *
     * @param {number} plan_id
     * @param {object} notes {[product_id]: 'giải trình'}
     */
    async save_notes(plan_id, notes) {
        const pid = PurchaseOrderPlan._n(plan_id);
        if (!pid) throw new Error('Thiếu id kế hoạch');
        const Lines = this.db.getModel('pu.order.plan.line', this.context);
        const map = notes || {};
        let updated = 0;
        for (const product of Object.keys(map)) {
            const line = await Lines.first([
                ['plan', '=', pid],
                ['product', '=', Number(product)],
            ]);
            if (!line) continue;
            await Lines._write({ id: line.id, note: map[product] || '' },
                {}, { no_db_log: true });
            updated += 1;
        }

        try {
            const SysLog = this.db.getModel('sys.log');
            await SysLog.write({
                username: (this.user && this.user.username) || 'system',
                category: 'pu.order.plan',
                action: 'lưu giải trình chênh lệch',
                objectid: pid,
                info: { updated, notes: map },
            });
        } catch (e) {
            this.log.warn({ err: e.message }, 'pu.order.plan.save_notes sys_log soft-fail');
        }
        return { updated };
    }

    /**
     * Xóa kế hoạch (kèm mọi dòng — CASCADE FK). Wrapper để ghi audit log; client gọi
     * `remove_plan` thay vì `remove` để đảm bảo có vết trong sys_log.
     */
    async remove_plan(plan_id) {
        const pid = PurchaseOrderPlan._n(plan_id);
        if (!pid) throw new Error('Thiếu id kế hoạch');
        const existed = await this.first([['id', '=', pid]]);
        if (!existed) return { removed: 0 };
        await this.remove([['id', '=', pid]]);
        try {
            const SysLog = this.db.getModel('sys.log');
            await SysLog.write({
                username: (this.user && this.user.username) || 'system',
                category: 'pu.order.plan',
                action: 'xóa kế hoạch',
                objectid: pid,
                info: { owner: existed.owner, warehouse: existed.warehouse, month: existed.month },
            });
        } catch (e) {
            this.log.warn({ err: e.message }, 'pu.order.plan.remove_plan sys_log soft-fail');
        }
        return { removed: 1 };
    }

    /**
     * Lịch sử thao tác trên 1 kế hoạch từ sys_log. Trả tối đa 50 dòng, mới nhất trước.
     * Không dùng model sys.log.read (yêu cầu quyền sys_view_log), truy vấn trực tiếp
     * để chỉ giới hạn phạm vi trong category=pu.order.plan + objectid → an toàn.
     */
    async history(plan_id) {
        const pid = PurchaseOrderPlan._n(plan_id);
        if (!pid) return [];
        return this._query(`
            SELECT id, username, action, info, created_at
            FROM sys_log
            WHERE category = 'pu.order.plan' AND objectid = $1
            ORDER BY id DESC LIMIT 50`, [pid]);
    }

    /**
     * Lấy kế hoạch đã lưu theo (owner, warehouse, month). Trả null nếu chưa có.
     * Chỉ lấy raw lines từ DB — client dùng để hiện lại số tuần đã nhập.
     */
    async by_key(owner, warehouse, month) {
        const own = PurchaseOrderPlan._n(owner);
        const wh = PurchaseOrderPlan._n(warehouse);
        if (!own || !wh) return null;
        const m0 = PurchaseOrderPlan._monthStart(month);
        const plan = await this.first([
            ['owner', '=', own],
            ['warehouse', '=', wh],
            ['month', '=', m0],
        ]);
        if (!plan) return null;
        const Lines = this.db.getModel('pu.order.plan.line', this.context);
        plan.lines = await Lines.search([['plan', '=', plan.id]], { orderBy: 'id ASC' });
        return plan;
    }
}

module.exports = PurchaseOrderPlan;

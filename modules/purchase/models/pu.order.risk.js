const core = require('template-core');
const { DATATYPES, Model } = core.models;
const moment = require('moment');

const auth = require('../auth');
const metrics = require('../lib/risk-metrics');
const flags = require('../lib/risk-flags');

const required = true;

/** Trạng thái dòng phiếu kho: 9 = "Tạm giữ" (modules/warehouse/models/const.js). */
const INV_LINE_HELD = 9;
/** Trạng thái dòng phiếu kho: 3 = "Đã nhận". */
const INV_LINE_RECEIVED = 3;
/** wh_inventory.operation = 2 → phiếu xuất kho. */
const INV_OPERATION_SHIP = 2;
/** wh_inventory.status = 22 → "Đã xuất kho"; nhỏ hơn là chưa xuất xong. */
const INV_SHIPPED = 22;

/** Giá 1 ĐVCB từ một dòng đơn mua (price ghi theo `unit`, không phải ĐVCB). */
const PRICE_PER_BASE = 'CASE WHEN ol.qty_base > 0 THEN ol.price * ol.quantity / ol.qty_base ELSE ol.price END';

/**
 * Bảng kiểm soát rủi ro tồn kho của một đơn mua.
 *
 * `analyze()` tính sống từ dữ liệu hiện tại (không ghi gì). `save()` chốt snapshot + giải trình
 * của người mua để làm vết kiểm soát. Trang chỉ CẢNH BÁO — không chặn state machine pu.order.
 */
class PurchaseOrderRisk extends Model {
    constructor(db) {
        super('pu_order_risk', {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            order_id: { datatype: DATATYPES.INTEGER, required, label: 'Đơn mua', relationship: { model: 'pu.order', ondelete: 'CASCADE' } },
            owner: { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            params: { datatype: DATATYPES.JSONB, label: 'Tham số đã dùng' },
            red_count: { datatype: DATATYPES.INTEGER, label: 'Số SKU cờ đỏ', default: 0 },
            yellow_count: { datatype: DATATYPES.INTEGER, label: 'Số SKU cờ vàng', default: 0 },
            total_order_qty: { datatype: DATATYPES.FLOAT, label: 'Tổng SL đề xuất', default: 0 },
            total_value: { datatype: DATATYPES.MONEY_VND, label: 'Giá trị đơn', default: 0 },
            doi_after: { datatype: DATATYPES.FLOAT, label: 'DOI sau nhập toàn đơn' },
            lead_days: { datatype: DATATYPES.INTEGER, label: 'Lead time (ngày)', default: 0 },
            expected_delivery: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giao hàng dự kiến' },
            computed_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm chốt' },
            computed_by: { datatype: DATATYPES.STRING, label: 'Người chốt' },
            approved_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm duyệt đơn' },
            approved_by: { datatype: DATATYPES.STRING, label: 'Người duyệt đơn' },
        }, db);
        this._unique = ['order_id'];
    }

    permissions() {
        return {
            read: auth.RISK_VIEW.id,
            analyze: auth.RISK_VIEW.id,
            save: auth.RISK_SAVE.id,
            by_order: auth.RISK_VIEW.id,
            recent_purchases: auth.RISK_VIEW.id,
        };
    }

    /**
     * 5 lần mua hàng gần nhất cho các SKU được chọn (dùng cho bảng "Lịch sử mua hàng"
     * dưới trang kiểm soát rủi ro).
     *
     * Chỉ tính đơn ở trạng thái ĐÃ NHẬP KHO (50), NHẬP 1 PHẦN (51), HOÀN THÀNH (80) —
     * đơn hủy/chưa nhận không tính. Thời gian nhập lấy MAX(wh_inventory_line.receive_date)
     * của từng dòng; nếu chưa có dòng phiếu kho nào (edge case) thì rơi về updated_at
     * để không giấu record khỏi tầm mắt người mua.
     *
     * @param {number} owner chủ hàng của PO hiện tại — hàng rào phạm vi
     * @param {number[]} products SKU đã chọn trên UI (subset của SKU trong PO)
     * @returns {Array<{po_code,supplier_name,unit_name,qty_po,price,qty_base,receive_date,product}>}
     */
    async recent_purchases(owner, products) {
        const ids = (products || []).map(metrics.N).filter((x) => x > 0);
        if (!ids.length || !metrics.N(owner)) return [];
        // 5 lần mua gần nhất CHO MỖI SKU (không phải 5 tổng), gộp mọi NCC.
        // ROW_NUMBER partition theo product để mỗi SKU độc lập.
        return this._query(`
            WITH agg AS (
                SELECT o.code AS po_code,
                       o.id AS order_id,
                       ol.product,
                       s.name AS supplier_name,
                       u.display_name AS unit_name,
                       ol.quantity AS qty_po,
                       ol.price,
                       ol.qty_base,
                       MAX(il.receive_date) AS receive_date,
                       o.updated_at
                FROM pu_order o
                JOIN pu_order_line ol ON ol.order_id = o.id
                LEFT JOIN product_supplier s ON o.supplier = s.id
                LEFT JOIN res_unit u ON ol.unit = u.id
                LEFT JOIN wh_inventory_line il
                       ON il.order_line_id = ol.id AND il.status = $3
                WHERE o.status IN (50, 51, 80)
                  AND o.owner = $1
                  AND ol.product = ANY($2)
                GROUP BY o.id, ol.id, s.name, u.display_name
            ),
            ranked AS (
                SELECT agg.*,
                       ROW_NUMBER() OVER (
                           PARTITION BY product
                           ORDER BY COALESCE(receive_date, updated_at) DESC
                       ) AS rn
                FROM agg
            )
            SELECT po_code, order_id, product, supplier_name, unit_name,
                   qty_po, price, qty_base, receive_date
            FROM ranked
            WHERE rn <= 5
            ORDER BY product, COALESCE(receive_date, updated_at) DESC`,
        [metrics.N(owner), ids, INV_LINE_RECEIVED]);
    }

    /** Base Model không tự tạo index cho FK — thêm tay, idempotent. */
    async sync() {
        await super.sync();
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS ${this.tableName}_created_at_idx ON ${this.tableName}(created_at)`);
    }

    // ------------------------------------------------------------------ helpers

    async _query(text, values) {
        const rs = await this.pool.query({ text, values });
        return rs.rows;
    }

    /** rows[] → {[product]: row} */
    static _byProduct(rows, key) {
        const map = {};
        for (const r of rows) map[r.product] = key ? metrics.N(r[key]) : r;
        return map;
    }

    /**
     * Tồn hiện tại + SL cận date, theo chủ hàng và kho nhập của đơn.
     *
     * Chỉ tính tồn ở KHO NHẬP của PO (pu_order.destination), không cộng gộp toàn bộ kho của
     * chủ hàng. Nếu đơn chưa khai kho nhập → fallback: đếm toàn bộ kho của chủ hàng.
     *
     * Lưu ý: sức bán (mv_sale_gt_report) không có chiều kho → DOI ở đây phản ánh khả năng
     * đáp ứng của riêng kho nhập so với tốc độ bán toàn công ty của chủ hàng, không phải
     * DOI ở phạm vi toàn chủ hàng như trước.
     */
    async _stock(owner, warehouse, products, exp_months) {
        return this._query(`
            SELECT i.product,
                   SUM(i.qty_instock) AS stock,
                   SUM(CASE WHEN i.expired_date IS NOT NULL
                             AND i.expired_date < NOW() + ($4 * INTERVAL '1 month')
                            THEN i.qty_instock ELSE 0 END) AS near_expiry
            FROM wh_inventory_line i
            JOIN wh_location l ON i.location = l.id
            WHERE i.qty_instock > 0 AND i.owner = $1 AND i.product = ANY($2)
              AND ($3::int IS NULL OR l.warehouse = $3)
            GROUP BY i.product`,
        [owner, products, metrics.N(warehouse) || null, metrics.N(exp_months) || 3]);
    }

    /**
     * SL đang tạm giữ cho khách nhưng chưa xuất kho.
     *
     * Cần riêng con số này vì inventory-allocator đã trừ phần tạm giữ khỏi qty_instock rồi,
     * trong khi check_availability().pending vẫn còn tính nó → xem comment trong risk-metrics.
     */
    async _held(owner, products) {
        return this._query(`
            SELECT l.product, SUM(l.qty_base) AS qty
            FROM wh_inventory_line l
            JOIN wh_inventory i ON l.inventory = i.id
            WHERE l.status = $3 AND i.operation = $4 AND i.status < $5
              AND l.owner = $1 AND l.product = ANY($2)
            GROUP BY l.product`,
        [owner, products, INV_LINE_HELD, INV_OPERATION_SHIP, INV_SHIPPED]);
    }

    /**
     * Sức bán theo tháng từ analytics layer `mv_sale_gt_report` (MV refresh ~15 phút),
     * KHÔNG query thẳng bảng vận hành. Trả bán T-1/T-2/T-3 (tháng đủ) và 30 ngày gần nhất.
     */
    async _velocity(owner, products) {
        const m1s = moment().subtract(1, 'month').startOf('month');
        const m2s = moment().subtract(2, 'month').startOf('month');
        const m3s = moment().subtract(3, 'month').startOf('month');
        const d30 = moment().subtract(30, 'days');
        return this._query(`
            SELECT product,
                SUM(CASE WHEN order_date >= $3 AND order_date < $4 THEN qty_base ELSE 0 END) AS m1,
                SUM(CASE WHEN order_date >= $5 AND order_date < $3 THEN qty_base ELSE 0 END) AS m2,
                SUM(CASE WHEN order_date >= $6 AND order_date < $5 THEN qty_base ELSE 0 END) AS m3,
                SUM(CASE WHEN order_date >= $7 THEN qty_base ELSE 0 END) AS d30
            FROM mv_sale_gt_report
            WHERE owner = $1 AND product = ANY($2) AND order_date >= $6
            GROUP BY product`,
        [owner, products,
            m1s.toDate(), m1s.clone().add(1, 'month').toDate(), m2s.toDate(), m3s.toDate(),
            d30.toDate()]);
    }

    /** Lần nhập kho gần nhất của mỗi SKU (ngày, SL, giá/ĐVCB) — bỏ qua chính đơn đang xem. */
    async _last_purchase(owner, products, exclude_order) {
        return this._query(`
            WITH recv AS (
                SELECT ol.product, ol.id AS line_id,
                       MAX(il.receive_date) AS received_at,
                       SUM(il.qty_base) AS qty,
                       MAX(${PRICE_PER_BASE}) AS price
                FROM wh_inventory_line il
                JOIN pu_order_line ol ON il.order_line_id = ol.id
                JOIN pu_order o ON ol.order_id = o.id
                WHERE il.status = $4 AND il.receive_date IS NOT NULL
                  AND il.owner = $1 AND ol.product = ANY($2) AND o.id <> $3
                GROUP BY ol.product, ol.id
            )
            SELECT DISTINCT ON (product)
                   product, received_at AS date_prev, qty AS qty_prev, price AS price_prev
            FROM recv ORDER BY product, received_at DESC`,
        [owner, products, metrics.N(exclude_order), INV_LINE_RECEIVED]);
    }

    /** SL đã bán kể từ lần nhập trước của từng SKU (mỗi SKU một mốc thời gian khác nhau). */
    async _sold_since(owner, products, sinceByProduct) {
        const ids = products.filter((p) => sinceByProduct[p]);
        if (!ids.length) return [];
        return this._query(`
            SELECT v.product, COALESCE(SUM(g.qty_base), 0) AS qty
            FROM unnest($2::int[], $3::timestamptz[]) AS v(product, since)
            LEFT JOIN mv_sale_gt_report g
                   ON g.product = v.product AND g.owner = $1 AND g.order_date >= v.since
            GROUP BY v.product`,
        [owner, ids, ids.map((p) => sinceByProduct[p])]);
    }

    /** Thông tin SP: quy cách (bội số đặt), hạn dùng, combo, tên ĐVCB. */
    async _products(products) {
        return this._query(`
            SELECT p.id AS product, p.code, p.name, p.is_combo,
                   COALESCE(p.items_per_box, 1) AS items_per_box,
                   p.life_time, u.display_name AS unit_name
            FROM product p
            LEFT JOIN res_unit u ON p.default_uom = u.id AND u.rate = 1
            WHERE p.id = ANY($1)`, [products]);
    }

    // ------------------------------------------------------------------ analyze

    /**
     * Điểm vào cho UI: tính bảng kiểm soát rồi giấu giá nếu thiếu quyền.
     *
     * @param {number} order_id
     * @param {object} [override] tham số chính sách người dùng chỉnh trên UI
     */
    async analyze(order_id, override) {
        return this._mask_price(await this._compute(order_id, override));
    }

    /**
     * Tính bảng kiểm soát, KHÔNG che giá. Đặt tên có "_" để không gọi được qua
     * /system/model/execute (core/db/index.js chặn method bắt đầu bằng "_").
     * save() dùng bản này để snapshot lưu đúng số tiền thật.
     */
    async _compute(order_id, override) {
        const id = metrics.N(order_id);
        if (!id) throw new Error('Thiếu mã đơn mua');

        // Đọc qua model pu.order để thừa hưởng scope chủ hàng/NCC của pu.order._search().
        // KHÔNG query thẳng pu_order — sẽ mất hàng rào phân quyền.
        const Order = this.db.getModel('pu.order', this.context);
        const order = await Order.first([['pu_order.id', '=', id]], {
            includes: ['supplier'],
            fields: ['pu_order.*', 'supplier.name'],
        });
        if (!order) throw new Error(`Không tìm thấy đơn mua ${order_id} hoặc bạn không có quyền xem`);

        const params = await this.read_params(override);
        const lead = metrics.lead_time(order.expected_delivery);

        const Line = this.db.getModel('pu.order.line', this.context);
        const raw_lines = await Line.search([['order_id', '=', id]], {
            fields: ['pu_order_line.*'],
            orderBy: 'pu_order_line.id ASC',
        });

        // Một dòng một SKU: đơn có thể có nhiều dòng cùng SP → gộp lại.
        const byProduct = {};
        for (const l of raw_lines) {
            const qty = metrics.N(l.qty_base);
            if (qty <= 0) continue;
            if (!byProduct[l.product]) {
                byProduct[l.product] = { product: l.product, order_line_id: l.id, order_qty: 0, _value: 0 };
            }
            const agg = byProduct[l.product];
            agg.order_qty += qty;
            // giá/ĐVCB bình quân gia quyền (price ghi theo `unit`, phải quy về ĐVCB)
            agg._value += metrics.N(l.price) * metrics.N(l.quantity);
        }
        const products = Object.keys(byProduct).map(Number);

        if (!products.length) {
            return {
                order: this._order_head(order), params, lead,
                lines: [], summary: metrics.summarize([]), warnings: this._warnings(lead, order),
            };
        }

        const owner = order.owner;
        const [stock, held, velocity, purchasing, avail, prods, last] = await Promise.all([
            this._stock(owner, order.destination, products, params.exp_months),
            this._held(owner, products),
            this._velocity(owner, products),
            this.db.getModel('pu.source', this.context).count_purchasing(owner, products, id),
            this.db.getModel('sale.order', this.context).check_availability(0, owner, products),
            this._products(products),
            this._last_purchase(owner, products, id),
        ]);

        const mStock = PurchaseOrderRisk._byProduct(stock);
        const mHeld = PurchaseOrderRisk._byProduct(held, 'qty');
        const mVel = PurchaseOrderRisk._byProduct(velocity);
        const mProd = PurchaseOrderRisk._byProduct(prods);
        const mLast = PurchaseOrderRisk._byProduct(last);

        const since = {};
        for (const p of products) if (mLast[p] && mLast[p].date_prev) since[p] = mLast[p].date_prev;
        const mSold = PurchaseOrderRisk._byProduct(await this._sold_since(owner, products, since), 'qty');

        const lines = products.map((p) => {
            const agg = byProduct[p];
            const info = mProd[p] || {};
            const st = mStock[p] || {};
            const vel = mVel[p] || {};
            const lp = mLast[p] || {};

            const raw = {
                product: p,
                order_line_id: agg.order_line_id,
                code: info.code || '',
                name: info.name || '',
                unit_name: info.unit_name || '',
                is_combo: info.is_combo === true,
                items_per_box: metrics.N(info.items_per_box),
                life_time: info.life_time === null || info.life_time === undefined ? null : metrics.N(info.life_time),

                date_prev: lp.date_prev || null,
                qty_prev: metrics.N(lp.qty_prev),
                price_prev: metrics.N(lp.price_prev),
                price_now: agg.order_qty ? agg._value / agg.order_qty : 0,
                sold_since: metrics.N(mSold[p]),

                m3: metrics.N(vel.m3), m2: metrics.N(vel.m2), m1: metrics.N(vel.m1), d30: metrics.N(vel.d30),

                stock: metrics.N(st.stock),
                intransit: purchasing[p] ? metrics.N(purchasing[p].qty_base) : 0,
                intransit_orders: purchasing[p] ? purchasing[p].orders : [],
                reserved: avail[p] ? metrics.N(avail[p].pending) : 0,
                held: metrics.N(mHeld[p]),
                near_expiry: metrics.N(st.near_expiry),

                order_qty: agg.order_qty,
            };
            const m = metrics.compute_line(raw, params, lead.days);
            const f = flags.evaluate(raw, m, params);
            return Object.assign(raw, { metrics: m }, f);
        });

        return {
            order: this._order_head(order),
            params, lead, lines,
            summary: metrics.summarize(lines),
            warnings: this._warnings(lead, order),
        };
    }

    /**
     * Giấu mọi con số tiền với user không có quyền "Xem giá nhập" — cùng hàng rào mà
     * pu.order.line.search() đang dựng, nếu không thì trang này thành đường vòng lộ giá.
     */
    _mask_price(result) {
        if (this._user_can(auth.VIEW_PRICE)) {
            result.can_view_price = true;
            return result;
        }
        result.can_view_price = false;
        for (const l of result.lines) {
            delete l.price_prev;
            delete l.price_now;
            delete l.metrics.price_delta;
            delete l.metrics.money;
            // lý do cảnh báo có thể chứa % chênh giá
            l.reasons = l.reasons.filter((r) => r.indexOf('Giá tăng') !== 0);
        }
        delete result.summary.money;
        return result;
    }

    _order_head(order) {
        return {
            id: order.id, code: order.code, status: order.status,
            owner: order.owner, supplier: order.supplier,
            supplier_name: order.supplier_name || '',
            expected_delivery: order.expected_delivery || null,
            destination: order.destination || null,
        };
    }

    /** Cảnh báo mức đơn (không phải cờ SKU) hiện trên đầu trang. */
    _warnings(lead, order) {
        const out = [];
        if (lead.missing) {
            out.push('Đơn chưa có ngày giao dự kiến — SL nên mua đang tính với lead time 0 ngày. '
                + 'Điền "Giao hàng dự kiến" trên đơn để có con số đúng.');
        } else if (lead.overdue) {
            out.push('Ngày giao dự kiến đã qua — lead time tính bằng 0 ngày.');
        }
        // 20 Đã duyệt / 30 Đã đặt mua / 40 Hàng đã về đều được tính là "đang mua"
        if ([20, 30, 40].indexOf(order.status) >= 0) {
            out.push('Đơn đang ở trạng thái đang mua — cột "Hàng đang về" đã loại trừ chính đơn này '
                + 'để không đếm trùng với "SL đề xuất".');
        }
        return out;
    }

    /** Tham số chính sách: mặc định từ res_setting, cho phép UI ghi đè tạm thời. */
    async read_params(override) {
        const Setting = this.db.getModel('res.setting');
        const saved = await Setting.read_to_object('pu.risk');
        const p = {};
        for (const k of Object.keys(DEFAULT_PARAMS)) {
            const v = override && override[k] !== undefined && override[k] !== '' ? override[k]
                : (saved[`pu.risk.${k}`] !== undefined ? saved[`pu.risk.${k}`] : DEFAULT_PARAMS[k]);
            p[k] = metrics.N(v);
        }
        return p;
    }

    // ------------------------------------------------------------------ save

    /**
     * Chốt bảng kiểm soát: lưu snapshot + giải trình người mua, ghi audit log.
     *
     * @param {number} order_id
     * @param {object} override tham số đã dùng
     * @param {object} notes {[product]: 'giải trình'}
     */
    async save(order_id, override, notes) {
        const result = await this._compute(order_id, override);
        const Lines = this.db.getModel('pu.order.risk.line', this.context);
        const _notes = notes || {};
        const s = result.summary;

        const head = {
            order_id: result.order.id,
            owner: result.order.owner,
            params: result.params,
            red_count: s.red_count,
            yellow_count: s.yellow_count,
            total_order_qty: s.order_qty,
            total_value: s.money,
            doi_after: s.doi_after,
            lead_days: result.lead.days,
            expected_delivery: result.order.expected_delivery,
            computed_at: new Date(),
            computed_by: this.user ? this.user.username : 'system',
        };
        const existed = await this.first([['order_id', '=', result.order.id]]);
        if (existed) head.id = existed.id;
        const saved = await this.write(head);
        const risk_id = existed ? existed.id : saved.id;

        // Snapshot ghi đè toàn bộ: bảng đã chốt phải khớp đúng lần tính này.
        await Lines.remove([['risk', '=', risk_id]]);
        for (const l of result.lines) {
            // no_db_log: một lần chốt đơn 23 SKU sẽ đẻ 23 dòng sys_log "tạo mới" vô nghĩa
            // trên bảng log dùng chung. Vết kiểm soát đã nằm ở dòng log tường minh bên dưới.
            await Lines._write({
                risk: risk_id,
                order_line_id: l.order_line_id,
                product: l.product,
                date_prev: l.date_prev, qty_prev: l.qty_prev,
                price_prev: l.price_prev, price_now: l.price_now,
                sold_since: l.sold_since,
                m3: l.m3, m2: l.m2, m1: l.m1, d30: l.d30, per_day: l.metrics.per_day,
                stock: l.stock, intransit: l.intransit, reserved: l.reserved,
                held: l.held, avail: l.metrics.avail, near_expiry: l.near_expiry,
                doi_now: l.metrics.doi_now, doi_after: l.metrics.doi_after,
                should_qty: l.metrics.should_qty, order_qty: l.order_qty,
                dev_rate: l.metrics.dev_rate, money: l.metrics.money,
                flag: l.flag, reasons: l.reasons,
                note: _notes[l.product] || '',
            }, {}, { no_db_log: true });
        }

        try {
            const SysLog = this.db.getModel('sys.log');
            await SysLog.write({
                username: (this.user && this.user.username) || 'system',
                category: 'pu.order.risk',
                action: 'chốt bảng kiểm soát rủi ro tồn kho',
                objectid: result.order.id,
                info: {
                    code: result.order.code, params: result.params,
                    red: s.red_count, yellow: s.yellow_count,
                    doi_after: s.doi_after, total_value: s.money,
                },
            });
        } catch (e) {
            this.log.warn({ err: e.message }, 'pu.order.risk sys_log soft-fail');
        }

        return { id: risk_id, saved_at: head.computed_at, red_count: s.red_count, yellow_count: s.yellow_count };
    }

    /**
     * Snapshot tự động khi đơn chuyển sang Đã duyệt (status = 20).
     *
     * Gọi từ pu.order.set_status, KHÔNG expose lên UI. Dùng params mặc định hệ thống
     * (res_setting + DEFAULT_PARAMS), giữ nguyên giải trình `note` người mua đã ghi trước
     * đó, đè head + lines mỗi lần duyệt. Đánh dấu `approved_at`/`approved_by` để phân biệt
     * với snapshot người mua tự lưu tay.
     *
     * Fail mềm — caller đã bọc try/catch để không chặn luồng duyệt đơn.
     */
    async snapshot_on_approve(order_id) {
        const id = metrics.N(order_id);
        if (!id) throw new Error('Thiếu mã đơn mua');

        const result = await this._compute(id);
        const Lines = this.db.getModel('pu.order.risk.line', this.context);

        // Giữ giải trình cũ nếu người mua đã lưu tay
        const existed = await this.first([['order_id', '=', result.order.id]]);
        const notes_map = {};
        if (existed) {
            const old_lines = await Lines.search([['risk', '=', existed.id]]);
            for (const l of old_lines) notes_map[l.product] = l.note || '';
        }

        const now = new Date();
        const username = this.user ? this.user.username : 'system';
        const s = result.summary;

        const head = {
            order_id: result.order.id,
            owner: result.order.owner,
            params: result.params,
            red_count: s.red_count,
            yellow_count: s.yellow_count,
            total_order_qty: s.order_qty,
            total_value: s.money,
            doi_after: s.doi_after,
            lead_days: result.lead.days,
            expected_delivery: result.order.expected_delivery,
            computed_at: now,
            computed_by: username,
            approved_at: now,
            approved_by: username,
        };
        if (existed) head.id = existed.id;
        const saved = await this.write(head);
        const risk_id = existed ? existed.id : saved.id;

        await Lines.remove([['risk', '=', risk_id]]);
        for (const l of result.lines) {
            await Lines._write({
                risk: risk_id,
                order_line_id: l.order_line_id,
                product: l.product,
                date_prev: l.date_prev, qty_prev: l.qty_prev,
                price_prev: l.price_prev, price_now: l.price_now,
                sold_since: l.sold_since,
                m3: l.m3, m2: l.m2, m1: l.m1, d30: l.d30, per_day: l.metrics.per_day,
                stock: l.stock, intransit: l.intransit, reserved: l.reserved,
                held: l.held, avail: l.metrics.avail, near_expiry: l.near_expiry,
                doi_now: l.metrics.doi_now, doi_after: l.metrics.doi_after,
                should_qty: l.metrics.should_qty, order_qty: l.order_qty,
                dev_rate: l.metrics.dev_rate, money: l.metrics.money,
                flag: l.flag, reasons: l.reasons,
                note: notes_map[l.product] || '',
            }, {}, { no_db_log: true });
        }

        try {
            const SysLog = this.db.getModel('sys.log');
            await SysLog.write({
                username,
                category: 'pu.order.risk',
                action: 'auto-snapshot khi duyệt đơn',
                objectid: result.order.id,
                info: {
                    code: result.order.code, params: result.params,
                    red: s.red_count, yellow: s.yellow_count,
                    doi_after: s.doi_after, total_value: s.money,
                },
            });
        } catch (e) {
            this.log.warn({ err: e.message }, 'pu.order.risk auto-snapshot sys_log soft-fail');
        }

        return { id: risk_id, approved_at: now, red_count: s.red_count, yellow_count: s.yellow_count };
    }

    /** Bảng đã chốt gần nhất của đơn (để mở lại trang thấy giải trình cũ). */
    async by_order(order_id) {
        const risk = await this.first([['order_id', '=', metrics.N(order_id)]]);
        if (!risk) return null;
        const Lines = this.db.getModel('pu.order.risk.line', this.context);
        risk.lines = await Lines.search([['risk', '=', risk.id]], { orderBy: 'id ASC' });
        return risk;
    }
}

/** Mặc định khi res_setting chưa có giá trị — trùng với seed trong index.js. */
const DEFAULT_PARAMS = {
    doi_target: 10,
    doi_red: 20,
    price_up: 5,
    sell_thru: 70,
    trend_down: 30,
    dev_max: 20,
    exp_max: 10,
    exp_months: 3,
    intransit_days: 30,
};
PurchaseOrderRisk.DEFAULT_PARAMS = DEFAULT_PARAMS;

module.exports = PurchaseOrderRisk;

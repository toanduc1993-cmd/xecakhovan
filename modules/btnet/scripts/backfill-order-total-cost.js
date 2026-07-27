/**
 * Backfill total_cost cho đơn hàng bị ghi NaN (root cause "thanh tổng 0đ" App Đi tuyến).
 *
 * Bối cảnh: cột float chấp nhận NaN; line thiếu vat/discount thời chưa có guard → _calc_cost
 * ra NaN và bị lưu. 1 đơn NaN trong tập SUM → cả tổng NaN → JSON null → App/BC hiện 0đ.
 *
 * AN TOÀN:
 *  - Mặc định DRY-RUN (chỉ in số đơn + tổng trước/sau, KHÔNG ghi). Chạy thật cần --apply.
 *  - Tính lại từ sale_order_line bằng ĐÚNG sale.order._calc_cost của core (không công thức riêng).
 *  - CHỈ sửa total_cost. ⚠️ KHÔNG đụng total_receivable (liên quan công nợ/kế toán) —
 *    các đơn này total_receivable cũng NaN: BÁO LẠI, chờ quyết định riêng.
 *  - Idempotent: UPDATE có điều kiện WHERE total_cost = 'NaN' — chạy lần 2 tìm thấy 0 đơn.
 *
 * Chạy: node scripts/run.js btnet/backfill-order-total-cost [--apply]
 */
const yargs = require('yargs');
const SaleOrder = require('../../sale/models/sale.order');

/** Dòng DB → input _calc_cost: ép số, null → 0 (đúng default cột). KHÔNG tự chế công thức. */
function toCalcLines(rows) {
    return (rows || []).map((l) => ({
        product: l.product,
        product_code: l.product_code,
        quantity: Number(l.quantity),
        price: Number(l.price),
        discount: l.discount == null ? 0 : Number(l.discount),
        discount_rate: l.discount_rate == null ? 0 : Number(l.discount_rate),
        vat: l.vat == null ? 0 : Number(l.vat),
    }));
}

/** Tính lại total_cost bằng đúng công thức core (prototype — _calc_cost không dùng this/DB). */
function recomputeCost(lineRows) {
    return SaleOrder.prototype._calc_cost(toCalcLines(lineRows));
}

async function backfill(db, { apply = false } = {}) {
    const pool = db.pool;
    const bad = await pool.query(
        `SELECT id, code, status, total_cost::text AS old_cost, total_receivable::text AS receivable
         FROM sale_order WHERE total_cost = 'NaN'::float8 ORDER BY id`);
    const report = {
        mode: apply ? 'APPLY' : 'DRY-RUN',
        found: bad.rows.length,
        fixed: 0,
        sum_new_cost: 0,
        rows: [],
        skipped: [],
        receivable_nan_untouched: 0, // báo lại — KHÔNG tự sửa
    };
    for (const o of bad.rows) {
        const lr = await pool.query(
            `SELECT l.product, p.code AS product_code, l.quantity, l.price, l.discount, l.discount_rate, l.vat
             FROM sale_order_line l LEFT JOIN product p ON p.id = l.product
             WHERE l.order_id = $1 AND l.quantity > 0 ORDER BY l.id`, [o.id]);
        const newCost = recomputeCost(lr.rows);
        if (!Number.isFinite(newCost)) {
            report.skipped.push({ id: o.id, code: o.code, reason: 'dòng hàng cũng chứa dữ liệu không hợp lệ — cần xử lý tay' });
            continue;
        }
        if (o.receivable === 'NaN') report.receivable_nan_untouched += 1;
        report.rows.push({
            id: o.id, code: o.code, status: o.status, lines: lr.rows.length,
            old_total_cost: o.old_cost, new_total_cost: newCost,
            total_receivable: `${o.receivable} (KHÔNG đụng)`,
        });
        report.sum_new_cost += newCost;
        if (apply) {
            // Điều kiện WHERE giữ idempotent + không ghi đè đơn đã được sửa/ghi lại đúng.
            const r = await pool.query(
                `UPDATE sale_order SET total_cost = $2 WHERE id = $1 AND total_cost = 'NaN'::float8`,
                [o.id, newCost]);
            report.fixed += r.rowCount;
        }
    }
    return report;
}

function execute(context) {
    const args = yargs(context.args || []).argv;
    const apply = args.apply === true;
    backfill(context.db, { apply })
        .then((report) => {
            context.db.log('system', `Backfill total_cost NaN (${report.mode})`, 'btnet.backfill-order-total-cost', report);
            console.log('[backfill-total-cost]', JSON.stringify(report, null, 2));
            if (!apply) console.log('[backfill-total-cost] DRY-RUN — KHÔNG ghi. Thêm --apply sau khi đã duyệt số liệu.');
            if (report.receivable_nan_untouched) {
                console.log(`[backfill-total-cost] ⚠️ ${report.receivable_nan_untouched} đơn có total_receivable = NaN — KHÔNG tự sửa (công nợ/kế toán), cần quyết định riêng.`);
            }
        })
        .catch((err) => console.error('[backfill-total-cost] FAILED:', err.message));
}

module.exports = { execute, backfill, recomputeCost, toCalcLines };

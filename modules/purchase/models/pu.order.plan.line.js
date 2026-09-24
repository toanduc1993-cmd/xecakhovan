const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const required = true;

/**
 * Một dòng SP trong kế hoạch đặt hàng.
 *
 * Cột Nhập/Xuất/Tồn cuối T-1..T-3 là SNAPSHOT tại thời điểm bấm Lưu — cố ý không tính
 * lại khi đọc, để kế hoạch đã lưu tái hiện đúng con số người mua đã thấy.
 * Cột w1_qty..w5_qty là SL người mua tự nhập; giá trị mỗi tuần = SL × last_price được
 * tính ở frontend (không lưu để tránh dữ liệu trùng).
 * SL theo ĐVT trên PO gần nhất (khớp với last_unit), không quy về ĐVCB.
 */
class PurchaseOrderPlanLine extends Model {
    constructor(db) {
        super('pu_order_plan_line', {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            plan: { datatype: DATATYPES.INTEGER, required, label: 'Kế hoạch', relationship: { model: 'pu.order.plan', ondelete: 'CASCADE' } },
            product: { datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: { model: 'product' } },

            // Snapshot Nhập / Xuất / Tồn cuối theo tháng gần nhất
            in_m3: { datatype: DATATYPES.FLOAT, label: 'Nhập T-3', default: 0 },
            out_m3: { datatype: DATATYPES.FLOAT, label: 'Xuất T-3', default: 0 },
            end_m3: { datatype: DATATYPES.FLOAT, label: 'Tồn cuối T-3', default: 0 },
            in_m2: { datatype: DATATYPES.FLOAT, label: 'Nhập T-2', default: 0 },
            out_m2: { datatype: DATATYPES.FLOAT, label: 'Xuất T-2', default: 0 },
            end_m2: { datatype: DATATYPES.FLOAT, label: 'Tồn cuối T-2', default: 0 },
            in_m1: { datatype: DATATYPES.FLOAT, label: 'Nhập T-1', default: 0 },
            out_m1: { datatype: DATATYPES.FLOAT, label: 'Xuất T-1', default: 0 },
            end_m1: { datatype: DATATYPES.FLOAT, label: 'Tồn cuối T-1', default: 0 },

            // Snapshot giá + ĐVT theo lần nhập gần nhất
            last_price: { datatype: DATATYPES.DECIMAL, label: 'Đơn giá mua gần nhất', default: 0 },
            last_unit: { datatype: DATATYPES.INTEGER, label: 'ĐVT theo PO', relationship: { model: 'res.unit' } },

            // Kế hoạch theo tuần — người mua nhập
            w1_qty: { datatype: DATATYPES.FLOAT, label: 'SL tuần 1', default: 0 },
            w2_qty: { datatype: DATATYPES.FLOAT, label: 'SL tuần 2', default: 0 },
            w3_qty: { datatype: DATATYPES.FLOAT, label: 'SL tuần 3', default: 0 },
            w4_qty: { datatype: DATATYPES.FLOAT, label: 'SL tuần 4', default: 0 },
            w5_qty: { datatype: DATATYPES.FLOAT, label: 'SL tuần 5', default: 0 },

            // Giải trình khi so sánh kế hoạch với thực tế mua
            note: { datatype: DATATYPES.STRING_LONG, label: 'Giải trình chênh lệch', default: '' },
        }, db);
        this._unique = ['plan', 'product'];
    }

    permissions() {
        return {
            read: auth.PLAN_VIEW.id,
            write: auth.PLAN_SAVE.id,
            delete: auth.PLAN_SAVE.id,
        };
    }

    async sync() {
        await super.sync();
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS ${this.tableName}_plan_idx ON ${this.tableName}(plan)`);
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS ${this.tableName}_product_idx ON ${this.tableName}(product)`);
    }
}

module.exports = PurchaseOrderPlanLine;

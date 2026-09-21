const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const required = true;

/**
 * Một dòng SKU của bảng kiểm soát rủi ro đã chốt.
 *
 * Toàn bộ số ở đây là SNAPSHOT tại thời điểm bấm Lưu — cố ý không tính lại khi đọc, để
 * bản đã ký còn tái hiện được đúng con số người duyệt đã nhìn. Số lượng theo ĐVCB.
 */
class PurchaseOrderRiskLine extends Model {
    constructor(db) {
        super('pu_order_risk_line', {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            risk: { datatype: DATATYPES.INTEGER, required, label: 'Bảng kiểm soát', relationship: { model: 'pu.order.risk', ondelete: 'CASCADE' } },
            order_line_id: { datatype: DATATYPES.INTEGER, label: 'Dòng đơn mua', relationship: { model: 'pu.order.line', ondelete: 'CASCADE' } },
            product: { datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: { model: 'product' } },

            // B · lịch sử mua
            date_prev: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày nhập trước' },
            qty_prev: { datatype: DATATYPES.FLOAT, label: 'SL nhập trước', default: 0 },
            price_prev: { datatype: DATATYPES.DECIMAL, label: 'Giá trước', default: 0 },
            price_now: { datatype: DATATYPES.DECIMAL, label: 'Giá nay', default: 0 },

            // C · sức bán
            sold_since: { datatype: DATATYPES.FLOAT, label: 'Bán từ lần trước', default: 0 },
            m3: { datatype: DATATYPES.FLOAT, label: 'Bán T-3', default: 0 },
            m2: { datatype: DATATYPES.FLOAT, label: 'Bán T-2', default: 0 },
            m1: { datatype: DATATYPES.FLOAT, label: 'Bán T-1', default: 0 },
            d30: { datatype: DATATYPES.FLOAT, label: 'Bán 30 ngày', default: 0 },
            per_day: { datatype: DATATYPES.FLOAT, label: 'BQ/ngày', default: 0 },

            // D · tồn kho
            stock: { datatype: DATATYPES.FLOAT, label: 'Tồn hiện tại', default: 0 },
            intransit: { datatype: DATATYPES.FLOAT, label: 'Hàng đang về', default: 0 },
            reserved: { datatype: DATATYPES.FLOAT, label: 'Đã giữ cho khách', default: 0 },
            held: { datatype: DATATYPES.FLOAT, label: 'Trong đó đã tạm giữ', default: 0 },
            avail: { datatype: DATATYPES.FLOAT, label: 'Tồn khả dụng', default: 0 },
            near_expiry: { datatype: DATATYPES.FLOAT, label: 'Cận date', default: 0 },

            // E · quyết định
            doi_now: { datatype: DATATYPES.FLOAT, label: 'DOI hiện tại' },
            doi_after: { datatype: DATATYPES.FLOAT, label: 'DOI sau nhập' },
            should_qty: { datatype: DATATYPES.FLOAT, label: 'SL nên mua', default: 0 },
            order_qty: { datatype: DATATYPES.FLOAT, label: 'SL đề xuất', default: 0 },
            dev_rate: { datatype: DATATYPES.FLOAT, label: 'Lệch vs nên mua' },
            money: { datatype: DATATYPES.MONEY_VND, label: 'Giá trị tiền', default: 0 },

            // F · cảnh báo
            flag: { datatype: DATATYPES.SHORT_STRING, label: "Cờ", default: "'green'" },
            reasons: { datatype: DATATYPES.JSONB, label: 'Lý do cảnh báo tự động' },
            note: { datatype: DATATYPES.STRING_LONG, label: 'Giải trình người mua', default: '' },
        }, db);
    }

    permissions() {
        return {
            read: auth.RISK_VIEW.id,
            write: auth.RISK_SAVE.id,
            delete: auth.RISK_SAVE.id,
        };
    }

    /**
     * Base Model không tự tạo index cho FK. Mọi lượt đọc/ghi lại snapshot đều lọc theo `risk`
     * nên cột này bắt buộc có index (rule: FK + created_at phải có index).
     */
    async sync() {
        await super.sync();
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS ${this.tableName}_risk_idx ON ${this.tableName}(risk)`);
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS ${this.tableName}_product_idx ON ${this.tableName}(product)`);
    }
}

module.exports = PurchaseOrderRiskLine;

const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const required = true;

/**
 * kpi.channel.target.detail — dòng phân bổ tỉ trọng của một chỉ tiêu kênh.
 * Clone bt.target.detail (module btnet) nhưng:
 *   - target → kpi.channel.target (thay vì bt.target).
 *   - product_category → product.category (TÁCH khỏi bt.category của btnet,
 *     theo nguyên tắc module kpi độc lập — thiết kế v0.5 §0).
 * detail_group nhận một trong: 'customer_group' | 'category' | 'product'.
 */
class KpiChannelTargetDetail extends Model {
    constructor(db) {
        super('kpi_channel_target_detail', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            target: { datatype: DATATYPES.INTEGER, required, label: 'Chỉ tiêu', relationship: { model: 'kpi.channel.target', ondelete: 'CASCADE' } },
            detail_group: { datatype: DATATYPES.STRING, required, label: 'Nhóm chỉ tiêu' },
            customer_group: { datatype: DATATYPES.INTEGER, label: 'Nhóm khách hàng', relationship: { model: 'sale.customer.group' } },
            product_category: { datatype: DATATYPES.INTEGER, label: 'Ngành hàng', relationship: { model: 'product.category', ondelete: 'SET NULL' } },
            product: { datatype: DATATYPES.INTEGER, label: 'Sản phẩm', relationship: { model: 'product' } },
            amount: { datatype: DATATYPES.MONEY_VND, label: 'Giá trị', required },
            percentage: { datatype: DATATYPES.PERCENT, label: 'Tỉ trọng', required },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = KpiChannelTargetDetail;

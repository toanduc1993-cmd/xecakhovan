const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * bt.region.group.price — Ánh xạ (khu vực × nhóm) → sale_price (ADR-0002). KHÔNG dựng cơ chế giá
 * mới; chỉ trỏ tới bảng giá sale_price sẵn có. Hiệu lực theo thời gian (from_date/to_date).
 */
class BtRegionGroupPrice extends Model {
    constructor(db) {
        super('bt_region_group_price', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            region_id: { datatype: DATATYPES.INTEGER, required, label: 'Khu vực', relationship: { model: 'bt.region' } },
            group_id: { datatype: DATATYPES.INTEGER, required, label: 'Nhóm thành viên', relationship: { model: 'sale.customer.group' } },
            sale_price_id: { datatype: DATATYPES.INTEGER, required, label: 'Bảng giá', relationship: { model: 'sale.price' } },
            from_date: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Hiệu lực từ' },
            to_date: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Hiệu lực đến' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = BtRegionGroupPrice;

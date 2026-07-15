const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * bt.region.product — Danh mục theo khu vực: SKU nào được bán ở khu vực nào (ADR-0002).
 * Nạp qua ETL từ ERP/DMS. Catalog member = SKU ở đây (đang kinh doanh) ∩ có dòng giá.
 */
class BtRegionProduct extends Model {
    constructor(db) {
        super('bt_region_product', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            region_id: { datatype: DATATYPES.INTEGER, required, label: 'Khu vực', relationship: { model: 'bt.region' } },
            product_id: { datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: { model: 'product' } },
            status: { datatype: DATATYPES.SHORT_STRING, label: 'Trạng thái' },
            external_id: { datatype: DATATYPES.SHORT_STRING, label: 'ID nguồn' },
        }, db);
    }

    permissions() {
        return {
            read: auth.MANAGE.id,
            search: auth.MANAGE.id,
            write: auth.MANAGE.id,
            count: auth.MANAGE.id,
            get_fields: auth.MANAGE.id,
        };
    }
}

module.exports = BtRegionProduct;

const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * bt.region — Khu vực/tỉnh triển khai App Member (ADR-0002). storer_id = owner đơn hàng,
 * warehouse_id = kho phục vụ tồn theo tỉnh. Nạp/duyệt qua web admin hoặc ETL từ ERP/DMS.
 */
class BtRegion extends Model {
    constructor(db) {
        super('bt_region', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            code: { datatype: DATATYPES.SHORT_STRING, required, label: 'Mã khu vực' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên khu vực' },
            storer_id: { datatype: DATATYPES.INTEGER, label: 'Chủ hàng (owner)', relationship: { model: 'wh.storer' } },
            warehouse_id: { datatype: DATATYPES.INTEGER, label: 'Kho', relationship: { model: 'wh.warehouse' } },
            status: { datatype: DATATYPES.SHORT_STRING, label: 'Trạng thái' },
            external_id: { datatype: DATATYPES.SHORT_STRING, label: 'ID nguồn' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = BtRegion;

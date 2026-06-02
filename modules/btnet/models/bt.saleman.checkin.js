const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * bt.saleman.checkin — Check-in GPS khi thăm KH (Pilot R-BE-1).
 * Nguồn cho K5 (checkin_type=vnpost_xa), ASM report, migration. Idempotent qua client_uuid.
 */
class BtSalemanCheckin extends Model {
    constructor(db) {
        super('bt_saleman_checkin', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            saleman_id: { datatype: DATATYPES.INTEGER, required, label: 'CVKD', relationship: { model: 'user' } },
            customer_id: { datatype: DATATYPES.INTEGER, required, label: 'Khách hàng', relationship: { model: 'wh.customer' } },
            lat: { datatype: 'NUMERIC(10,7)', required, label: 'Lat' },
            lng: { datatype: 'NUMERIC(10,7)', required, label: 'Lng' },
            accuracy_m: { datatype: 'NUMERIC(8,2)', label: 'Độ chính xác (m)' },
            distance_m: { datatype: DATATYPES.FLOAT, label: 'Khoảng cách tới KH (m)' },
            checkin_type: { datatype: DATATYPES.SHORT_STRING, required, default: "'customer'", label: 'Loại check-in' },
            note: { datatype: DATATYPES.TEXT, label: 'Ghi chú' },
            client_uuid: { datatype: DATATYPES.STRING, unique: true, label: 'Client UUID' },
            checkin_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ check-in' },
            synced_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ đồng bộ' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = BtSalemanCheckin;

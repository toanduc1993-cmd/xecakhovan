const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * bt.saleman.route — Tuyến viếng thăm theo CVKD/ngày (Pilot R-BE-2). Nạp bởi F5 từ DMS.
 * day_of_week 2..8 (T2..CN). Nguồn cho bt.saleman/today_route + routes.
 */
class BtSalemanRoute extends Model {
    constructor(db) {
        super('bt_saleman_route', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            saleman_id: { datatype: DATATYPES.INTEGER, required, label: 'CVKD', relationship: { model: 'user' } },
            customer_id: { datatype: DATATYPES.INTEGER, required, label: 'Khách hàng', relationship: { model: 'wh.customer' } },
            day_of_week: { datatype: DATATYPES.INTEGER, required, label: 'Thứ (2..8)' },
            sequence: { datatype: DATATYPES.INTEGER, label: 'Thứ tự' },
            external_id: { datatype: DATATYPES.SHORT_STRING, label: 'ID nguồn DMS' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = BtSalemanRoute;

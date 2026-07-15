const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * bt.member.region — Thành viên × khu vực (nhiều-nhiều, ADR-0002). Quyết định (các) khu vực
 * mà thành viên được phép xem/mua. Nạp qua ETL/web admin từ ERP/DMS.
 */
class BtMemberRegion extends Model {
    constructor(db) {
        super('bt_member_region', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            customer_id: { datatype: DATATYPES.INTEGER, required, label: 'Thành viên', relationship: { model: 'wh.customer' } },
            region_id: { datatype: DATATYPES.INTEGER, required, label: 'Khu vực', relationship: { model: 'bt.region' } },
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

module.exports = BtMemberRegion;

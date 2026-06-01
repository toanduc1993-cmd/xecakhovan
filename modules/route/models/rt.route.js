const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.route — Tuyến viếng thăm (header). Tách biệt hoàn toàn với tp.route (tuyến giao hàng).
 */
class RtRoute extends Model {
    constructor(db) {
        super('rt_route', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            code: { datatype: DATATYPES.SHORT_STRING, unique: true, required, label: 'Mã tuyến' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên tuyến' },
            area: { datatype: DATATYPES.STRING, label: 'Địa bàn' },
            active: { datatype: DATATYPES.BOOLEAN, required, default: 'true', label: 'Đang dùng' },
            meta: { datatype: DATATYPES.JSONB, label: 'Meta' },
        }, db);
        this._query_search_fields = ['code', 'name', 'area'];
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = RtRoute;

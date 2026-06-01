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
            copy: auth.MANAGE,
        };
    }

    /**
     * T-BE-5.3 — Sao chép tuyến: tạo tuyến mới (code/name mới) + nhân bản toàn bộ điểm bán.
     * Body: { id, code, name }
     */
    async copy(arg) {
        arg = arg || {};
        if (!arg.code) throw new Error('Thiếu mã tuyến mới');
        const src = await this.findById(arg.id);
        const newRoute = await this.write({
            code: arg.code,
            name: arg.name || `${src.name} (copy)`,
            area: src.area,
            active: true,
        });
        const Line = this.db.getModel('rt.route.line');
        const lines = await Line.search([['route', '=', arg.id]]);
        for (const l of lines) {
            await Line.write({
                route: newRoute.id,
                customer: l.customer,
                freq: l.freq,
                weekdays: l.weekdays,
                sequence: l.sequence,
                active: l.active,
            });
        }
        return { id: newRoute.id, lines: lines.length };
    }
}

module.exports = RtRoute;

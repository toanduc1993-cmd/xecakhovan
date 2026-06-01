const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.route.assignment — Gán nhân viên sale (user) + ca cho tuyến. Cho phép nhiều assignment.
 * Tham chiếu `saleman` → model 'user' (bảng account) để nhất quán với rt.visit/rt.attendance/rt.track.
 */
class RtRouteAssignment extends Model {
    constructor(db) {
        super('rt_route_assignment', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            route: { datatype: DATATYPES.INTEGER, required, label: 'Tuyến', relationship: { model: 'rt.route', ondelete: 'CASCADE' } },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            shift: { datatype: DATATYPES.SHORT_STRING, label: 'Ca' },
            from_date: { datatype: DATATYPES.DATE, label: 'Từ ngày' },
            to_date: { datatype: DATATYPES.DATE, label: 'Đến ngày' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = RtRouteAssignment;

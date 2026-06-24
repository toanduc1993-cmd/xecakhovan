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

    _actor() {
        return this.user ? this.user.username : 'system';
    }

    /** T-BE-5.2 — Ghi sys_log khi gán/đổi phân công (audit). */
    async write(args, options) {
        const isNew = !args.id;
        // Đổi phân công (đổi route): cần lấy route CŨ trước khi ghi để rebuild luôn tuyến cũ,
        // nếu không KH của tuyến cũ còn sót trong bt_saleman_route (today_route trả lẫn tuyến).
        let oldRoute = null;
        if (!isNew && args.id != null) {
            try { const prev = await this.first([['id', '=', args.id]], { fields: ['route'] }); oldRoute = prev ? prev.route : null; } catch (e) { oldRoute = null; }
        }
        const rec = await this._write(args, options);
        await this.db.log(
            this._actor(),
            isNew ? 'Gán nhân sự tuyến' : 'Cập nhật phân công tuyến',
            'route.assignment',
            { route: rec.route, saleman: rec.saleman, shift: rec.shift },
            rec.id
        );
        // Bridge (b): rebuild CẢ tuyến mới lẫn tuyến cũ (khi đổi route) để dọn KH tuyến cũ.
        try {
            const Line = this.db.getModel('rt.route.line');
            const newRoute = (args.route != null) ? args.route : rec.route;
            const toSync = [...new Set([newRoute, oldRoute].filter((x) => x != null))];
            for (const rid of toSync) await Line.syncBtRoute(rid);
        } catch (e) { /* best-effort */ }
        return rec;
    }

    /** Ghi sys_log khi gỡ phân công. */
    async remove(domains, options) {
        let rows = [];
        try {
            rows = await this.search(domains);
        } catch (e) {
            rows = [];
        }
        const result = await super.remove(domains, options);
        for (const r of rows) {
            await this.db.log(this._actor(), 'Gỡ phân công tuyến', 'route.assignment', { route: r.route, saleman: r.saleman }, r.id);
        }
        // Bridge (b): gỡ phân công → rebuild bt_saleman_route các tuyến ảnh hưởng
        try {
            const routeIds = [...new Set(rows.map((r) => r.route).filter((x) => x != null))];
            const Line = this.db.getModel('rt.route.line');
            for (const rid of routeIds) await Line.syncBtRoute(rid);
        } catch (e) { /* best-effort */ }
        return result;
    }
}

module.exports = RtRouteAssignment;

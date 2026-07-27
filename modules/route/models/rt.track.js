const core = require('template-core');
const { DATATYPES, Model } = core.models;
const moment = require('moment');
const auth = require('../auth');
const { detectIdle, detectOutOfZone } = require('../lib/alerts');
const required = true;

/**
 * rt.track — Điểm GPS theo thời gian (giám sát + lịch sử). Khối lượng lớn → id bigserial.
 * Index (saleman, at) tạo trong migration. Ingest batch ở E-BE-6.
 */
class RtTrack extends Model {
    constructor(db) {
        super('rt_track', {
            id: { pk: true, datatype: DATATYPES.BIG_SERIAL, label: 'ID' },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            lat: { datatype: DATATYPES.FLOAT, required, label: 'Lat' },
            lng: { datatype: DATATYPES.FLOAT, required, label: 'Lng' },
            at: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Thời điểm' },
            acc: { datatype: DATATYPES.FLOAT, label: 'Độ chính xác (m)' },
            speed: { datatype: DATATYPES.FLOAT, label: 'Tốc độ' },
        }, db);
    }

    permissions() {
        return {
            read: auth.MONITOR.id,
            write: auth.MOBILE,
            push: auth.MOBILE,
            latest: auth.MONITOR,
            analyze: auth.MONITOR,
        };
    }

    /**
     * §10.1 — Nhận batch điểm GPS nền của sale. Trả số điểm đã nhận; đẩy job phân tích (best-effort).
     * Body: { points: [{ lat, lng, at, acc, speed }] }
     */
    async push(arg) {
        arg = arg || {};
        const points = Array.isArray(arg.points) ? arg.points : [];
        let accepted = 0;
        for (const p of points) {
            if (p.lat == null || p.lng == null) continue;
            await this.write({
                saleman: this.user.id,
                lat: p.lat,
                lng: p.lng,
                at: p.at || new Date(),
                acc: p.acc,
                speed: p.speed,
            });
            accepted += 1;
        }
        // Đẩy job phân tích cảnh báo nền (Bull) — bỏ qua nếu chưa cấu hình Redis/queue.
        try {
            if (accepted > 0 && typeof this.db.queue === 'function') {
                this.db.queue('route:track').add({ saleman: this.user.id });
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'enqueue track analyze failed');
        }
        return { accepted };
    }

    /** Vị trí mới nhất của mỗi sale (dashboard giám sát). */
    async latest() {
        return this.search([], { distinct_on: 'saleman', orderBy: ['saleman', 'at', 'DESC'] });
    }

    /**
     * E-BE-6.1 — Phân tích track gần đây của 1 sale → sinh rt.alert (idle, out_of_zone).
     * Trả mảng alert đã tạo. (no_checkin/wrong_route do job theo lịch ngày, xem worker.)
     */
    async analyze(arg) {
        arg = arg || {};
        const salemanId = arg.saleman || this.user.id;
        const windowMin = arg.window_minutes || 30;
        const since = moment().subtract(windowMin, 'minutes').toDate();
        const points = await this.search([['saleman', '=', salemanId], ['at', '>=', since]], { orderBy: 'at ASC' });

        const Setting = this.db.getModel('res.setting');
        const idleMin = await Setting.readInt('route.max_minutes_at_point', 30);

        const alerts = [];
        const idle = detectIdle(points, idleMin, 50);
        if (idle) alerts.push(idle);

        // out_of_zone: so với điểm bán thuộc tuyến của sale
        const last = points[points.length - 1];
        if (last) {
            const allowed = await this._assigned_customer_points(salemanId);
            const ooz = detectOutOfZone({ lat: last.lat, lng: last.lng }, allowed, 2000);
            if (ooz) alerts.push(ooz);
        }

        const Alert = this.db.getModel('rt.alert');
        for (const a of alerts) {
            await Alert.write({ saleman: salemanId, type: a.type, info: a.info, at: new Date(), resolved: false });
        }
        return alerts;
    }

    async _assigned_customer_points(salemanId) {
        const Assign = this.db.getModel('rt.route.assignment');
        const assigns = await Assign.search([['saleman', '=', salemanId]]);
        const routeIds = [...new Set(assigns.map((a) => a.route))];
        if (!routeIds.length) return [];
        const Line = this.db.getModel('rt.route.line');
        const lines = await Line.search([['route', 'IN', routeIds], ['active', '=', true]]);
        const custIds = [...new Set(lines.map((l) => l.customer))];
        if (!custIds.length) return [];
        const Cust = this.db.getModel('wh.customer');
        const custs = await Cust.search([['id', 'IN', custIds]], { includes: ['address'], fields: ['*', 'address.lat', 'address.lng'] });
        // Toạ độ per-KH (rt_customer_ext) phủ lên address — vùng cho phép (out-of-zone).
        try {
            await this.db.getModel('rt.customer.ext').overlay_coords(custs);
        } catch (e) { /* thiếu model → dùng address */ }
        return custs.map((c) => ({ lat: c.address_lat ?? c.lat ?? null, lng: c.address_lng ?? c.lng ?? null }));
    }
}

module.exports = RtTrack;

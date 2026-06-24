const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.offroute — Yêu cầu đi ngoại tuyến + trạng thái duyệt. status: 0 chờ · 1 duyệt · 2 từ chối.
 * order_allowed theo offroute_order_policy. Workflow duyệt ở E-BE-8.
 */
class RtOffroute extends Model {
    constructor(db) {
        super('rt_offroute', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            client_uuid: { datatype: DATATYPES.STRING, unique: true, required, label: 'Client UUID' },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            customer: { datatype: DATATYPES.INTEGER, label: 'Điểm bán', relationship: { model: 'wh.customer' } },
            lat: { datatype: DATATYPES.FLOAT, label: 'Lat' },
            lng: { datatype: DATATYPES.FLOAT, label: 'Lng' },
            reason: { datatype: DATATYPES.STRING_LONG, label: 'Lý do' },
            status: { datatype: DATATYPES.INTEGER, required, default: '0', label: 'Trạng thái duyệt' },
            order_allowed: { datatype: DATATYPES.BOOLEAN, required, default: 'false', label: 'Cho phép đặt đơn' },
            approver: { datatype: DATATYPES.INTEGER, label: 'Người duyệt', relationship: { model: 'user' } },
            approved_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm duyệt' },
            reject_reason: { datatype: DATATYPES.STRING_LONG, label: 'Lý do từ chối' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            request: auth.MOBILE,
            approve: auth.APPROVE,
            reject: auth.APPROVE,
        };
    }

    async _by_uuid(clientUuid) {
        const rows = await this.search([['client_uuid', '=', clientUuid]]);
        return rows[0] || null;
    }

    /** Chính sách đặt đơn ngoại tuyến: 'allow' → cho phép đặt đơn ngay. */
    async _order_allowed() {
        const Setting = this.db.getModel('res.setting');
        const policy = await Setting.readStr('route.offroute_order_policy');
        return policy === 'allow';
    }

    /**
     * §8.1 — App gửi yêu cầu đi ngoại tuyến. Idempotent theo client_uuid.
     * Body: { client_uuid, customer, lat, lng, reason }
     */
    async request(arg) {
        arg = arg || {};
        if (!arg.client_uuid) throw new Error('Thiếu client_uuid');
        const existed = await this._by_uuid(arg.client_uuid);
        if (existed) {
            return { id: existed.id, status: existed.status, order_allowed: existed.order_allowed };
        }
        const orderAllowed = await this._order_allowed();
        const rec = await this.write({
            client_uuid: arg.client_uuid,
            saleman: this.user.id,
            customer: arg.customer,
            lat: arg.lat,
            lng: arg.lng,
            reason: arg.reason,
            status: 0,
            order_allowed: orderAllowed,
        });
        return { id: rec.id, status: 0, order_allowed: orderAllowed };
    }

    /** Duyệt yêu cầu ngoại tuyến (quyền APPROVE). */
    async approve(arg) {
        arg = arg || {};
        const rec = await this.write({ id: arg.id, status: 1, approver: this.user.id, approved_at: new Date() });
        return { id: rec.id, status: 1 };
    }

    /** Từ chối yêu cầu ngoại tuyến. */
    async reject(arg) {
        arg = arg || {};
        const rec = await this.write({ id: arg.id, status: 2, approver: this.user.id, approved_at: new Date(), reject_reason: arg.reason || null });
        return { id: rec.id, status: 2 };
    }
}

module.exports = RtOffroute;

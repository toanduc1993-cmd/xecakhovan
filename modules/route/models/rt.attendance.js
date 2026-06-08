const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const moment = require('moment');
const { computeWorkedMinutes } = require('../lib/time');
const required = true;

/**
 * rt.attendance — Chấm công ca (shift) + báo nghỉ (leave). status dùng cho duyệt nghỉ.
 * Idempotent theo client_uuid (unique). API check_in/check_out/leave bổ sung ở E-BE-4.
 */
class RtAttendance extends Model {
    constructor(db) {
        super('rt_attendance', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            client_uuid: { datatype: DATATYPES.STRING, unique: true, required, label: 'Client UUID' },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            type: { datatype: DATATYPES.SHORT_STRING, required, default: "'shift'", label: 'Loại' },
            check_in_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ vào' },
            check_in_lat: { datatype: DATATYPES.FLOAT, label: 'Lat vào' },
            check_in_lng: { datatype: DATATYPES.FLOAT, label: 'Lng vào' },
            check_in_photo: { datatype: DATATYPES.STRING, label: 'Selfie vào' },
            check_out_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ ra' },
            check_out_lat: { datatype: DATATYPES.FLOAT, label: 'Lat ra' },
            check_out_lng: { datatype: DATATYPES.FLOAT, label: 'Lng ra' },
            check_out_photo: { datatype: DATATYPES.STRING, label: 'Selfie ra' },
            worked_minutes: { datatype: DATATYPES.INTEGER, label: 'Phút làm việc' },
            leave_type: { datatype: DATATYPES.SHORT_STRING, label: 'Loại nghỉ' },
            leave_from: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Nghỉ từ' },
            leave_to: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Nghỉ đến' },
            reason: { datatype: DATATYPES.STRING_LONG, label: 'Lý do' },
            status: { datatype: DATATYPES.INTEGER, required, default: '0', label: 'Trạng thái duyệt' },
        }, db);
    }

    get TYPE() {
        return { SHIFT: 'shift', LEAVE: 'leave' };
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            check_in: auth.MOBILE,
            check_out: auth.MOBILE,
            leave: auth.MOBILE,
            detail: auth.VIEW,
        };
    }

    /**
     * R-BE-7.3 — Chi tiết chấm công (cho màn Web Admin). Trả từng lượt + tên CVKD + ảnh selfie.
     * arg { from, to, saleman? }. Mặc định tháng hiện tại.
     * Ca (type=shift) lọc theo check_in_at; Nghỉ (type=leave) có check_in_at NULL nên lọc theo
     * khoảng nghỉ (leave_from/leave_to) giao với kỳ — tránh sót đơn xin nghỉ.
     */
    async detail(arg) {
        arg = arg || {};
        const start = arg.from ? moment(arg.from).startOf('day').toDate() : moment().startOf('month').toDate();
        const end = arg.to ? moment(arg.to).endOf('day').toDate() : moment().endOf('day').toDate();
        const salemanDom = arg.saleman ? [['saleman', '=', arg.saleman]] : [];
        const opts = { includes: ['saleman'], fields: ['*', 'saleman.name'], limit: 1000 };

        const shifts = await this.search(
            [['type', '=', 'shift'], ['check_in_at', '>=', start], ['check_in_at', '<=', end], ...salemanDom],
            opts
        );
        // Nghỉ: leave_from <= cuối kỳ AND leave_to >= đầu kỳ (giao kỳ). App luôn gửi from/to khi xin nghỉ.
        const leaves = await this.search(
            [['type', '=', 'leave'], ['leave_from', '<=', end], ['leave_to', '>=', start], ...salemanDom],
            opts
        );

        return [...shifts, ...leaves].sort((a, b) => {
            const ta = moment(a.check_in_at || a.leave_from || a.created_at).valueOf();
            const tb = moment(b.check_in_at || b.leave_from || b.created_at).valueOf();
            return tb - ta;
        });
    }

    /** Tìm bản ghi theo client_uuid (idempotency). */
    async _by_uuid(clientUuid) {
        const rows = await this.search([['client_uuid', '=', clientUuid]]);
        return rows[0] || null;
    }

    /**
     * §3.1 — Mở ca. Idempotent theo client_uuid: gửi lại cùng uuid → trả bản ghi cũ.
     * Body: { client_uuid, lat, lng, photo_id, at, device }
     */
    async check_in(arg) {
        arg = arg || {};
        if (!arg.client_uuid) throw new Error('Thiếu client_uuid');
        const existed = await this._by_uuid(arg.client_uuid);
        if (existed) {
            return { id: existed.id, shift_open: !existed.check_out_at };
        }
        const rec = await this.write({
            client_uuid: arg.client_uuid,
            saleman: this.user.id,
            type: this.TYPE.SHIFT,
            check_in_at: arg.at || new Date(),
            check_in_lat: arg.lat,
            check_in_lng: arg.lng,
            check_in_photo: arg.photo_id,
            status: 1,
        });
        return { id: rec.id, shift_open: true };
    }

    /**
     * §3.2 — Đóng ca đang mở của sale. Idempotent ở cấp bản ghi (gọi lại → trả ca đã đóng).
     * Body: { client_uuid, lat, lng, photo_id, at }
     */
    async check_out(arg) {
        arg = arg || {};
        const open = await this.first(
            [['saleman', '=', this.user.id], ['type', '=', this.TYPE.SHIFT]],
            { orderBy: 'check_in_at DESC' }
        );
        if (!open) throw new Error('Chưa có ca check-in để đóng');
        if (open.check_out_at) {
            return { id: open.id, shift_open: false, worked_minutes: open.worked_minutes || 0 };
        }
        const at = arg.at || new Date();
        const worked = computeWorkedMinutes(open.check_in_at, at);
        const rec = await this.write({
            id: open.id,
            check_out_at: at,
            check_out_lat: arg.lat,
            check_out_lng: arg.lng,
            check_out_photo: arg.photo_id,
            worked_minutes: worked,
        });
        return { id: rec.id, shift_open: false, worked_minutes: worked };
    }

    /**
     * §3.3 — Báo nghỉ (chờ duyệt). Idempotent theo client_uuid.
     * Body: { client_uuid, type, from, to, reason }
     */
    async leave(arg) {
        arg = arg || {};
        if (!arg.client_uuid) throw new Error('Thiếu client_uuid');
        const existed = await this._by_uuid(arg.client_uuid);
        if (existed) {
            return { id: existed.id, status: existed.status };
        }
        const rec = await this.write({
            client_uuid: arg.client_uuid,
            saleman: this.user.id,
            type: this.TYPE.LEAVE,
            leave_type: arg.type,
            leave_from: arg.from,
            leave_to: arg.to,
            reason: arg.reason,
            status: 0,
        });
        return { id: rec.id, status: 0 };
    }
}

module.exports = RtAttendance;

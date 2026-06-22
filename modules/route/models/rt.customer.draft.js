const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.customer.draft — Điểm bán mới do sale phát triển (chờ duyệt). Khi duyệt → tạo wh.customer thật.
 * license_data để trống GĐ đầu; AI (E-AI-1) bóc tách ĐKKD điền sau. Duyệt ở E-BE-8.
 */
class RtCustomerDraft extends Model {
    constructor(db) {
        super('rt_customer_draft', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            client_uuid: { datatype: DATATYPES.STRING, unique: true, required, label: 'Client UUID' },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên điểm bán' },
            contact_number: { datatype: DATATYPES.SHORT_STRING, label: 'Số ĐT' },
            address_text: { datatype: DATATYPES.STRING_LONG, label: 'Địa chỉ' },
            lat: { datatype: DATATYPES.FLOAT, label: 'Lat' },
            lng: { datatype: DATATYPES.FLOAT, label: 'Lng' },
            signboard_photo: { datatype: DATATYPES.STRING, label: 'Ảnh biển hiệu' },
            license_photo: { datatype: DATATYPES.STRING, label: 'Ảnh ĐKKD' },
            license_data: { datatype: DATATYPES.JSONB, label: 'Dữ liệu ĐKKD' },
            status: { datatype: DATATYPES.INTEGER, required, default: '0', label: 'Trạng thái duyệt' },
            approver: { datatype: DATATYPES.INTEGER, label: 'Người duyệt', relationship: { model: 'user' } },
            created_customer: { datatype: DATATYPES.INTEGER, label: 'KH đã tạo', relationship: { model: 'wh.customer', ondelete: 'SET NULL' } },
            reject_reason: { datatype: DATATYPES.STRING_LONG, label: 'Lý do từ chối' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            approve: auth.APPROVE,
            reject: auth.APPROVE,
        };
    }

    /**
     * §T-BE-8.3 — Duyệt KH mới: tạo wh.customer thật, link created_customer, status=1.
     * Nếu license_data.edit_for có giá trị → đây là yêu cầu SỬA: áp thay đổi vào KH đó.
     * Lat/lng lưu vào wh.customer.meta (res_address yêu cầu tỉnh/huyện/xã — admin bổ sung sau).
     */
    async approve(arg) {
        arg = arg || {};
        const draft = await this.findById(arg.id);
        const Customer = this.db.getModel('wh.customer');
        const editFor = draft.license_data && draft.license_data.edit_for;

        if (editFor) {
            const changes = (draft.license_data && draft.license_data.changes) || {};
            // Tái dùng save_full: tự tách trường chung → wh.customer, trường đi tuyến → rt_customer_ext,
            // chặn trùng SĐT. sys_log tự ghi old→new → hiện ở tab Lịch sử (kèm người gửi từ draft).
            const Ext = this.db.getModel('rt.customer.ext', { user: this.user });
            await Ext.save_full(Object.assign({ customer: editFor }, changes));
            const rec = await this.write({ id: draft.id, status: 1, approver: this.user.id, created_customer: editFor });
            return { id: rec.id, status: 1, customer: editFor };
        }

        const code = `KH-RT-${draft.id}`;
        const cust = await Customer.write({
            code,
            name: draft.name,
            contact_number: draft.contact_number,
            address_raw: draft.address_text,
            meta: { lat: draft.lat, lng: draft.lng, from_draft: draft.id },
        });
        const rec = await this.write({ id: draft.id, status: 1, approver: this.user.id, created_customer: cust.id });
        return { id: rec.id, status: 1, customer: cust.id };
    }

    /** Từ chối KH mới / yêu cầu sửa. */
    async reject(arg) {
        arg = arg || {};
        const rec = await this.write({ id: arg.id, status: 2, approver: this.user.id, reject_reason: arg.reason || null });
        return { id: rec.id, status: 2 };
    }
}

module.exports = RtCustomerDraft;

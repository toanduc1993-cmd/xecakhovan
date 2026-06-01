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
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = RtCustomerDraft;

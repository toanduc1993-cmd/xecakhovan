const core = require('template-core');
const { DATATYPES, Model } = core.models;
const rtauth = require('../../route/auth');
const required = true;

/**
 * bt.saleman.address — Sổ địa chỉ giao hàng của KHÁCH HÀNG, nhìn từ App CVKD.
 *
 * DÙNG CHUNG bảng `bt_member_address` với bt.member.address — KHÔNG phải bảng mới. Bảng đó khoá
 * theo `customer_id → wh.customer`, đúng thực thể khách hàng mà sale thao tác, nên sale và thành
 * viên nhìn thấy CÙNG MỘT sổ địa chỉ của cùng khách hàng. Model này chỉ là CỔNG TRUY CẬP khác
 * (quyền rt_mobile thay vì bt_member), logic dựng row/tạo địa chỉ tái dùng `_rows_for`/`_create_for`
 * của bt.member.address.
 *
 * KHÁC BIỆT CỐT LÕI so với kênh member: client BẮT BUỘC truyền `customer` (sale đặt đơn hộ nhiều
 * KH, không suy ra được từ tài khoản). Vì vậy mọi method PHẢI đi qua `_assert_customer_in_scope`
 * trước khi chạm dữ liệu — nếu không sẽ rò sổ địa chỉ của KH ngoài phạm vi sale.
 *
 * Phạm vi lấy theo `bt.saleman.customers()` — chính là nguồn danh sách KH mà App dùng để chọn khi
 * tạo đơn. Cố ý KHÔNG dùng `isCustomerInSalemanScope` (tuyến ∪ gán trực tiếp ∪ sale tự tạo) vì nó
 * HẸP HƠN: sẽ có KH sale chọn được để tạo đơn nhưng lại không mở được sổ địa chỉ → hỏng luồng.
 *
 * Quyền: chỉ `list` + `create`. KHÔNG có sửa/xoá — sale không được phép chỉnh sổ địa chỉ mà khách
 * hàng (hoặc kênh member) đã khai.
 */
class BtSalemanAddress extends Model {
    constructor(db) {
        super('bt_member_address', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            customer_id: { datatype: DATATYPES.INTEGER, required, label: 'Khách hàng', relationship: { model: 'wh.customer', ondelete: 'CASCADE' } },
            address_id: { datatype: DATATYPES.INTEGER, required, label: 'Địa chỉ', relationship: { model: 'res.address', ondelete: 'CASCADE' } },
            label: { datatype: DATATYPES.SHORT_STRING, label: 'Nhãn (Nhà/Kho...)' },
            contact_name: { datatype: DATATYPES.STRING, label: 'Người nhận' },
            contact_number: { datatype: DATATYPES.SHORT_STRING, label: 'SĐT người nhận' },
            is_default: { datatype: DATATYPES.BOOLEAN, label: 'Mặc định' },
        }, db);
    }

    permissions() {
        return {
            list: rtauth.MOBILE,
            create: rtauth.MOBILE,
        };
    }

    /**
     * Chặn sale đọc/ghi sổ địa chỉ của KH ngoài phạm vi. Trả customerId đã chuẩn hoá.
     *
     * Truyền `this.context` khi getModel để instance thừa hưởng user hiện tại — `Model.user` là
     * getter, KHÔNG gán trực tiếp được.
     */
    async _assert_customer_in_scope(customerId) {
        const id = Number(customerId || 0);
        if (!id) throw new Error('Thiếu khách hàng (customer)');
        const Saleman = this.db.getModel('bt.saleman', this.context);
        const rows = await Saleman.customers([['wh_customer.id', '=', id]], { limit: 1 });
        if (!rows.length) throw new Error('Khách hàng không thuộc phạm vi của bạn');
        return id;
    }

    /** Sổ địa chỉ giao của 1 KH. body { customer } → [{ id, address_id, ..., display_text }]. */
    async list(arg) {
        const customerId = await this._assert_customer_in_scope(arg && arg.customer);
        const Member = this.db.getModel('bt.member.address', this.context);
        return Member._rows_for(customerId);
    }

    /**
     * Thêm địa chỉ giao cho 1 KH.
     * body { customer, ward_id, line1, label?, contact_name?, contact_number?, is_default? }.
     */
    async create(arg) {
        arg = arg || {};
        const customerId = await this._assert_customer_in_scope(arg.customer);
        const Member = this.db.getModel('bt.member.address', this.context);
        return Member._create_for(customerId, arg);
    }
}

module.exports = BtSalemanAddress;

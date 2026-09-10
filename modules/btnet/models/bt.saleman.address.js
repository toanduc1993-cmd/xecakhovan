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

    /**
     * Sổ địa chỉ giao của 1 KH, GHIM địa chỉ gắn với KH (`wh_customer.address`)
     * lên đầu → [{ id, address_id, ..., is_customer_address, display_text }].
     *
     * Địa chỉ gốc KHÔNG nằm trong `bt_member_address` (sổ chỉ chứa điểm giao do
     * KH/sale khai thêm), nhưng khi sale lên đơn hộ thì đây là nơi giao mặc
     * định — không ghim vào đây thì sổ rỗng là màn chọn trống, không lên đơn
     * được. Đánh dấu `is_customer_address` để App phân biệt và không cho sửa.
     *
     * CHỈ áp dụng cho kênh saleman — App Member giữ nguyên (`bt.member.address`
     * chỉ trả sổ của chính thành viên).
     */
    async list(arg) {
        const customerId = await this._assert_customer_in_scope(arg && arg.customer);
        const Member = this.db.getModel('bt.member.address', this.context);
        const rows = await Member._rows_for(customerId);
        // Địa chỉ gốc là phần THÊM: tra lỗi thì vẫn trả sổ, không làm hỏng cả màn.
        let own = null;
        try {
            own = await this._customer_own_address(customerId, rows);
        } catch (e) {
            this.log.warn({ err: e.message, customer: customerId },
                'Không đọc được địa chỉ gắn với KH — chỉ trả sổ địa chỉ');
        }
        return own ? [own, ...rows] : rows;
    }

    /**
     * Địa chỉ gắn với KH, dựng theo đúng shape của một dòng sổ địa chỉ.
     * → null nếu KH chưa có địa chỉ, hoặc địa chỉ đó ĐÃ nằm trong sổ (tránh
     * hiện hai dòng trùng nhau — bản trong sổ giàu thông tin hơn: nhãn, người
     * nhận riêng).
     */
    async _customer_own_address(customerId, rows) {
        const Customer = this.db.getModel('wh.customer', this.context);
        const customer = await Customer.findById(customerId);
        const addressId = Number((customer && customer.address) || 0);
        // res_address id 1 = bản ghi "Không có" (sentinel của core) → coi như chưa có.
        if (!addressId || addressId <= 1) return null;
        if ((rows || []).some((r) => Number(r.address_id) === addressId)) return null;

        const Address = this.db.getModel('res.address', this.context);
        const a = await Address.findById(addressId);
        if (!a) return null;
        return {
            id: 0, // không có bản ghi liên kết trong bt_member_address
            address_id: addressId,
            label: '',
            // Để trống → lúc tạo đơn BE fallback về tên/SĐT của chính khách hàng.
            contact_name: '',
            contact_number: '',
            is_default: false, // cờ mặc định là của SỔ; App tự quyết thứ tự ưu tiên
            is_customer_address: true,
            line1: a.line1 || '',
            ward: a.ward || '',
            ward_id: a.ward_id || null,
            province: a.province || '',
            province_id: a.province_id || null,
            display_text: a.display_text || Address.format_display_text(a),
        };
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

const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');
const required = true;

/**
 * bt.member.address — Sổ địa chỉ giao hàng của CHÍNH thành viên (BRD §4.6 ACC).
 *
 * Địa chỉ chuẩn là res_address (canonical, core) — model này CHỈ là bảng liên kết
 * (customer_id ↔ address_id) cho phép 1 thành viên có NHIỀU địa chỉ giao. wh.customer chỉ có
 * 1 cột address nên không đủ; junction này giữ danh sách per-member.
 *
 * ISOLATION: mọi truy vấn lọc theo customer_id phân giải từ member_context (loadAccount) —
 * client TUYỆT ĐỐI không truyền customer. Sửa/xóa CHỈ trên bản ghi của chính mình (kiểm
 * customer_id của link trước khi thao tác).
 *
 * Địa chỉ hành chính: chọn Tỉnh (parent IS NULL) → Xã (parent = province_id) trong
 * res_address_entity; res.address.find_or_create tự suy tỉnh/huyện từ ward_id (VN bỏ huyện từ 1.7.2025).
 */
class BtMemberAddress extends Model {
    constructor(db) {
        super('bt_member_address', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            customer_id: { datatype: DATATYPES.INTEGER, required, label: 'Thành viên', relationship: { model: 'wh.customer', ondelete: 'CASCADE' } },
            address_id: { datatype: DATATYPES.INTEGER, required, label: 'Địa chỉ', relationship: { model: 'res.address', ondelete: 'CASCADE' } },
            label: { datatype: DATATYPES.SHORT_STRING, label: 'Nhãn (Nhà/Kho...)' },
            // Người nhận theo TỪNG địa chỉ (mỗi điểm giao có thể khác người/số máy).
            // NULL ⇒ lúc tạo đơn fallback về tên/SĐT của khách hàng.
            contact_name: { datatype: DATATYPES.STRING, label: 'Người nhận' },
            contact_number: { datatype: DATATYPES.SHORT_STRING, label: 'SĐT người nhận' },
            is_default: { datatype: DATATYPES.BOOLEAN, label: 'Mặc định' },
        }, db);
    }

    permissions() {
        return {
            provinces: auth.MEMBER.id,
            wards: auth.MEMBER.id,
            list: auth.MEMBER.id,
            create: auth.MEMBER.id,
            update: auth.MEMBER.id,
            remove_address: auth.MEMBER.id,
        };
    }

    async _customer_id() {
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        return acc.customer_id;
    }

    /** Danh sách Tỉnh/Thành (cấp cao nhất). body {} → [{ id, name }]. */
    async provinces() {
        await this._customer_id(); // chỉ thành viên hợp lệ
        const rs = await this.pool.query('SELECT id, name FROM res_address_entity WHERE parent IS NULL ORDER BY name ASC');
        return rs.rows;
    }

    /** Danh sách Phường/Xã của 1 tỉnh. body { province_id } → [{ id, name }]. */
    async wards(arg) {
        await this._customer_id();
        const provinceId = Number((arg && (arg.province_id || arg.parent)) || 0);
        if (!provinceId) throw new Error('Thiếu tỉnh/thành (province_id)');
        const rs = await this.pool.query('SELECT id, name FROM res_address_entity WHERE parent = $1 ORDER BY name ASC', [provinceId]);
        return rs.rows;
    }

    /** Sổ địa chỉ giao của member. body {} → [{ id, address_id, label, is_default, line1, ward, ward_id, province, province_id, display_text }]. */
    async list() {
        return this._rows_for(await this._customer_id());
    }

    /**
     * Dựng danh sách địa chỉ của MỘT khách hàng bất kỳ. Nội bộ (tiền tố `_` ⇒ không gọi được qua
     * HTTP): kênh khác dùng chung bảng này (bt.saleman.address — sale đặt đơn hộ KH) gọi vào đây
     * để KHÔNG nhân bản logic dựng row.
     *
     * ⚠️ Hàm này KHÔNG kiểm quyền — caller phải tự xác thực customerId trước khi gọi.
     */
    async _rows_for(customerId) {
        const links = await this.search([['customer_id', '=', customerId]], { orderBy: 'is_default DESC, id DESC' });
        if (!links.length) return [];
        const Address = this.db.getModel('res.address', this.context);
        const addrs = await Address.search([['id', 'IN', links.map((l) => l.address_id)]], {});
        const byId = {};
        for (const a of addrs) byId[a.id] = a;
        return links.map((l) => {
            const a = byId[l.address_id] || {};
            return {
                id: l.id,
                address_id: l.address_id,
                label: l.label || '',
                contact_name: l.contact_name || '',
                contact_number: l.contact_number || '',
                is_default: !!l.is_default,
                line1: a.line1 || '',
                ward: a.ward || '',
                ward_id: a.ward_id || null,
                province: a.province || '',
                province_id: a.province_id || null,
                display_text: a.display_text || (a.id ? Address.format_display_text(a) : ''),
            };
        });
    }

    /** Bỏ cờ mặc định ở các địa chỉ khác của cùng member (khi đặt 1 địa chỉ làm mặc định). */
    async _clear_default(customerId, exceptId) {
        await this.pool.query('UPDATE bt_member_address SET is_default = false WHERE customer_id = $1 AND id <> $2', [customerId, exceptId || 0]);
    }

    /** Tạo địa chỉ mới cho member. body { ward_id, line1, label?, is_default? } → {...} (giống list item). */
    async create(arg) {
        return this._create_for(await this._customer_id(), arg);
    }

    /**
     * Thêm địa chỉ cho MỘT khách hàng bất kỳ. Nội bộ, dùng chung với bt.saleman.address.
     *
     * ⚠️ KHÔNG kiểm quyền — caller phải tự xác thực customerId trước khi gọi.
     */
    async _create_for(customerId, arg) {
        arg = arg || {};
        const ward_id = Number(arg.ward_id || 0);
        const line1 = (arg.line1 || arg.address_raw || '').trim();
        if (!ward_id) throw new Error('Thiếu phường/xã (ward_id)');
        if (!line1) throw new Error('Thiếu địa chỉ chi tiết (số nhà, đường...)');
        const Address = this.db.getModel('res.address', this.context);
        const addr = await Address.find_or_create({ ward_id, line1 });
        const link = await this.write({
            customer_id: customerId,
            address_id: addr.id,
            label: arg.label || null,
            contact_name: arg.contact_name || null,
            contact_number: arg.contact_number || null,
            is_default: !!arg.is_default,
        });
        if (arg.is_default) await this._clear_default(customerId, link.id);
        return this._one(customerId, link.id);
    }

    /** Sửa địa chỉ của CHÍNH member. body { id, ward_id?, line1?, label?, is_default? }. */
    async update(arg) {
        arg = arg || {};
        const customerId = await this._customer_id();
        const id = Number(arg.id || 0);
        if (!id) throw new Error('Thiếu id địa chỉ');
        const link = await this.first([['id', '=', id]]);
        if (!link || Number(link.customer_id) !== Number(customerId)) {
            throw new Error('Không tìm thấy địa chỉ hoặc không thuộc quyền của bạn'); // ownership
        }
        const patch = { id };
        // Đổi địa chỉ hành chính/chi tiết → find_or_create bản ghi res_address mới (KHÔNG sửa tại chỗ:
        // res_address có thể dùng chung nhiều member — sửa tại chỗ sẽ đổi địa chỉ của người khác).
        if (arg.ward_id || arg.line1 != null || arg.address_raw != null) {
            const Address = this.db.getModel('res.address', this.context);
            const cur = await Address.findById(link.address_id);
            const ward_id = Number(arg.ward_id || (cur && cur.ward_id) || 0);
            const line1 = (arg.line1 != null ? arg.line1 : (arg.address_raw != null ? arg.address_raw : (cur && cur.line1) || '')).trim();
            if (!ward_id) throw new Error('Thiếu phường/xã (ward_id)');
            if (!line1) throw new Error('Thiếu địa chỉ chi tiết');
            const addr = await Address.find_or_create({ ward_id, line1 });
            patch.address_id = addr.id;
        }
        if (arg.label !== undefined) patch.label = arg.label || null;
        if (arg.contact_name !== undefined) patch.contact_name = arg.contact_name || null;
        if (arg.contact_number !== undefined) patch.contact_number = arg.contact_number || null;
        if (arg.is_default !== undefined) patch.is_default = !!arg.is_default;
        await this.write(patch);
        if (arg.is_default) await this._clear_default(customerId, id);
        return this._one(customerId, id);
    }

    /** Xóa địa chỉ của CHÍNH member. body { id }. → true. */
    async remove_address(arg) {
        const customerId = await this._customer_id();
        const id = Number((arg && (arg.id || arg)) || 0);
        if (!id) throw new Error('Thiếu id địa chỉ');
        const link = await this.first([['id', '=', id]]);
        if (!link || Number(link.customer_id) !== Number(customerId)) {
            throw new Error('Không tìm thấy địa chỉ hoặc không thuộc quyền của bạn'); // ownership
        }
        const wasDefault = !!link.is_default;
        // Xóa BẢN GHI LIÊN KẾT (không xóa res_address — có thể dùng chung). Đã kiểm ownership ở trên.
        await this.remove([['id', '=', id]]);
        // Nếu vừa xóa địa chỉ mặc định mà còn địa chỉ khác → nâng địa chỉ mới nhất làm mặc định.
        if (wasDefault) {
            const rest = await this.search([['customer_id', '=', customerId]], { orderBy: 'id DESC', limit: 1 });
            if (rest.length) await this.write({ id: rest[0].id, is_default: true });
        }
        return true;
    }

    /** Xác thực 1 address_id có thuộc sổ địa chỉ của member không (dùng bởi bt.member.order). */
    async owns_address(customerId, addressId) {
        if (!addressId) return false;
        const link = await this.first([['customer_id', '=', customerId], ['address_id', '=', addressId]]);
        return !!link;
    }

    /**
     * Thông tin GIAO HÀNG của 1 địa chỉ trong sổ member: người nhận + SĐT.
     * Dùng lúc tạo đơn để lấy đúng người nhận của địa chỉ đã chọn (thay vì 1 liên hệ chung).
     * → { contact_name, contact_number } | null nếu địa chỉ không thuộc member.
     */
    async delivery_contact(customerId, addressId) {
        if (!addressId) return null;
        const link = await this.first([['customer_id', '=', customerId], ['address_id', '=', addressId]]);
        if (!link) return null;
        return {
            contact_name: link.contact_name || '',
            contact_number: link.contact_number || '',
        };
    }

    async _one(customerId, id) {
        // Dựng theo ĐÚNG customerId được truyền vào — không gọi list() (list() tự phân giải member
        // từ context, sẽ trả sai sổ khi kênh saleman tạo địa chỉ hộ khách hàng).
        const rows = await this._rows_for(customerId);
        return rows.find((r) => r.id === id) || null;
    }
}

module.exports = BtMemberAddress;

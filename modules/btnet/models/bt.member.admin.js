const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');

/**
 * bt.member.admin — Model quản trị THÀNH VIÊN (option A) cho web admin btnet.
 * Orchestrate provisioning qua 3 bảng: account (user) + bt_member_account + bt_member_region.
 * Gán role `bt_member` (KHÔNG dùng admin) — thay cho hack admin=true của seed test.
 * Chỉ user có quyền bt_manage được thao tác.
 */

// Cột hiển thị (search-box/domain) → cột SQL thật, dùng cho search + count.
const COL_MAP = {
    phone: 'a.username',
    name: 'a.name',
    customer_code: 'c.code',
    customer_name: 'c.name',
    active: 'a.active',
};

/** model-select có thể emit cả object lẫn id → luôn lấy id. */
function idOf(v) {
    if (v && typeof v === 'object') return v.id != null ? v.id : null;
    return v === '' || v === undefined ? null : v;
}

class BtMemberAdmin extends Model {
    constructor(db) {
        super('bt_member_account', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            user_id: { datatype: DATATYPES.INTEGER, label: 'Tài khoản', relationship: { model: 'user' } },
            customer_id: { datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: { model: 'wh.customer' } },
            group_id: { datatype: DATATYPES.INTEGER, label: 'Nhóm', relationship: { model: 'sale.customer.group' } },
            current_region_id: { datatype: DATATYPES.INTEGER, label: 'Khu vực', relationship: { model: 'bt.region' } },
            must_change_password: { datatype: DATATYPES.BOOLEAN, label: 'Buộc đổi MK' },
        }, db);
    }

    // FACADE quản trị (orchestrate account/user + bt_member_account + bt_member_region) —
    // KHÔNG sở hữu DDL. bt.member.account là chủ schema duy nhất của bt_member_account.
    // Vô hiệu hoá schema-sync để tránh nhiều model tranh nhau ALTER cùng 1 bảng.
    async _drop() {}
    async _create_table() {}
    async sync() {}
    async init() {}

    permissions() {
        return {
            read: auth.MANAGE.id,
            search: auth.MANAGE.id,
            write: auth.MANAGE.id,
            reset_password: auth.MANAGE.id,
            set_active: auth.MANAGE.id,
            get_fields: auth.MANAGE.id,
            count: auth.MANAGE.id,
            remove: auth.MANAGE.id,
        };
    }

    /** WHERE + params từ domains (search-box) + options.q (free text). */
    _build_where(domains, options) {
        const conds = [];
        const params = [];
        for (const d of (Array.isArray(domains) ? domains : [])) {
            if (!Array.isArray(d) || d.length < 3) continue;
            const [field, op, val] = d;
            const col = COL_MAP[field];
            if (!col) continue;
            const o = String(op).toLowerCase();
            if (o === 'ilike' || o === 'like') {
                params.push('%' + val + '%');
                conds.push(`${col} ILIKE $${params.length}`);
            } else if (o === '=') {
                params.push(val);
                conds.push(`${col} = $${params.length}`);
            }
        }
        const q = (options && options.q ? String(options.q) : '').trim();
        if (q) {
            params.push('%' + q + '%');
            conds.push(`(a.username ILIKE $${params.length} OR c.code ILIKE $${params.length} OR c.name ILIKE $${params.length})`);
        }
        return { where: conds.length ? 'WHERE ' + conds.join(' AND ') : '', params };
    }

    /** Danh sách member (join account + KH + nhóm + khu vực) cho datasource grid. */
    async search(domains, options = {}) {
        const limit = Math.min(Number(options.limit) || 200, 500);
        const offset = Number(options.offset) || 0;
        const { where, params } = this._build_where(domains, options);
        params.push(limit, offset);
        const sql = `
            SELECT ma.id, ma.user_id, a.username AS phone, a.name, a.active,
                   ma.customer_id, c.code AS customer_code, c.name AS customer_name,
                   ma.group_id, g.name AS group_name,
                   ma.current_region_id, r.name AS region_name,
                   -- Đọc từ NGUỒN (account), giữ nguyên tên cột trả về cho grid quản trị.
                   a.force_change_password AS must_change_password
            FROM bt_member_account ma
            JOIN account a ON a.id = ma.user_id
            LEFT JOIN wh_customer c ON c.id = ma.customer_id
            LEFT JOIN sale_customer_group g ON g.id = ma.group_id
            LEFT JOIN bt_region r ON r.id = ma.current_region_id
            ${where}
            ORDER BY ma.id DESC
            LIMIT $${params.length - 1} OFFSET $${params.length}`;
        const res = await this.pool.query(sql, params);
        return res.rows;
    }

    /** Đếm tổng (cho phân trang) — cùng WHERE với search. */
    async count(domains, options = {}) {
        const { where, params } = this._build_where(domains, options);
        const sql = `
            SELECT COUNT(*)::int AS n
            FROM bt_member_account ma
            JOIN account a ON a.id = ma.user_id
            LEFT JOIN wh_customer c ON c.id = ma.customer_id
            ${where}`;
        const res = await this.pool.query(sql, params);
        return res.rows[0] ? res.rows[0].n : 0;
    }

    /** Tạo/sửa member. Không id → tạo mới (account + link + region + role); có id → cập nhật. */
    async write(args) {
        const Account = this.db.getModel('user', this.context);
        const MA = this.db.getModel('bt.member.account', this.context);
        const customerId = idOf(args.customer_id);
        const groupId = idOf(args.group_id);
        const regionId = idOf(args.region_id);

        if (args.id) {
            const ma = await MA.findById(args.id);
            if (!ma) throw new Error('Không tìm thấy thành viên');
            const accPatch = { id: ma.user_id };
            if (args.name != null) accPatch.name = args.name;
            if (args.phone) accPatch.username = String(args.phone).trim();
            if (args.password) accPatch.password = args.password; // Account.write tự hash + check policy
            if (args.active != null) accPatch.active = args.active;
            await Account.write(accPatch);
            await MA.write({
                id: ma.id,
                customer_id: customerId != null ? customerId : ma.customer_id,
                group_id: groupId != null ? groupId : ma.group_id,
                current_region_id: regionId != null ? regionId : ma.current_region_id,
            });
            const rid = regionId != null ? regionId : ma.current_region_id;
            const cid = customerId != null ? customerId : ma.customer_id;
            if (rid && cid) await this._ensure_region(cid, rid);
            return { id: ma.id };
        }

        // Tạo mới
        const phone = String(args.phone || '').trim();
        if (!phone) throw new Error('Thiếu số điện thoại');
        if (!args.password) throw new Error('Thiếu mật khẩu ban đầu');
        if (!customerId) throw new Error('Thiếu khách hàng');
        const dup = await Account.first([['username', '=', phone]]);
        if (dup) throw new Error(`Số điện thoại ${phone} đã có tài khoản`);

        const roleId = await this._member_role_id();
        const w = await Account.write({
            username: phone,
            password: args.password,
            name: args.name || ('Thành viên ' + phone),
            active: true,
            roles: [roleId], // gán quyền bt_member (KHÔNG admin)
            // Phân loại NGAY LÚC TẠO (nguồn sự thật) → member không đăng nhập được web quản trị
            // và không lọt vào danh sách Users. Không sửa được về sau (user.write bất biến).
            account_type: 'member',
            force_change_password: true, // buộc đổi MK lần đầu (ACC-03) — nguồn: account
        });
        const userId = w.id;
        const maw = await MA.write({
            user_id: userId,
            customer_id: customerId,
            group_id: groupId || null,
            current_region_id: regionId || null,
            // DEPRECATED (contract sau ≥2 sprint): nguồn sự thật là account.force_change_password.
            // Còn ghi để bản build cũ đang chạy không hiểu nhầm là "đã đổi MK".
            must_change_password: true,
        });
        if (regionId) await this._ensure_region(customerId, regionId);
        return { id: maw.id };
    }

    /** Xóa member: xóa ACCOUNT → FK ON DELETE CASCADE tự dọn bt_member_account. */
    async remove(domains, options = {}) {
        const MA = this.db.getModel('bt.member.account', this.context);
        const rows = await MA.search(domains, {});
        const Account = this.db.getModel('user', this.context);
        let rowCount = 0;
        for (const r of rows) {
            const res = await Account.remove([['id', '=', r.user_id]], options);
            rowCount += res && res.rowCount ? res.rowCount : 0;
        }
        return { rowCount };
    }

    /** Đặt lại mật khẩu (thay cho "quên MK" MVP — sales/admin reset). body [id, {password}]. */
    async reset_password(id, opts = {}) {
        if (!opts.password) throw new Error('Thiếu mật khẩu mới');
        const MA = this.db.getModel('bt.member.account', this.context);
        const ma = await MA.findById(id);
        if (!ma) throw new Error('Không tìm thấy thành viên');
        const Account = this.db.getModel('user', this.context);
        // force_change_password là NGUỒN SỰ THẬT; must_change_password ghi kèm cho tới khi contract.
        await Account.write({ id: ma.user_id, password: opts.password, force_change_password: true });
        await MA.write({ id: ma.id, must_change_password: true });
        return { ok: true };
    }

    /** Khóa/mở tài khoản member. body [id, {active}]. */
    async set_active(id, opts = {}) {
        const MA = this.db.getModel('bt.member.account', this.context);
        const ma = await MA.findById(id);
        if (!ma) throw new Error('Không tìm thấy thành viên');
        const Account = this.db.getModel('user', this.context);
        await Account.write({ id: ma.user_id, active: opts.active === true });
        return { ok: true };
    }

    /** Role 'BTNET Member' (granted = bt_member); tạo nếu chưa có. */
    async _member_role_id() {
        const Role = this.db.getModel('role', this.context);
        const role = await Role.first([['name', '=', 'BTNET Member']]);
        if (!role) {
            const w = await Role.write({ name: 'BTNET Member', granted: auth.MEMBER.id });
            return w.id;
        }
        return role.id;
    }

    /** Đảm bảo (customer, region) có trong bt_member_region (idempotent). */
    async _ensure_region(customerId, regionId) {
        const MR = this.db.getModel('bt.member.region', this.context);
        const existed = await MR.first([['customer_id', '=', customerId], ['region_id', '=', regionId]]);
        if (!existed) await MR.write({ customer_id: customerId, region_id: regionId });
    }
}

module.exports = BtMemberAdmin;

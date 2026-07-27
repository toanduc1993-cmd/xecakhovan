const core = require('template-core');
const { DATATYPES, Model } = core.models;
const moment = require('moment');
const auth = require('../auth');
const { buildEditDiff, GENERAL_FIELDS, EXT_FIELDS, FIELD_LABELS, formatVN } = require('../lib/points');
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
            // Mốc duyệt/từ chối — KHÔNG dùng updated_at (bị ghi đè bởi mọi lần write).
            // Nhất quán với rt_offroute (vốn đã có cột này).
            approved_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm duyệt' },
            created_customer: { datatype: DATATYPES.INTEGER, label: 'KH đã tạo', relationship: { model: 'wh.customer', ondelete: 'SET NULL' } },
            reject_reason: { datatype: DATATYPES.STRING_LONG, label: 'Lý do từ chối' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            pending: auth.VIEW,
            approve: auth.APPROVE,
            reject: auth.APPROVE,
            history: auth.APPROVE,
        };
    }

    /**
     * Danh sách yêu cầu CHỜ DUYỆT (status=0) đã LÀM GIÀU để người duyệt thấy rõ nội dung:
     * - type 'new': tên/SĐT/địa chỉ điểm bán mới.
     * - type 'edit': KH gốc (mã/tên) + `diff` [{label, old, new}] (cũ→mới) — ghép giá trị hiện hành
     *   của wh.customer + rt_customer_ext với license_data.changes (chỉ chứa giá trị mới).
     * Kèm `saleman_name` (người gửi). Soft-fail phần tên NV (cross-model).
     */
    async pending() {
        const drafts = await this.search([['status', '=', 0]], { orderBy: 'id DESC', limit: 500 });
        if (!drafts.length) return [];
        const Customer = this.db.getModel('wh.customer');
        const Ext = this.db.getModel('rt.customer.ext');

        const salemanIds = [...new Set(drafts.map((d) => d.saleman).filter((x) => x != null))];
        const namesById = {};
        try {
            const User = this.db.getModel('user');
            const users = await User.search([['id', 'IN', salemanIds]], { fields: ['id', 'username', 'name'], limit: 1000 });
            for (const u of users) namesById[u.id] = u.name || u.username || '';
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.draft.pending tên NV soft-fail');
        }

        const out = [];
        for (const d of drafts) {
            const editFor = d.license_data && d.license_data.edit_for;
            const base = { id: d.id, saleman: d.saleman, saleman_name: namesById[d.saleman] || '', created_at: d.created_at };
            if (!editFor) {
                out.push(Object.assign(base, {
                    type: 'new',
                    name: d.name || '',
                    contact_number: d.contact_number || '',
                    address_text: d.address_text || '',
                }));
                continue;
            }
            const changes = (d.license_data && d.license_data.changes) || {};
            const cust = await Customer.first([['id', '=', editFor]]);
            const ext = await Ext.first([['customer', '=', editFor]]);
            const current = {};
            for (const f of GENERAL_FIELDS) current[f] = cust ? cust[f] : '';
            for (const f of EXT_FIELDS) current[f] = ext ? ext[f] : '';
            out.push(Object.assign(base, {
                type: 'edit',
                customer: editFor,
                customer_code: (cust && cust.code) || '',
                customer_name: (cust && cust.name) || '',
                diff: buildEditDiff(changes, current),
            }));
        }
        return out;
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
            const rec = await this.write({ id: draft.id, status: 1, approver: this.user.id, approved_at: new Date(), created_customer: editFor });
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
        const rec = await this.write({ id: draft.id, status: 1, approver: this.user.id, approved_at: new Date(), created_customer: cust.id });
        return { id: rec.id, status: 1, customer: cust.id };
    }

    /** Từ chối KH mới / yêu cầu sửa. approved_at = mốc RA QUYẾT ĐỊNH (kể cả từ chối). */
    async reject(arg) {
        arg = arg || {};
        const rec = await this.write({ id: arg.id, status: 2, approver: this.user.id, approved_at: new Date(), reject_reason: arg.reason || null });
        return { id: rec.id, status: 2 };
    }

    /**
     * Tab "Lịch sử duyệt" (màn Phê duyệt) — yêu cầu ĐÃ duyệt/từ chối (status ≠ 0), mới nhất trước.
     * Trước đây duyệt/từ chối xong là yêu cầu BIẾN MẤT (pending chỉ lọc status=0); yêu cầu bị
     * TỪ CHỐI không đổi dữ liệu KH nên không nằm ở lịch sử KH → mất dấu hoàn toàn. Đây là chỗ tra lại.
     * arg { from?, to?, status?('approved'|'rejected'), saleman?, approver?, limit?, offset? }.
     * Nội dung sửa: bị TỪ CHỐI → diff cũ→mới (KH chưa đổi, giá trị cũ còn nguyên);
     * đã DUYỆT → chỉ giá trị mới (giá trị cũ đã bị ghi đè — cũ→mới chuẩn xem ở tab Lịch sử của KH).
     */
    async history(arg) {
        arg = arg || {};
        const limit = Math.min(parseInt(arg.limit, 10) || 50, 200);
        const offset = parseInt(arg.offset, 10) || 0;
        const statuses = arg.status === 'approved' ? [1] : (arg.status === 'rejected' ? [2] : [1, 2]);
        const domains = [['status', 'IN', statuses]];
        if (arg.saleman) domains.push(['saleman', '=', parseInt(arg.saleman, 10)]);
        if (arg.approver) domains.push(['approver', '=', parseInt(arg.approver, 10)]);
        // Lọc kỳ theo created_at (mọi bản ghi đều có — approved_at chỉ có từ khi thêm cột).
        if (arg.from) domains.push(['created_at', '>=', moment(arg.from).startOf('day').toDate()]);
        if (arg.to) domains.push(['created_at', '<=', moment(arg.to).endOf('day').toDate()]);

        const [drafts, total] = await Promise.all([
            this.search(domains, { orderBy: 'id DESC', limit, offset }),
            this.count(domains),
        ]);
        if (!drafts.length) return { rows: [], total: 0, limit, offset };

        // Gom tên user (saleman + approver) + KH của các draft sửa — mỗi loại 1 truy vấn, tránh N+1.
        const userIds = [...new Set([].concat(...drafts.map((d) => [d.saleman, d.approver])).filter((x) => x != null))];
        const custIds = [...new Set(drafts.map((d) => d.license_data && d.license_data.edit_for).filter(Boolean))];
        const [users, custs, exts] = await Promise.all([
            userIds.length ? this.db.getModel('user').search([['id', 'IN', userIds]], { fields: ['id', 'username', 'name'], limit: 1000 }) : [],
            custIds.length ? this.db.getModel('wh.customer').search([['id', 'IN', custIds]], { limit: 1000 }) : [],
            custIds.length ? this.db.getModel('rt.customer.ext').search([['customer', 'IN', custIds]], { limit: 1000 }) : [],
        ]);
        const userById = {}; for (const u of users) userById[u.id] = u.name || u.username || '';
        const custById = {}; for (const c of custs) custById[c.id] = c;
        const extByCust = {}; for (const e of exts) extByCust[e.customer] = e;

        const rows = drafts.map((d) => {
            const editFor = d.license_data && d.license_data.edit_for;
            const base = {
                id: d.id,
                saleman: d.saleman, saleman_name: userById[d.saleman] || '',
                approver: d.approver, approver_name: userById[d.approver] || '',
                status: d.status,
                result: d.status === 1 ? 'approved' : 'rejected',
                reject_reason: d.reject_reason || '',
                created_at: d.created_at, created_at_vn: formatVN(d.created_at),
                approved_at: d.approved_at || null, approved_at_vn: formatVN(d.approved_at),
            };
            if (!editFor) {
                return Object.assign(base, { type: 'new', name: d.name || '', contact_number: d.contact_number || '', address_text: d.address_text || '' });
            }
            const changes = (d.license_data && d.license_data.changes) || {};
            const cust = custById[editFor];
            let diff;
            if (d.status === 2) {
                // Bị từ chối → KH chưa đổi: diff với giá trị hiện hành cho ra cũ→mới thật.
                const ext = extByCust[editFor];
                const current = {};
                for (const f of GENERAL_FIELDS) current[f] = cust ? cust[f] : '';
                for (const f of EXT_FIELDS) current[f] = ext ? ext[f] : '';
                diff = buildEditDiff(changes, current);
            } else {
                // Đã duyệt → giá trị cũ đã bị ghi đè, chỉ liệt kê giá trị đề xuất (mới).
                diff = Object.keys(FIELD_LABELS)
                    .filter((f) => Object.prototype.hasOwnProperty.call(changes, f))
                    .map((f) => ({ field: f, label: FIELD_LABELS[f], old: null, new: changes[f] }));
            }
            return Object.assign(base, {
                type: 'edit',
                customer: editFor,
                customer_code: (cust && cust.code) || '',
                customer_name: (cust && cust.name) || '',
                changes: diff,
            });
        });
        return { rows, total, limit, offset };
    }
}

module.exports = RtCustomerDraft;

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
            request_route_join: auth.MANAGE,
        };
    }

    /** B1 — payload "gia nhập tuyến" của draft (null nếu không phải loại này). */
    static routeJoinOf(d) {
        const rj = d && d.license_data && d.license_data.route_join;
        return rj && rj.customer != null && rj.route != null ? rj : null;
    }

    /**
     * B1 (đợt 2) — Tạo YÊU CẦU GIA NHẬP TUYẾN (chờ duyệt) cho KH ĐÃ TỒN TẠI. Tái dùng bảng draft
     * (license_data.route_join = { customer, route }) để đi chung hàng đợi Phê duyệt + Lịch sử duyệt
     * + đường sync approvals của App — KHÔNG tạo rt_route_line ở đây (duyệt mới tạo).
     * Idempotent: đã có yêu cầu CHỜ DUYỆT cùng (customer, route) → trả lại yêu cầu đó.
     * arg { customer, route, saleman? } → { id, status, existed }
     */
    async request_route_join(arg) {
        arg = arg || {};
        const customer = Number(arg.customer), route = Number(arg.route);
        if (!customer) throw new Error('Thiếu khách hàng');
        if (!route) throw new Error('Thiếu tuyến');
        // Người gửi = user đang đăng nhập (RPC không được gán hộ); gọi NỘI BỘ không có user
        // (bt.saleman.create_customer lấy model không context) mới nhận arg.saleman.
        const saleman = (this.user && this.user.id) || arg.saleman;
        if (!saleman) throw new Error('Thiếu người gửi yêu cầu');
        // KH + tuyến phải tồn tại (tuyến đang dùng) — chặn id rác từ RPC, tránh duyệt xong mới vỡ FK.
        const cust = await this.db.getModel('wh.customer').first([['id', '=', customer]], { fields: ['id'] });
        if (!cust) throw new Error(`Không tìm thấy khách hàng #${customer}`);
        const rt = await this.db.getModel('rt.route').first([['id', '=', route], ['active', '=', true]], { fields: ['id'] });
        if (!rt) throw new Error(`Không tìm thấy tuyến #${route} (hoặc tuyến đã ngừng dùng)`);
        // Idempotent: dò theo cột thường client_uuid (prefix cố định) — không quét/lọc JSONB trong JS.
        const prefix = `route_join:${customer}:${route}:`;
        const dup = await this.first([['status', '=', 0], ['client_uuid', 'STARTS', prefix]], { fields: ['id'] });
        if (dup) return { id: dup.id, status: 0, existed: true };
        const rec = await this.write({
            // client_uuid unique: prefix + mốc thời gian → yêu cầu bị TỪ CHỐI trước đó không chặn gửi lại.
            client_uuid: `${prefix}${Date.now()}`,
            saleman,
            name: `(Gia nhập tuyến KH #${customer})`,
            license_data: { route_join: { customer, route } },
            status: 0,
        });
        return { id: rec.id, status: 0, existed: false };
    }

    /** Chỉ yêu cầu ĐANG CHỜ (status 0) mới được duyệt/từ chối — duyệt lại yêu cầu đã từ chối là tạo dòng tuyến sai. */
    _assert_pending(draft, id) {
        if (!draft) throw new Error(`Không tìm thấy yêu cầu #${id}`);
        if (Number(draft.status || 0) !== 0) throw new Error(`Yêu cầu #${id} đã được xử lý trước đó`);
    }

    /** B1 — mã/tên tuyến theo id (1 truy vấn, soft-fail → {}). */
    async _routes_by_ids(ids) {
        const uniq = [...new Set((ids || []).filter((x) => x != null))];
        if (!uniq.length) return {};
        try {
            const rows = await this.db.getModel('rt.route').search([['id', 'IN', uniq]], { fields: ['id', 'code', 'name'], limit: 1000 });
            const out = {};
            for (const r of rows) out[r.id] = r;
            return out;
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.draft tên tuyến soft-fail');
            return {};
        }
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

        // B1: tên tuyến + KH cho yêu cầu gia nhập tuyến — gom 1 truy vấn mỗi loại (chỉ khi có loại này).
        const rjs = drafts.map((d) => RtCustomerDraft.routeJoinOf(d)).filter(Boolean);
        const routeById = await this._routes_by_ids(rjs.map((rj) => rj.route));
        const rjCustById = {};
        if (rjs.length) {
            const ids = [...new Set(rjs.map((rj) => rj.customer))];
            for (const c of await Customer.search([['id', 'IN', ids]], { fields: ['id', 'code', 'name'], limit: 1000 })) rjCustById[c.id] = c;
        }

        const out = [];
        for (const d of drafts) {
            const editFor = d.license_data && d.license_data.edit_for;
            const base = { id: d.id, saleman: d.saleman, saleman_name: namesById[d.saleman] || '', created_at: d.created_at };
            const rj = RtCustomerDraft.routeJoinOf(d);
            if (rj) {
                const cust = rjCustById[rj.customer];
                const route = routeById[rj.route] || {};
                out.push(Object.assign(base, {
                    type: 'route_join',
                    customer: rj.customer,
                    customer_code: (cust && cust.code) || '',
                    customer_name: (cust && cust.name) || '',
                    route: rj.route,
                    route_code: route.code || '',
                    route_name: route.name || '',
                }));
                continue;
            }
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
            const shown = await this._with_ward_label(changes, cust, current);
            out.push(Object.assign(base, {
                type: 'edit',
                customer: editFor,
                customer_code: (cust && cust.code) || '',
                customer_name: (cust && cust.name) || '',
                diff: buildEditDiff(shown, current),
            }));
        }
        return out;
    }

    /**
     * Yêu cầu sửa địa chỉ gửi `ward_id` (SỐ) — người duyệt không đọc được số. Bơm thêm trường
     * hiển thị `ward` (TÊN xã) vào changes, và vào `current` nếu có, để diff hiện "cũ → mới".
     * Trả BẢN SAO changes (không mutate dữ liệu draft).
     */
    async _with_ward_label(changes, cust, current) {
        const src = changes || {};
        if (src.ward_id == null || src.ward_id === '') return src;
        const shown = Object.assign({}, src);
        shown.ward = await this._ward_name(src.ward_id);
        if (current) current.ward = await this._customer_ward_name(cust);
        return shown;
    }

    /** Tên Phường/Xã theo id — CHỈ để hiển thị; tra hỏng thì hiện rỗng, không chặn bảng duyệt. */
    async _ward_name(wardId) {
        const id = parseInt(wardId, 10);
        if (!id) return '';
        try {
            const Entity = this.db.getModel('res.address.entity');
            const w = await Entity.findById(id);
            return (w && w.name) || '';
        } catch (e) {
            this.log.warn({ err: e.message, ward_id: id }, 'rt.customer.draft: không tra được tên Phường/Xã');
            return '';
        }
    }

    /** Phường/Xã HIỆN HÀNH của KH (đọc res_address đang gắn) — CHỈ để hiển thị. */
    async _customer_ward_name(cust) {
        if (!cust || !cust.address) return '';
        try {
            const Address = this.db.getModel('res.address');
            const a = await Address.findById(cust.address);
            return (a && a.ward) || '';
        } catch (e) {
            this.log.warn({ err: e.message, customer: cust.id }, 'rt.customer.draft: không đọc được địa chỉ hiện hành');
            return '';
        }
    }

    /**
     * §T-BE-8.3 — Duyệt KH mới: tạo wh.customer thật, link created_customer, status=1.
     * Nếu license_data.edit_for có giá trị → đây là yêu cầu SỬA: áp thay đổi vào KH đó.
     * Lat/lng lưu vào wh.customer.meta (res_address yêu cầu tỉnh/huyện/xã — admin bổ sung sau).
     */
    async approve(arg) {
        arg = arg || {};
        const draft = await this.findById(arg.id);
        this._assert_pending(draft, arg.id);
        const Customer = this.db.getModel('wh.customer');
        const editFor = draft.license_data && draft.license_data.edit_for;

        // B1 — Gia nhập tuyến: duyệt → tạo rt_route_line QUA MODEL (rt.route.line.write tự khử trùng,
        // tái dùng dòng inactive, syncBtRoute; App nhận qua sync_delta route_lines). KH đã ở trong
        // tuyến (ai đó thêm tay trước) → coi như đạt, không ném lỗi.
        const rj = RtCustomerDraft.routeJoinOf(draft);
        if (rj) {
            const Line = this.db.getModel('rt.route.line', { user: this.user });
            const existed = await Line.first([['route', '=', rj.route], ['customer', '=', rj.customer], ['active', '=', true]]);
            if (!existed) await Line.write({ route: rj.route, customer: rj.customer, active: true });
            const rec = await this.write({ id: draft.id, status: 1, approver: this.user.id, approved_at: new Date(), created_customer: rj.customer });
            return { id: rec.id, status: 1, customer: rj.customer, route: rj.route, line_existed: !!existed };
        }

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
        this._assert_pending(await this.findById(arg.id), arg.id);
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
        const custIds = [...new Set(drafts
            .map((d) => (d.license_data && d.license_data.edit_for) || (RtCustomerDraft.routeJoinOf(d) || {}).customer)
            .filter(Boolean))];
        const routeById = await this._routes_by_ids(drafts.map((d) => (RtCustomerDraft.routeJoinOf(d) || {}).route));
        const [users, custs, exts] = await Promise.all([
            userIds.length ? this.db.getModel('user').search([['id', 'IN', userIds]], { fields: ['id', 'username', 'name'], limit: 1000 }) : [],
            custIds.length ? this.db.getModel('wh.customer').search([['id', 'IN', custIds]], { limit: 1000 }) : [],
            custIds.length ? this.db.getModel('rt.customer.ext').search([['customer', 'IN', custIds]], { limit: 1000 }) : [],
        ]);
        const userById = {}; for (const u of users) userById[u.id] = u.name || u.username || '';
        const custById = {}; for (const c of custs) custById[c.id] = c;
        const extByCust = {}; for (const e of exts) extByCust[e.customer] = e;

        const rows = await Promise.all(drafts.map(async (d) => {
            const editFor = d.license_data && d.license_data.edit_for;
            const rj = RtCustomerDraft.routeJoinOf(d);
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
            if (rj) {
                const c = custById[rj.customer];
                const r = routeById[rj.route] || {};
                return Object.assign(base, {
                    type: 'route_join',
                    customer: rj.customer, customer_code: (c && c.code) || '', customer_name: (c && c.name) || '',
                    route: rj.route, route_code: r.code || '', route_name: r.name || '',
                });
            }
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
                diff = buildEditDiff(await this._with_ward_label(changes, cust, current), current);
            } else {
                // Đã duyệt → giá trị cũ đã bị ghi đè, chỉ liệt kê giá trị đề xuất (mới).
                const shown = await this._with_ward_label(changes, cust, null);
                diff = Object.keys(FIELD_LABELS)
                    .filter((f) => Object.prototype.hasOwnProperty.call(shown, f))
                    .map((f) => ({ field: f, label: FIELD_LABELS[f], old: null, new: shown[f] }));
            }
            return Object.assign(base, {
                type: 'edit',
                customer: editFor,
                customer_code: (cust && cust.code) || '',
                customer_name: (cust && cust.name) || '',
                changes: diff,
            });
        }));
        return { rows, total, limit, offset };
    }
}

module.exports = RtCustomerDraft;

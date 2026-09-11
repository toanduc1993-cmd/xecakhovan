const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { customersOfSalemanCurrentOrFuture, routeIdsOfSaleman } = require('../lib/route_membership');
const required = true;

const SOURCES = ['manual', 'created'];
const SOURCE_LABELS = { manual: 'Gán tay', created: 'Tự tạo', route: 'Trong tuyến' };

/**
 * rt.customer.saleman — C1 (đợt 2): GÁN TRỰC TIẾP điểm bán ↔ sale (rt_customer_saleman).
 * Nguồn "điểm bán theo sale" = HỢP của 3 nguồn (chốt user):
 *   (1) điểm trong tuyến sale được phân  — rt_route_assignment × rt_route_line (KHÔNG lưu ở đây,
 *       gỡ ở màn "Điểm bán trong tuyến");
 *   (2) gán trực tiếp                     — dòng bảng này source='manual' (màn "Quản lý điểm bán theo Sale"/import);
 *   (3) sale tự tạo KH                    — wh.customer.created_by_saleman; bt.saleman.create_customer
 *       tự thêm 1 dòng source='created' ở đây (seed một lần cho dữ liệu cũ: seed_from_created).
 * Unique (customer, saleman). Gỡ dòng → nếu KH không còn nguồn nào khác với sale đó → ghi
 * rt_tombstone (model 'wh.customer', saleman) để App gỡ KH qua sync_delta.deleted.customers.
 */
class RtCustomerSaleman extends Model {
    constructor(db) {
        super('rt_customer_saleman', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            customer: { datatype: DATATYPES.INTEGER, required, label: 'Điểm bán', relationship: { model: 'wh.customer', ondelete: 'CASCADE' } },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            assigned_by: { datatype: DATATYPES.INTEGER, label: 'Người gán', relationship: { model: 'user' } },
            assigned_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Gán lúc' },
            source: { datatype: DATATYPES.SHORT_STRING, required, default: "'manual'", label: 'Nguồn' }, // 'manual' | 'created'
        }, db);
        this._unique = ['customer', 'saleman'];
        this.SOURCES = SOURCES;
        this.SOURCE_LABELS = SOURCE_LABELS;
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            assign: auth.MANAGE,
            unassign: auth.MANAGE,
            by_saleman: auth.VIEW,
            import_assign: auth.MANAGE,
            seed_from_created: auth.MANAGE,
        };
    }

    _actor() {
        return this.user ? this.user.id : null;
    }

    static _ids(list) {
        return [...new Set((Array.isArray(list) ? list : [list]).map((x) => parseInt(x && x.id != null ? x.id : x, 10)).filter((x) => x > 0))];
    }

    /**
     * assign({ saleman, customers: [id…], source? }) — thêm dòng gán trực tiếp; cặp đã có → bỏ qua
     * (idempotent). KH không tồn tại → lỗi rõ, KHÔNG ghi nửa chừng. Trả { added, skipped, customers }.
     */
    async assign(arg) {
        arg = arg || {};
        const saleman = parseInt(arg.saleman, 10);
        if (!saleman) throw new Error('Thiếu nhân viên (saleman)');
        const ids = RtCustomerSaleman._ids(arg.customers);
        if (!ids.length) throw new Error('Chưa chọn điểm bán');
        const source = SOURCES.includes(arg.source) ? arg.source : 'manual';
        const Cust = this.db.getModel('wh.customer');
        const found = await Cust.search([['id', 'IN', ids]], { fields: ['id'], limit: 100000 });
        const foundSet = new Set(found.map((c) => c.id));
        const missing = ids.filter((id) => !foundSet.has(id));
        if (missing.length) throw new Error(`Không tìm thấy điểm bán #${missing.join(', #')}`);
        const existed = await this.search([['saleman', '=', saleman], ['customer', 'IN', ids]], { fields: ['customer'], limit: 100000 });
        const existedSet = new Set(existed.map((r) => r.customer));
        const now = new Date();
        let added = 0;
        for (const customer of ids) {
            if (existedSet.has(customer)) continue;
            try {
                await this.write({ customer, saleman, source, assigned_by: arg.assigned_by != null ? arg.assigned_by : this._actor(), assigned_at: now });
                added += 1;
            } catch (e) {
                // 2 request đồng thời cùng cặp → UNIQUE(customer, saleman) nổ → tính là đã có (idempotent).
                if (!/unique|duplicate|đã tồn tại/i.test(String(e.message))) throw e;
            }
        }
        return { saleman, added, skipped: ids.length - added, customers: ids };
    }

    /**
     * unassign({ saleman, customers }) — gỡ dòng GÁN TAY (source='manual'). Dòng 'created' (sale tự
     * tạo) KHÔNG gỡ được: KH vẫn thuộc phạm vi qua created_by_saleman và seed chạy lại sẽ thêm lại →
     * gỡ chỉ là no-op đánh lừa người quản trị; báo về skipped_created. Dòng "trong tuyến" gỡ ở màn tuyến.
     * Sau khi gỡ, KH KHÔNG còn nguồn nào khác với sale (không trong tuyến hiện tại/sắp tới, không do
     * sale tạo) → ghi tombstone wh.customer (kèm saleman) để App gỡ khỏi máy qua sync_delta.
     * Trả { removed, skipped_created: [customer…], tombstoned: [customer…] }.
     */
    async unassign(arg) {
        arg = arg || {};
        const saleman = parseInt(arg.saleman, 10);
        if (!saleman) throw new Error('Thiếu nhân viên (saleman)');
        const ids = RtCustomerSaleman._ids(arg.customers);
        if (!ids.length) throw new Error('Chưa chọn điểm bán');
        const all = await this.search([['saleman', '=', saleman], ['customer', 'IN', ids]], { fields: ['id', 'customer', 'source'], limit: 100000 });
        const skipped_created = all.filter((r) => r.source === 'created').map((r) => r.customer);
        const rows = all.filter((r) => r.source !== 'created');
        if (!rows.length) return { saleman, removed: 0, skipped_created, tombstoned: [] };
        await this.remove([['id', 'IN', rows.map((r) => r.id)]]);
        const removedIds = rows.map((r) => r.customer);
        // Nguồn còn lại: trong tuyến (phân công hiện tại HOẶC sắp tới) + KH do chính sale tạo.
        const inRoute = new Set(await customersOfSalemanCurrentOrFuture(this.db, saleman));
        const created = await this.db.getModel('wh.customer').search(
            [['id', 'IN', removedIds], ['created_by_saleman', '=', saleman]], { fields: ['id'], limit: 100000 });
        const createdSet = new Set(created.map((c) => c.id));
        const tombstoned = removedIds.filter((c) => !inRoute.has(c) && !createdSet.has(c));
        if (tombstoned.length) {
            const Tomb = this.db.getModel('rt.tombstone');
            const at = new Date();
            for (const customer of tombstoned) {
                await Tomb.write({ model: 'wh.customer', ref_id: customer, saleman, at });
            }
        }
        return { saleman, removed: rows.length, skipped_created, tombstoned };
    }

    /**
     * by_saleman({ saleman }) — danh sách điểm bán theo sale (HỢP 3 nguồn), mỗi KH 1 dòng:
     * { customer, code, name, address, contact_number, sources: ['route'|'manual'|'created'…],
     *   source_text, routes: 'T2-PT, …', direct: bool (có dòng GÁN TAY → gỡ được ở màn này; chỉ
     *   'created'/'route' → không gỡ ở đây), assigned_at }. Gom 4 truy vấn (tuyến, dòng tuyến, gán trực tiếp, KH) — không N+1.
     */
    async by_saleman(arg) {
        arg = arg || {};
        const saleman = parseInt(arg.saleman, 10);
        if (!saleman) throw new Error('Thiếu nhân viên (saleman)');
        const Line = this.db.getModel('rt.route.line');
        const Cust = this.db.getModel('wh.customer');
        const routeIds = await routeIdsOfSaleman(this.db, saleman);
        const [lines, routes, direct, created] = await Promise.all([
            routeIds.length ? Line.search([['route', 'IN', routeIds], ['active', '=', true]], { fields: ['route', 'customer'], limit: 100000 }) : [],
            routeIds.length ? this.db.getModel('rt.route').search([['id', 'IN', routeIds]], { fields: ['id', 'code', 'name'], limit: 1000 }) : [],
            this.search([['saleman', '=', saleman]], { limit: 100000 }),
            Cust.search([['created_by_saleman', '=', saleman]], { fields: ['id'], limit: 100000 }),
        ]);
        const routeById = {};
        for (const r of routes) routeById[r.id] = r;
        const info = {}; // customer → { sources:Set, routes:Set, direct, assigned_at }
        const ensure = (id) => (info[id] = info[id] || { sources: new Set(), routes: new Set(), direct: false, assigned_at: null });
        for (const l of lines) {
            if (l.customer == null) continue;
            const x = ensure(l.customer);
            x.sources.add('route');
            const r = routeById[l.route];
            if (r && r.code) x.routes.add(r.code);
        }
        for (const d of direct) {
            const x = ensure(d.customer);
            const src = SOURCES.includes(d.source) ? d.source : 'manual';
            x.sources.add(src);
            if (src === 'manual') x.direct = true;
            x.assigned_at = d.assigned_at || d.created_at || null;
        }
        for (const c of created) {
            const x = ensure(c.id);
            x.sources.add('created');
        }
        const ids = Object.keys(info).map(Number);
        if (!ids.length) return { saleman, rows: [], total: 0 };
        const custs = await Cust.search([['id', 'IN', ids]], { fields: ['id', 'code', 'name', 'address_raw', 'contact_number'], limit: 100000 });
        const rows = custs.map((c) => {
            const x = info[c.id];
            const sources = ['created', 'manual', 'route'].filter((s) => x.sources.has(s));
            return {
                customer: c.id, code: c.code || '', name: c.name || '', address: c.address_raw || '', contact_number: c.contact_number || '',
                sources, source_text: sources.map((s) => SOURCE_LABELS[s]).join(' · '),
                routes: [...x.routes].sort().join(', '), direct: x.direct, assigned_at: x.assigned_at,
            };
        }).sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
        return { saleman, rows, total: rows.length };
    }

    /**
     * import_assign({ rows: [{ code, username }], dryRun }) — Import gán từ Excel (Mã KH · username sale).
     * Bám khuôn import_points: dryRun → preview từng dòng; KH/sale không tìm thấy → error dòng đó;
     * cặp đã có → skip. Trả { total, dryRun, preview, summary } | { total, created, skipped, errors }.
     */
    async import_assign(arg) {
        const rows = (arg && arg.rows) || [];
        const dryRun = !!(arg && arg.dryRun);
        const codes = [...new Set(rows.map((r) => r && r.code && String(r.code).trim()).filter(Boolean))];
        const usernames = [...new Set(rows.map((r) => r && r.username && String(r.username).trim().toLowerCase()).filter(Boolean))];
        const [custs, users, existed] = await Promise.all([
            codes.length ? this.db.getModel('wh.customer').search([['code', 'IN', codes]], { fields: ['id', 'code', 'name'], limit: 100000 }) : [],
            usernames.length ? this.db.getModel('user').search([['username', 'IN', usernames]], { fields: ['id', 'username', 'name'], limit: 10000 }) : [],
            this.search([], { fields: ['customer', 'saleman'], limit: 1000000 }),
        ]);
        const custByCode = {}; for (const c of custs) custByCode[String(c.code)] = c;
        const userByName = {}; for (const u of users) userByName[String(u.username).toLowerCase()] = u;
        const pairs = new Set(existed.map((e) => `${e.customer}|${e.saleman}`));
        const preview = [];
        const errors = [];
        let created = 0, skipped = 0;
        const now = new Date();
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i] || {};
            const code = r.code ? String(r.code).trim() : '';
            const username = r.username ? String(r.username).trim().toLowerCase() : '';
            const row = i + 2;
            if (!code || !username) { preview.push({ row, code, username, status: 'invalid', message: 'Thiếu Mã KH hoặc Username sale' }); continue; }
            const c = custByCode[code];
            const u = userByName[username];
            if (!c) { preview.push({ row, code, username, status: 'error', message: 'Không tìm thấy KH theo mã' }); errors.push({ row, code, message: 'Không tìm thấy KH theo mã' }); continue; }
            if (!u) { preview.push({ row, code, username, status: 'error', message: 'Không tìm thấy sale theo username' }); errors.push({ row, code, message: 'Không tìm thấy sale theo username' }); continue; }
            const key = `${c.id}|${u.id}`;
            if (pairs.has(key)) { skipped += 1; preview.push({ row, code, username, status: 'skip', message: 'Đã gán trước đó (bỏ qua)' }); continue; }
            pairs.add(key); // trùng trong file → dòng sau bỏ qua
            preview.push({ row, code, username, status: 'create', message: `${c.name || ''} → ${u.name || u.username}` });
            if (!dryRun) {
                try {
                    await this.write({ customer: c.id, saleman: u.id, source: 'manual', assigned_by: this._actor(), assigned_at: now });
                    created += 1;
                } catch (e) {
                    errors.push({ row, code, message: e.message });
                }
            }
        }
        if (dryRun) {
            const count = (s) => preview.filter((p) => p.status === s).length;
            return { total: rows.length, dryRun: true, preview, summary: { create: count('create'), skip: count('skip'), invalid: count('invalid'), error: count('error') } };
        }
        return { total: rows.length, created, skipped, errors };
    }

    /**
     * seed_from_created({ apply }) — SEED MỘT LẦN dòng source='created' từ wh.customer.created_by_saleman
     * hiện có. Mặc định DRY-RUN (chỉ đếm). Idempotent: cặp đã có → bỏ qua.
     * Trả { apply, total_created_by, existing, to_insert, inserted }.
     */
    async seed_from_created(arg) {
        const apply = !!(arg && arg.apply);
        const Cust = this.db.getModel('wh.customer');
        const custs = await Cust.search([['created_by_saleman', '<>', null]], { fields: ['id', 'created_by_saleman', 'created_at'], limit: 1000000 });
        const existed = await this.search([], { fields: ['customer', 'saleman'], limit: 1000000 });
        const pairs = new Set(existed.map((e) => `${e.customer}|${e.saleman}`));
        const todo = custs.filter((c) => c.created_by_saleman != null && !pairs.has(`${c.id}|${c.created_by_saleman}`));
        let inserted = 0;
        if (apply) {
            for (const c of todo) {
                await this.write({ customer: c.id, saleman: c.created_by_saleman, source: 'created', assigned_by: null, assigned_at: c.created_at || new Date() });
                inserted += 1;
            }
        }
        return { apply, total_created_by: custs.length, existing: custs.length - todo.length, to_insert: todo.length, inserted };
    }
}

module.exports = RtCustomerSaleman;

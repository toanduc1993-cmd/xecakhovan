const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const sm = require('../lib/state-machine');
const shortage = require('../lib/shortage');
const packs = require('../lib/packs'); // YCBS-03 Gói C: số kiện // YCBS-03 Gói J: "Đang chờ Lilog cập nhật số xuất kho"
const access = require('../lib/access');
const {markSeen, markOpsRead} = require('../lib/reminders');
const transition = require('../lib/transition');
const {ingest} = require('../lib/ingest');
const {KvError, CODES} = require('../lib/errors');
const {normalizeDates} = require('../lib/dates');
const {listDrivers, HUB_TYPES} = require('../lib/drivers');
const stationReceiver = require('../lib/station-receiver');
const {hubsOfParty} = require('../lib/hubs');
const documents = require('../lib/documents');
const tokhaiApi = require('../lib/tokhai-api');
const stock = require('../lib/stock');
const {withContact} = require('../lib/contact');
const required = true;

/**
 * kv.request — yêu cầu vận chuyển (1 bản ghi / chặng), bản sao phiếu kho + vận đơn của Lilog BTCOM.
 * Trạng thái CHỈ đổi qua act() -> lib/transition.js (ADR XK-0004). write() bị chặn.
 */
class KvRequest extends Model {
    constructor(db){
        super('kv_request', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            code: {datatype: 'VARCHAR(30)', required, unique: true, label: 'Mã yêu cầu'},
            leg: {datatype: DATATYPES.SMALLINT, required, label: 'Chặng'},
            status: {datatype: 'VARCHAR(30)', required, label: 'Trạng thái'},
            version: {datatype: DATATYPES.INTEGER, required, default: '1', label: 'Phiên bản'},
            source_system: {datatype: DATATYPES.SHORT_STRING, required, label: 'Hệ thống nguồn'},
            source_id: {datatype: DATATYPES.SHORT_STRING, required, label: 'ID vận đơn nguồn'},
            source_code: {datatype: DATATYPES.SHORT_STRING, label: 'Mã vận đơn nguồn'},
            source_inv_id: {datatype: DATATYPES.SHORT_STRING, label: 'ID phiếu kho nguồn'},
            source_inv_code: {datatype: DATATYPES.SHORT_STRING, label: 'Mã phiếu kho nguồn'},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            pickup: {datatype: DATATYPES.JSONB, label: 'Điểm lấy'},
            drop_point: {datatype: DATATYPES.JSONB, label: 'Điểm giao'},
            requested_date: {datatype: DATATYPES.DATE, label: 'Ngày yêu cầu'},
            sn_driver: {datatype: DATATYPES.INTEGER, label: 'Tài xế đối tác', relationship: {model: 'res.party'}},
            pickup_time: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ nhận tại bến'},
            hn_driver: {datatype: DATATYPES.INTEGER, label: 'Tài xế XECA', relationship: {model: 'res.party'}},
            hn_arrive_time: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ tài xế XECA có mặt tại bến'},
            trip: {datatype: 'UUID', label: 'Chuyến giao', relationship: {model: 'kv.trip', ondelete: 'SET NULL'}},
            hub: {datatype: 'UUID', label: 'Kho trung chuyển', relationship: {model: 'kv.hub', ondelete: 'SET NULL'}},
            total_weight: {datatype: DATATYPES.DECIMAL_3, label: 'Tổng kg'},
            // YCBS-01 (SPEC-ycbs01 §3.1)
            group_code: {datatype: DATATYPES.SHORT_STRING, label: 'Mã nhóm đơn'},
            receiver_name: {datatype: DATATYPES.STRING, label: 'Người nhận tại bến'},
            receiver_phone: {datatype: 'VARCHAR(30)', label: 'SĐT người nhận tại bến'},
            receiver_time: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ hẹn người nhận'},
            receiver_note: {datatype: DATATYPES.STRING, label: 'Ghi chú người nhận'},
            receiver_changed_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Người nhận đổi lúc'},
            bus_trip: {datatype: DATATYPES.SHORT_STRING, label: 'Chuyến xe'},
            v4_order_code: {datatype: DATATYPES.SHORT_STRING, label: 'Mã đơn V4'},
            shipped_report_no: {datatype: DATATYPES.INTEGER, default: '0', label: 'Số lần Lilog báo xuất kho'},
            shipped_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Lilog xuất kho lúc'},
            delivery_attempts: {datatype: DATATYPES.SMALLINT, default: '0', label: 'Số lượt giao'},
            meta: {datatype: DATATYPES.JSONB, label: 'Meta'},
        }, db);
        this._unique = ['source_system', 'source_id'];
        this._depends_on = ['kv.trip'];
        this.statuses = sm.S;
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            detail: auth.VIEW.id,
            count: auth.VIEW.id,
            act: true,          // quyền theo từng action (kv_bNN_<action>) kiểm trong lib/transition.js
            ingest: auth.INGEST.id,
            // Lilog cấp số / lấy tệp in tờ khai (YCBS-01 §11.2 L5) — tài khoản dịch vụ tích hợp.
            tokhai: auth.INGEST.id,
            drivers: auth.VIEW.id,
            // ycbs03.4: khai số tài xế đối tác — quyền chi tiết (Quản trị / vận hành đối tác của kho) kiểm trong lib/station-receiver.js.
            set_driver_phone: auth.VIEW.id,
            me: auth.VIEW.id,
            my_jobs: auth.DRIVER.id,
            exchanges: auth.VIEW.id,
            stock: auth.VIEW.id,
            get_fields: true,
        };
    }

    async _scope(){
        return transition.loadScope(this.pool, this.db, this.user);
    }

    async search(domains = [], options = {}){
        const scope = await this._scope();
        const scoped = domains.concat(access.scopeDomains(scope));
        const rows = await super.search(scoped, options);
        const hubOf = rows.length && rows[0].hub !== undefined ? await this._hubsOf(rows) : new Map();
        const packsOf = await this._packsTotals(rows);
        for (const r of rows){
            if (r.hub !== undefined) r.hub_info = hubOf.get(r.hub) || null;
            r.status_text = shortage.statusTextOf(r, sm.statusText(r.status, r.hub_info && r.hub_info.partner));
            if (packsOf) r.packs_total = packsOf.get(r.id) ?? null;
            normalizeDates(r, ['requested_date']);
            // SĐT người nhận tại bến chỉ ở chi tiết, cho đúng người được xem (SPEC-ycbs01 §9.3).
            delete r.receiver_phone;
        }
        return rows;
    }

    /**
     * Dữ liệu in "Tờ khai gửi hàng hóa" (SPEC §6.4, danh mục mẫu in xk.printable.tokhai): bản chụp tại b9.
     * Đi qua search() nên giữ phạm vi truy cập (access.js).
     */
    async _read_for_print(domains){
        const rows = await this.search(domains);
        const out = [];
        for (const r of rows){
            const doc = (await documents.current(this.pool, r.id)).tokhai;
            if (!doc) throw new KvError(CODES.VALIDATION, `${r.code} chưa có tờ khai gửi hàng (XECA tự cấp khi nhận báo xuất kho của Lilog)`);
            out.push(Object.assign({id: r.id, code: doc.no}, doc.data));
        }
        return out;
    }

    async count(domains = [], options = {}){
        const scope = await this._scope();
        return super.count(domains.concat(access.scopeDomains(scope)), options);
    }

    /** Trả về yêu cầu nếu người dùng được xem, ngược lại NOT_FOUND (không lộ sự tồn tại). */
    async get_visible(id){
        const rows = await this.search([['kv_request.id', '=', id]], {limit: 1});
        if (rows.length !== 1) throw new KvError(CODES.NOT_FOUND);
        return rows[0];
    }

    /** Chi tiết: yêu cầu + dòng + mốc (kèm số theo dòng) + thao tác khả dụng cho người xem. */
    async detail(id){
        const req = await this.get_visible(id);
        // ycbs03.4: người nhận tại bến = tài xế đối tác — hồ sơ vừa sửa (kể cả ở màn Parties ngoài mô-đun) thì lấy lại số mới.
        const freshReceiver = await stationReceiver.refreshRequest(this.pool, id);
        if (freshReceiver) Object.assign(req, freshReceiver, {receiver_changed_at: new Date().toISOString()});
        const lines = (await this.pool.query(
            'SELECT * FROM kv_request_line WHERE request = $1 ORDER BY sort_order, id', [id])).rows;
        const checkpoints = (await this.pool.query(
            'SELECT * FROM kv_checkpoint WHERE request = $1 ORDER BY server_time, step', [id])).rows;
        const cpLines = (await this.pool.query(
            `SELECT cl.* FROM kv_checkpoint_line cl JOIN kv_checkpoint c ON c.id = cl.checkpoint WHERE c.request = $1`, [id])).rows;
        lines.forEach(l => normalizeDates(l, ['expired_date']));
        cpLines.forEach(l => normalizeDates(l, ['expired_date', 'mfg_date']));
        for (const cp of checkpoints){
            cp.lines = cpLines.filter(l => l.checkpoint === cp.id);
        }
        let trip = null;
        if (req.trip){
            trip = normalizeDates((await this.pool.query('SELECT * FROM kv_trip WHERE id = $1', [req.trip])).rows[0] || null, ['delivery_date']);
        }
        const can = perm => this.db.app.auth.user_can(this.user, perm);
        // Nút thao tác theo quyền CẤP TƯỜNG MINH (T5): Quản trị / Hỗ trợ không thấy nút nghiệp vụ.
        const granted = transition.grantedFn(this.db, this.user);
        const hasAny = role => (access.PERMS_BY_ROLE[role] || []).some(granted);
        const roles = access.assignedRoles(this.user, req, trip ? trip.driver : null);
        const permOk = def => access.canAct(def, granted, roles);
        // Tài xế được gán mở chi tiết = đã xem thông báo việc của yêu cầu này (URD 8.2, SPEC §6.2).
        if (roles.length) await markSeen(this.pool, id, this.user.party_id);
        // Vận hành mở chi tiết = đã đọc thông báo chuông web của yêu cầu này, không nhắc lại (URD b2, SPEC §6.5).
        await markOpsRead(this.pool, id, this.user.id);
        const isOps = hasAny(sm.ROLE.OPS3) || hasAny(sm.ROLE.OPSX) || can(auth.VIEW_ALL.id);
        const notices = isOps ? (await this.pool.query(
            `SELECT n.role, n.body, n.sent_at, n.seen_at, n.reminded_at, n.escalated_at, n.push_status, n.push_sent, n.push_error,
                    p.name AS driver_name
             FROM kv_notice n LEFT JOIN res_party p ON p.id = n.party_id WHERE n.request = $1 ORDER BY n.sent_at`, [id])).rows : undefined;
        // Mã bàn giao chỉ hiển thị cho bên giao: người có quyền b8 (tài xế XECA) hoặc b5 (vận hành XECA) — bên nhận (b9) phải hỏi.
        if (req.meta && req.meta.handover && !granted(auth.KV_B08_REQUEST_HANDOVER.id) && !granted(auth.KV_B05_ASSIGN_HN.id)){
            req.meta = Object.assign({}, req.meta, {handover: Object.assign({}, req.meta.handover, {code: undefined})});
        }
        const docs = (await documents.current(this.pool, id)).all;
        const tk = docs.find(d => d.kind === 'tokhai' && d.status !== 'cancelled') || null;
        // Mã bàn giao dẫn xuất (T4): tài xế XECA nhận mã để hiện khi ngoại tuyến ở b8; tài xế đối tác chỉ nhận bản băm để kiểm b9.
        const secret = transition.handoverSecret(this.db);
        let handover = null;
        if (req.leg === sm.LEG.HN_TO_SN && tk && secret){
            const code = sm.handoverCode(secret, id, tk.no);
            if (roles.includes(sm.ROLE.DRV_HN)) handover = {code};
            else if (roles.includes(sm.ROLE.DRV_SN)) handover = {hash: sm.handoverHash(code, id)};
        }
        // Người nhận tại bến (YCBS-01 §5.4): chỉ tài xế XECA được gán (khi đơn chưa đóng) và người có quyền xem thấy SĐT.
        const terminal = sm.TERMINAL_STATUSES.includes(req.status);
        const seePhone = (roles.includes(sm.ROLE.DRV_HN) && !terminal) || (!roles.length && (can(auth.VIEW.id) || can(auth.VIEW_ALL.id)));
        // search() bỏ SĐT khỏi mọi kết quả; chi tiết đọc riêng khi người xem được thấy.
        const phone = seePhone && req.leg === sm.LEG.HN_TO_SN
            ? (await this.pool.query('SELECT receiver_phone FROM kv_request WHERE id = $1', [id])).rows[0].receiver_phone : undefined;
        if (seePhone) req.receiver_phone = phone;
        const counterpart = req.leg === sm.LEG.HN_TO_SN ? {
            name: req.receiver_name, phone, time: req.receiver_time,
            note: req.receiver_note, changed_at: req.receiver_changed_at,
        } : null;
        if (!seePhone) delete req.receiver_phone;
        // Đơn giá bán in trên phiếu PX (vận hành đối tác in) — chỉ ẩn với tài xế được gán.
        const seePrice = !roles.length;
        if (!seePrice) lines.forEach(l => { delete l.unit_price; });
        // Tên tài xế đang gán trên yêu cầu — màn chi tiết không phải tải cả danh sách tài xế (SPEC §2c).
        const assigned = [req.hn_driver, req.sn_driver, trip && trip.driver].filter(Boolean);
        const driver_names = assigned.length ? Object.fromEntries((await this.pool.query(
            'SELECT id, name FROM res_party WHERE id = ANY($1::int[])', [assigned])).rows.map(r => [r.id, r.name])) : {};
        const hub = (await this._hubsOf([req])).get(req.hub) || null;
        req.status_text = shortage.statusTextOf(req, sm.statusText(req.status, hub && hub.partner));
        // Người nhận tại bưu điện: đủ contact_name / contact_phone / contact (YCBS-03 gói A).
        req.drop_point = withContact(req.drop_point);
        // YCBS-03 Gói C: tắt số kiện thì không có nút "Tổng số kiện thực giao" (set_packs) — màn hình như bản đang chạy.
        const packsOn = await packs.isOn(this.pool);
        const actions = packs.visibleActions(sm.availableActions(req, null, permOk), packsOn);
        return {
            request: req, lines, checkpoints, trip, roles, notices, driver_names, hub, counterpart, handover,
            documents: docs.map(d => ({id: d.id, kind: d.kind, no: d.no, revision: d.revision, status: d.status, step: d.step,
                issued_at: d.issued_at, cancelled_at: d.cancelled_at, cancel_reason: d.cancel_reason,
                // Bản chụp phiếu PX có đơn giá: không gửi cho tài xế.
                data: d.kind === 'px' && !seePrice ? undefined : d.data})),
            tokhai: tk ? {no: tk.no, status: tk.status, issued_at: tk.issued_at} : null,
            actions,
            // App tài xế chỉ hiện nút của các bước tài xế (server là nguồn duy nhất quyết định).
            driver_actions: sm.availableActions(req, access.DRIVER_ROLES, permOk),
            // YCBS-03 Gói C: số kiện phải nhận, theo dòng, cách nhập theo thao tác (ứng dụng hiện theo) — chỉ khi bật thiết lập.
            packs: packs.view(req, lines, checkpoints, packsOn),
        };
    }

    /** Lilog cấp số / lấy tệp in tờ khai (YCBS-01 §11.2 L5). */
    async tokhai(args){
        return tokhaiApi.issue(this.db, this.user, args || {});
    }

    /** Nhật ký trao đổi Lilog ↔ XECA của đơn (YCBS-01 §11.1: tra cứu được theo mã đơn ở cả hai hệ thống). */
    async exchanges(id){
        await this.get_visible(id);
        const out = (await this.pool.query(
            `SELECT 'out' AS dir, event_type, seq, status, attempts, last_error, sent_at, created_at FROM kv_outbox WHERE request = $1
             ORDER BY seq`, [id])).rows;
        const inn = (await this.pool.query(
            `SELECT 'in' AS dir, event_type, NULL::int AS seq, 'done' AS status, created_at FROM kv_inbox WHERE request = $1 ORDER BY created_at`,
            [id])).rows;
        return out.concat(inn).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    }

    /** Tồn kho kho trung chuyển, tra từ Lilog (YCBS-01 §11.3) — người của đối tác chỉ tra được kho của mình. */
    async stock(hubId){
        const mine = await hubsOfParty(this.pool, this.user && this.user.party_id);
        if (mine.length && !mine.includes(hubId)) throw new KvError(CODES.NOT_FOUND);
        return stock.hubStock(this.db, hubId);
    }

    /** Hồ sơ người đăng nhập cho app/web (SPEC app tài xế B1). */
    async me(){
        const u = this.user || {};
        const can = perm => this.db.app.auth.user_can(u, perm);
        const hasAny = role => (access.PERMS_BY_ROLE[role] || []).some(can);
        const party = u.party_id ? (await this.pool.query('SELECT name FROM res_party WHERE id = $1', [u.party_id])).rows[0] : null;
        const minVersion = (await this.pool.query("SELECT _value FROM res_setting WHERE id = 'xeca-khovan.app.min_version'")).rows[0];
        return {
            // Buộc cập nhật (YCBS-01 §12.3): app thấp hơn bản này hiện màn hình cập nhật.
            min_app_version: minVersion && minVersion._value && minVersion._value !== '-' ? minVersion._value : null,
            server_time: new Date().toISOString(),
            username: u.username, name: (party && party.name) || u.name || u.username, party_id: u.party_id || null,
            is_driver: !!(u.party_id && can(auth.DRIVER.id) && (hasAny(sm.ROLE.DRV_HN) || hasAny(sm.ROLE.DRV_SN))),
            // Loại tài xế suy từ quyền bước (ADR XK-0009): có bước của tài xế XECA / tài xế đối tác.
            driver_types: [hasAny(sm.ROLE.DRV_HN) && 'xeca', hasAny(sm.ROLE.DRV_SN) && '3pl'].filter(Boolean),
            is_ops: hasAny(sm.ROLE.OPS3) || hasAny(sm.ROLE.OPSX) || can(auth.VIEW_ALL.id) || can(auth.MANAGE.id),
            // Nút Test provider của Lilog kiểm tài khoản dịch vụ có quyền nhận yêu cầu (SPEC-ycbs01 §13).
            can_ingest: can(auth.INGEST.id),
        };
    }

    /**
     * Việc của tài xế đang đăng nhập (SPEC app tài xế B2): chỉ yêu cầu được gán cho chính họ,
     * kèm các thao tác tài xế đang làm được. filter: 'active' | 'done'.
     */
    async my_jobs(filter = 'active'){
        const u = this.user || {};
        if (!u.party_id) return [];
        const trips = (await this.pool.query('SELECT id, driver FROM kv_trip WHERE driver = $1', [u.party_id])).rows;
        const tripDriver = new Map(trips.map(t => [t.id, t.driver]));
        // Cùng ranh giới kho trung chuyển như khi thao tác (SPEC §2c).
        const scope = access.driverScope(u, trips.map(t => t.id), await hubsOfParty(this.pool, u.party_id));
        const terminal = sm.TERMINAL_STATUSES;
        const statusCond = filter === 'done'
            ? [['kv_request.status', 'IN', terminal]]
            : [['kv_request.status', 'NOT IN', terminal]];
        const rows = await super.search(statusCond.concat(access.scopeDomains(scope)),
            {limit: 100, orderBy: ['updated_at', 'DESC']});
        const granted = transition.grantedFn(this.db, u);
        const hubOf = await this._hubsOf(rows);
        const packsOf = await this._packsTotals(rows);
        const extras = await this._jobExtras(rows, u.party_id);
        return rows.map(r => {
            normalizeDates(r, ['requested_date']);
            const roles = access.assignedRoles(u, r, r.trip ? tripDriver.get(r.trip) : null);
            const hub = hubOf.get(r.hub) || null;
            return {
                id: r.id, code: r.code, leg: r.leg, status: r.status, status_text: shortage.statusTextOf(r, sm.statusText(r.status, hub && hub.partner)),
                pickup: r.pickup, drop_point: withContact(r.drop_point), requested_date: r.requested_date,
                pickup_time: r.pickup_time, hn_arrive_time: r.hn_arrive_time, trip: r.trip, total_weight: r.total_weight,
                my_roles: roles, actions: sm.availableActions(r, access.DRIVER_ROLES, def => access.canAct(def, granted, roles)), updated_at: r.updated_at,
                hub, bus_trip: r.bus_trip, receiver_time: r.receiver_time,
                ...(packsOf ? {packs_total: packsOf.get(r.id) ?? null} : {}),
                // Đợt B (B9) — chỉ thêm: kho tổng đã báo xuất chưa / đang chờ kho sửa phiếu sau báo thiếu (ứng dụng chưa mở màn đếm),
                // tên hàng cho thẻ đơn và ô tìm, giờ thao tác cuối của chính tài xế ("Đã xong hôm nay").
                shipped_report_no: Number(r.shipped_report_no || 0), shortage_pending: shortage.pending(r),
                ...(extras.get(r.id) || {main_product: null, product_count: 0, product_names: [], my_done_at: null}),
            };
        });
    }

    /**
     * YCBS-03 Gói C: tổng số kiện Lilog theo yêu cầu cho danh sách (chữ, "2,08"); dòng nào Lilog chưa có số -> null ("—").
     * Chưa bật thiết lập -> null (không thêm cột).
     */
    async _packsTotals(rows){
        if (!rows.length || rows[0].id === undefined || !(await packs.isOn(this.pool))) return null;
        const ids = rows.map(r => r.id);
        const lines = (await this.pool.query(
            'SELECT id, request, qty, qty_box, box_group, product_code FROM kv_request_line WHERE request = ANY($1) ORDER BY sort_order', [ids])).rows;
        return new Map(ids.map(id => {
            const s = packs.summary(lines.filter(l => l.request === id));
            return [id, s.missing.length || s.total == null ? null : packs.fmt(s.total)];
        }));
    }

    /**
     * Đợt B (B9): theo yêu cầu — mặt hàng nặng nhất (main_product), số mặt hàng đếm theo mã hàng, không theo lô (product_count),
     * tối đa 5 tên hàng nặng trước (product_names), giờ thao tác cuối của chính tài xế (my_done_at).
     */
    async _jobExtras(rows, partyId){
        const ids = rows.map(r => r.id).filter(Boolean);
        if (!ids.length) return new Map();
        const lines = (await this.pool.query(
            'SELECT request, product_code, product_name, qty, weight FROM kv_request_line WHERE request = ANY($1) ORDER BY sort_order, id', [ids])).rows;
        const done = partyId ? (await this.pool.query(
            'SELECT request, MAX(server_time) AS at FROM kv_checkpoint WHERE request = ANY($1) AND actor_party = $2 GROUP BY request',
            [ids, partyId])).rows : [];
        const doneAt = new Map(done.map(d => [d.request, d.at]));
        return new Map(ids.map(id => {
            const products = new Map();
            for (const l of lines.filter(x => x.request === id)){
                const key = l.product_code || l.product_name || '';
                const p = products.get(key) || {name: l.product_name || l.product_code || '', weight: 0, qty: 0};
                p.weight += Number(l.weight) || 0;
                p.qty += Number(l.qty) || 0;
                products.set(key, p);
            }
            const ranked = [...products.values()].sort((a, b) => (b.weight - a.weight) || (b.qty - a.qty));
            const at = doneAt.get(id);
            return [id, {main_product: ranked.length ? ranked[0].name : null, product_count: ranked.length,
                product_names: ranked.slice(0, 5).map(p => p.name), my_done_at: at ? new Date(at).toISOString() : null}];
        }));
    }

    /** Kho trung chuyển (mã, tên, đối tác) của các yêu cầu — hiển thị tên đối tác cụ thể (ADR XK-0006). Đợt B (B9): thêm tên điểm bàn giao tại bến. */
    async _hubsOf(rows){
        const ids = [...new Set(rows.map(r => r.hub).filter(Boolean))];
        if (!ids.length) return new Map();
        const rs = await this.pool.query('SELECT id, code, name, partner, station_name FROM kv_hub WHERE id = ANY($1)', [ids]);
        return new Map(rs.rows.map(h => [h.id, {code: h.code, name: h.name, partner: h.partner, station_name: h.station_name || null}]));
    }

    /**
     * Danh mục tài xế để chọn khi phân công — không đòi quyền của module transport.
     * type: 'xeca' (b5) | '3pl' (b3, chuyến giao) — chỉ trả đúng loại; bỏ trống = tất cả.
     */
    /**
     * Tài xế để chọn; [hub]: chỉ tài xế đối tác / chuyến của kho trung chuyển đó (SPEC §2c).
     * Người được gán hub (vận hành đối tác) chỉ thấy tài xế đối tác / chuyến của hub mình — không thấy tài xế XECA hay đối tác khác.
     */
    async drivers(type, hub){
        const myHubs = await hubsOfParty(this.pool, this.user && this.user.party_id);
        if (myHubs.length){
            if (!HUB_TYPES.includes(type)) return [];
            const h = hub || (myHubs.length === 1 ? myHubs[0] : null);
            if (!h || !myHubs.includes(h)) return [];
            return listDrivers(this.pool, type, h);
        }
        return listDrivers(this.pool, type || null, hub || null);
    }

    /**
     * Khai số điện thoại tài xế đối tác (người nhận tại bến, ycbs03.4) — lưu hồ sơ res_party.mobile, cập nhật đơn đang chờ.
     * Lịch sử: sys.log ghi ai khai, lúc nào, số trước / sau ĐÃ CHE (không ghi số vào nhật ký).
     */
    async set_driver_phone(party, phone){
        const granted = transition.grantedFn(this.db, this.user);
        const who = {isAdmin: !!this.db.app.auth.user_can(this.user, auth.MANAGE.id),
            isPartnerOps: !!granted('kv_b03_confirm'), partyId: this.user && this.user.party_id};
        const r = await stationReceiver.declarePhone(this.pool, who, party, phone);
        await this.db.log(this.user && this.user.username, 'Khai số điện thoại tài xế đối tác', 'kv.driver.phone', r.log);
        return {party: r.party, name: r.name, phone: r.phone, updated_requests: r.updated_requests};
    }

    async act(id, action, input, ctx){
        if (typeof id !== 'string' || typeof action !== 'string'){
            throw new KvError(CODES.VALIDATION, 'Cần [id, action, input, ctx]');
        }
        return transition.act(this.db, this.user, id, action, input || {}, ctx || {});
    }

    async ingest(envelope){
        return ingest(this.db, this.user, envelope);
    }

    // Không cho ghi trực tiếp: dữ liệu nguồn vào qua ingest(), trạng thái qua act().
    async write(){
        throw new Error('kv.request không ghi trực tiếp — dùng ingest() hoặc act()');
    }
}

module.exports = withSchema(KvRequest);

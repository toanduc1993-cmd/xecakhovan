const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const sm = require('../lib/state-machine');
const access = require('../lib/access');
const {markSeen, markOpsRead} = require('../lib/reminders');
const transition = require('../lib/transition');
const {ingest} = require('../lib/ingest');
const {KvError, CODES} = require('../lib/errors');
const {normalizeDates} = require('../lib/dates');
const {listDrivers, HUB_TYPES} = require('../lib/drivers');
const {hubsOfParty} = require('../lib/hubs');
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
            drivers: auth.VIEW.id,
            me: auth.VIEW.id,
            my_jobs: auth.DRIVER.id,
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
        for (const r of rows){
            r.status_text = sm.STATUS_TEXT[r.status] || r.status;
            normalizeDates(r, ['requested_date']);
            if (r.hub !== undefined) r.hub_info = hubOf.get(r.hub) || null;
        }
        return rows;
    }

    /**
     * Dữ liệu in "Tờ khai gửi hàng hóa" (SPEC §6.4, danh mục mẫu in xk.printable.tokhai): bản chụp tại b9.
     * Đi qua search() nên giữ phạm vi truy cập (access.js).
     */
    async _read_for_print(domains){
        const rows = await this.search(domains);
        return rows.map(r => {
            const tk = r.meta && r.meta.tokhai;
            if (!tk) throw new KvError(CODES.VALIDATION, `${r.code} chưa có tờ khai gửi hàng (sinh khi đối tác nhận tại bến — b9)`);
            return Object.assign({id: r.id, code: tk.no}, tk);
        });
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
        const hasAny = role => (access.PERMS_BY_ROLE[role] || []).some(can);
        const roles = access.assignedRoles(this.user, req, trip ? trip.driver : null);
        const permOk = def => access.canAct(def, can, roles);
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
        if (req.meta && req.meta.handover && !can(auth.KV_B08_REQUEST_HANDOVER.id) && !can(auth.KV_B05_ASSIGN_HN.id)){
            req.meta = Object.assign({}, req.meta, {handover: Object.assign({}, req.meta.handover, {code: undefined})});
        }
        // Tên tài xế đang gán trên yêu cầu — màn chi tiết không phải tải cả danh sách tài xế (SPEC §2c).
        const assigned = [req.hn_driver, req.sn_driver, trip && trip.driver].filter(Boolean);
        const driver_names = assigned.length ? Object.fromEntries((await this.pool.query(
            'SELECT id, name FROM res_party WHERE id = ANY($1::int[])', [assigned])).rows.map(r => [r.id, r.name])) : {};
        return {
            request: req, lines, checkpoints, trip, roles, notices, driver_names,
            hub: (await this._hubsOf([req])).get(req.hub) || null,
            actions: sm.availableActions(req, null, permOk),
            // App tài xế chỉ hiện nút của các bước tài xế (server là nguồn duy nhất quyết định).
            driver_actions: sm.availableActions(req, access.DRIVER_ROLES, permOk),
        };
    }

    /** Hồ sơ người đăng nhập cho app/web (SPEC app tài xế B1). */
    async me(){
        const u = this.user || {};
        const can = perm => this.db.app.auth.user_can(u, perm);
        const hasAny = role => (access.PERMS_BY_ROLE[role] || []).some(can);
        const party = u.party_id ? (await this.pool.query('SELECT name FROM res_party WHERE id = $1', [u.party_id])).rows[0] : null;
        return {
            username: u.username, name: (party && party.name) || u.name || u.username, party_id: u.party_id || null,
            is_driver: !!(u.party_id && can(auth.DRIVER.id) && (hasAny(sm.ROLE.DRV_HN) || hasAny(sm.ROLE.DRV_SN))),
            // Loại tài xế suy từ quyền bước (ADR XK-0009): có bước của tài xế XECA / tài xế đối tác.
            driver_types: [hasAny(sm.ROLE.DRV_HN) && 'xeca', hasAny(sm.ROLE.DRV_SN) && '3pl'].filter(Boolean),
            is_ops: hasAny(sm.ROLE.OPS3) || hasAny(sm.ROLE.OPSX) || can(auth.VIEW_ALL.id) || can(auth.MANAGE.id),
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
        const can = perm => this.db.app.auth.user_can(u, perm);
        const hubOf = await this._hubsOf(rows);
        return rows.map(r => {
            normalizeDates(r, ['requested_date']);
            const roles = access.assignedRoles(u, r, r.trip ? tripDriver.get(r.trip) : null);
            return {
                id: r.id, code: r.code, leg: r.leg, status: r.status, status_text: sm.STATUS_TEXT[r.status] || r.status,
                pickup: r.pickup, drop_point: r.drop_point, requested_date: r.requested_date,
                pickup_time: r.pickup_time, hn_arrive_time: r.hn_arrive_time, trip: r.trip, total_weight: r.total_weight,
                my_roles: roles, actions: sm.availableActions(r, access.DRIVER_ROLES, def => access.canAct(def, can, roles)), updated_at: r.updated_at,
                hub: hubOf.get(r.hub) || null,
            };
        });
    }

    /** Kho trung chuyển (mã, tên, đối tác) của các yêu cầu — hiển thị tên đối tác cụ thể (ADR XK-0006). */
    async _hubsOf(rows){
        const ids = [...new Set(rows.map(r => r.hub).filter(Boolean))];
        if (!ids.length) return new Map();
        const rs = await this.pool.query('SELECT id, code, name, partner FROM kv_hub WHERE id = ANY($1)', [ids]);
        return new Map(rs.rows.map(h => [h.id, {code: h.code, name: h.name, partner: h.partner}]));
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

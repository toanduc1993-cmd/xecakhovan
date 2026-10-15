const crypto = require('crypto');
const moment = require('moment');
const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const {normalizeDates} = require('../lib/dates');
const {driverHasType} = require('../lib/drivers');
const {hubsOfParty} = require('../lib/hubs');
const required = true;

const TRIP_STATUS = {DRAFT: 'draft', CLOSED: 'closed'};

/**
 * kv.trip — chuyến giao bưu điện (URD b16): gom yêu cầu chặng 2 cùng ngày giao, cùng hướng.
 * Gán yêu cầu vào chuyến đi qua kv.request.act(id, 'assign_trip') để giữ state machine.
 */
class KvTrip extends Model {
    constructor(db){
        super('kv_trip', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            code: {datatype: 'VARCHAR(30)', required, unique: true, label: 'Mã chuyến'},
            delivery_date: {datatype: DATATYPES.DATE, required, label: 'Ngày giao'},
            driver: {datatype: DATATYPES.INTEGER, required, label: 'Tài xế', relationship: {model: 'res.party'}},
            vehicle: {datatype: DATATYPES.INTEGER, label: 'Xe', relationship: {model: 'tp.vehicle'}},
            // Kho trung chuyển của chuyến (SPEC §2c) — cách ly đối tác; null = chuyến cũ trước khi có cột này.
            hub: {datatype: 'UUID', label: 'Kho trung chuyển', relationship: {model: 'kv.hub'}},
            capacity_kg: {datatype: DATATYPES.DECIMAL_3, label: 'Tải trọng (kg)'},
            status: {datatype: 'VARCHAR(10)', required, default: "'draft'", label: 'Trạng thái'},
            note: {datatype: DATATYPES.STRING, label: 'Ghi chú'},
        }, db);
        this.statuses = TRIP_STATUS;
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE_TRIP.id,
            close: auth.MANAGE_TRIP.id,
            vehicles: auth.MANAGE_TRIP.id,
            get_fields: true,
        };
    }

    _can(perm){
        return this.db.app.auth.user_can(this.user, perm);
    }

    /** Kho trung chuyển của người đang đăng nhập (SPEC §2c); rỗng = không bị giới hạn theo hub. */
    async _myHubs(){
        return hubsOfParty(this.pool, this.user && this.user.party_id);
    }

    async search(domains = [], options = {}){
        // Người gom/quản lý chuyến (b16) thấy mọi chuyến như trước; tài xế chỉ thấy chuyến của mình.
        const seeAll = this._can(auth.VIEW_ALL.id) || this._can(auth.MANAGE_TRIP.id);
        if (!seeAll){
            domains = domains.concat([['kv_trip.driver', '=', (this.user && this.user.party_id) || -1]]);
        }
        // Người của đối tác chỉ thấy chuyến của kho trung chuyển mình (SPEC §2c).
        const myHubs = await this._myHubs();
        if (myHubs.length) domains = domains.concat([['kv_trip.hub', 'IN', myHubs]]);
        const rows = await super.search(domains, options);
        return rows.map(r => normalizeDates(r, ['delivery_date']));
    }

    /** Tạo/sửa chuyến (chỉ khi draft). Tải trọng mặc định lấy từ xe. */
    async write(args){
        const data = Object.assign({}, args);
        delete data.status;
        const myHubs = await this._myHubs();
        let cur = null;
        if (data.id){
            cur = (await this.pool.query('SELECT status, hub FROM kv_trip WHERE id = $1', [data.id])).rows[0];
            if (!cur || (myHubs.length && !myHubs.includes(cur.hub))) throw new KvError(CODES.NOT_FOUND);
            if (cur.status !== TRIP_STATUS.DRAFT) throw new KvError(CODES.LOCKED, 'Chuyến đã chốt');
        }
        // Kho trung chuyển của chuyến (SPEC §2c): người có gán hub chỉ tạo/sửa trong hub của mình; gán 1 hub thì tự điền.
        if (data.hub === '') data.hub = null;
        if (!cur && data.hub == null && myHubs.length === 1) data.hub = myHubs[0];
        if (myHubs.length && data.hub !== undefined && !myHubs.includes(data.hub)){
            throw new KvError(CODES.VALIDATION, 'Chọn kho trung chuyển của bạn cho chuyến');
        }
        if (cur && data.hub !== undefined && data.hub !== cur.hub){
            const n = await this.pool.query('SELECT 1 FROM kv_request WHERE trip = $1 LIMIT 1', [data.id]);
            if (n.rowCount) throw new KvError(CODES.VALIDATION, 'Chuyến đã có yêu cầu — không đổi kho trung chuyển được');
        }
        if (!cur && !data.driver) throw new KvError(CODES.VALIDATION, 'Chọn tài xế cho chuyến');
        if (!cur && !data.delivery_date) throw new KvError(CODES.VALIDATION, 'Chọn ngày giao cho chuyến');
        const hub = data.hub !== undefined ? data.hub : (cur && cur.hub);
        if (data.driver !== undefined && !(await driverHasType(this.pool, data.driver, 'trip', hub))){
            throw new KvError(CODES.VALIDATION, 'Tài xế chuyến giao phải có quyền "b17 · Xuất kho trung chuyển" và thuộc kho trung chuyển của chuyến');
        }
        if (data.vehicle && (data.capacity_kg === undefined || data.capacity_kg === null || data.capacity_kg === '')){
            const v = await this.pool.query('SELECT weight_capacity FROM tp_vehicle WHERE id = $1', [data.vehicle]);
            if (v.rowCount) data.capacity_kg = v.rows[0].weight_capacity;
        }
        if (data.id){
            delete data.code;
            return this._write(data);
        }
        const seq = (await this.pool.query("SELECT nextval('kv_trip_code_seq') AS n")).rows[0].n;
        data.id = crypto.randomUUID();
        data.code = `KVT-${moment(data.delivery_date).format('YYMMDD')}-${String(seq).padStart(4, '0')}`;
        data.status = TRIP_STATUS.DRAFT;
        data._insert = true;
        const rs = await this._write(data);
        // Trả rõ id + mã để màn chi tiết yêu cầu (b16) chọn và báo chuyến vừa tạo.
        return Object.assign({}, rs, {id: data.id, code: data.code, hub: data.hub || null, status: data.status});
    }

    /** Danh mục xe (tp.vehicle) để chọn khi tạo chuyến. */
    async vehicles(){
        const rs = await this.pool.query(
            'SELECT id, name, license_plate, weight_capacity FROM tp_vehicle ORDER BY name LIMIT 500');
        return rs.rows;
    }

    /** Chốt chuyến: không thêm yêu cầu được nữa. */
    async close(id){
        const myHubs = await this._myHubs();
        const rs = await this.pool.query(
            `UPDATE kv_trip SET status = 'closed', updated_at = NOW() WHERE id = $1 AND status = 'draft'
             AND ($2::uuid[] IS NULL OR hub = ANY($2::uuid[])) RETURNING id`, [id, myHubs.length ? myHubs : null]);
        if (rs.rowCount === 0) throw new KvError(CODES.INVALID_TRANSITION, 'Chuyến không ở trạng thái nháp');
        return {id, status: TRIP_STATUS.CLOSED};
    }
}

KvTrip.STATUS = TRIP_STATUS;
module.exports = withSchema(KvTrip);

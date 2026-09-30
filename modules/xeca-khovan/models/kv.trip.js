const crypto = require('crypto');
const moment = require('moment');
const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const {normalizeDates} = require('../lib/dates');
const {driverHasType} = require('../lib/drivers');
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
            capacity_kg: {datatype: DATATYPES.DECIMAL_3, label: 'Tải trọng (kg)'},
            status: {datatype: 'VARCHAR(10)', required, default: "'draft'", label: 'Trạng thái'},
            note: {datatype: DATATYPES.STRING, label: 'Ghi chú'},
        }, db);
        this.statuses = TRIP_STATUS;
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.OPS_3PL.id,
            close: auth.OPS_3PL.id,
            vehicles: auth.OPS_3PL.id,
            get_fields: true,
        };
    }

    _can(perm){
        return this.db.app.auth.user_can(this.user, perm);
    }

    async search(domains = [], options = {}){
        const seeAll = this._can(auth.MANAGE.id) || this._can(auth.OPS_3PL.id) || this._can(auth.OPS_XECA.id);
        if (!seeAll){
            domains = domains.concat([['kv_trip.driver', '=', (this.user && this.user.party_id) || -1]]);
        }
        const rows = await super.search(domains, options);
        return rows.map(r => normalizeDates(r, ['delivery_date']));
    }

    /** Tạo/sửa chuyến (chỉ khi draft). Tải trọng mặc định lấy từ xe. */
    async write(args){
        const data = Object.assign({}, args);
        delete data.status;
        if (data.driver !== undefined && !(await driverHasType(this.pool, data.driver, '3pl'))){
            throw new KvError(CODES.VALIDATION, 'Tài xế chuyến giao phải là Tài xế Sao Nghệ (role "XECA - Tài xế Sao Nghệ")');
        }
        if (data.vehicle && (data.capacity_kg === undefined || data.capacity_kg === null || data.capacity_kg === '')){
            const v = await this.pool.query('SELECT weight_capacity FROM tp_vehicle WHERE id = $1', [data.vehicle]);
            if (v.rowCount) data.capacity_kg = v.rows[0].weight_capacity;
        }
        if (data.id){
            const cur = await this.pool.query('SELECT status FROM kv_trip WHERE id = $1', [data.id]);
            if (cur.rowCount === 0) throw new KvError(CODES.NOT_FOUND);
            if (cur.rows[0].status !== TRIP_STATUS.DRAFT) throw new KvError(CODES.LOCKED, 'Chuyến đã chốt');
            delete data.code;
            return this._write(data);
        }
        const seq = (await this.pool.query("SELECT nextval('kv_trip_code_seq') AS n")).rows[0].n;
        data.id = crypto.randomUUID();
        data.code = `KVT-${moment(data.delivery_date).format('YYMMDD')}-${String(seq).padStart(4, '0')}`;
        data.status = TRIP_STATUS.DRAFT;
        data._insert = true;
        return this._write(data);
    }

    /** Danh mục xe (tp.vehicle) để chọn khi tạo chuyến. */
    async vehicles(){
        const rs = await this.pool.query(
            'SELECT id, name, license_plate, weight_capacity FROM tp_vehicle ORDER BY name LIMIT 500');
        return rs.rows;
    }

    /** Chốt chuyến: không thêm yêu cầu được nữa. */
    async close(id){
        const rs = await this.pool.query(
            "UPDATE kv_trip SET status = 'closed', updated_at = NOW() WHERE id = $1 AND status = 'draft' RETURNING id", [id]);
        if (rs.rowCount === 0) throw new KvError(CODES.INVALID_TRANSITION, 'Chuyến không ở trạng thái nháp');
        return {id, status: TRIP_STATUS.CLOSED};
    }
}

KvTrip.STATUS = TRIP_STATUS;
module.exports = withSchema(KvTrip);

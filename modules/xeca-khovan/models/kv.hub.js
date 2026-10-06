const crypto = require('crypto');
const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const required = true;

/** Trường vận hành XECA nhập trên web (ingest không ghi đè). code/name/partner/address/lat/lng do Lilog gửi. */
const EDITABLE = ['station_name', 'station_lat', 'station_lng', 'radius_m', 'receiver_name', 'receiver_address',
    'receiver_id_no', 'receiver_phone', 'carrier_name', 'carrier_address', 'carrier_phone', 'route', 'active'];

/**
 * kv.hub — kho trung chuyển của đối tác (Sao Nghệ, Văn Minh…) — ADR XK-0006, SPEC §2b.
 * Ingest tạo/cập nhật theo payload.hub (lib/hubs.js); vận hành bổ sung điểm bàn giao tại bến, bán kính geofence,
 * thông tin tờ khai gửi hàng.
 */
class KvHub extends Model {
    constructor(db){
        super('kv_hub', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            code: {datatype: 'VARCHAR(50)', required, unique: true, label: 'Mã kho (Lilog)'},
            name: {datatype: DATATYPES.STRING, required, label: 'Tên kho'},
            partner: {datatype: DATATYPES.SHORT_STRING, label: 'Đối tác'},
            address: {datatype: DATATYPES.STRING_LONG, label: 'Địa chỉ'},
            lat: {datatype: 'NUMERIC(10,7)', label: 'Vĩ độ kho'},
            lng: {datatype: 'NUMERIC(10,7)', label: 'Kinh độ kho'},
            station_name: {datatype: DATATYPES.STRING, label: 'Điểm bàn giao tại bến'},
            station_lat: {datatype: 'NUMERIC(10,7)', label: 'Vĩ độ điểm bàn giao'},
            station_lng: {datatype: 'NUMERIC(10,7)', label: 'Kinh độ điểm bàn giao'},
            radius_m: {datatype: DATATYPES.INTEGER, label: 'Bán kính geofence (m)'},
            receiver_name: {datatype: DATATYPES.STRING, label: 'Tờ khai — người nhận'},
            receiver_address: {datatype: DATATYPES.STRING_LONG, label: 'Tờ khai — địa chỉ người nhận'},
            receiver_id_no: {datatype: DATATYPES.SHORT_STRING, label: 'Tờ khai — số định danh / MST người nhận'},
            receiver_phone: {datatype: DATATYPES.SHORT_STRING, label: 'Tờ khai — SĐT người nhận'},
            carrier_name: {datatype: DATATYPES.STRING, label: 'Tờ khai — đơn vị vận tải'},
            carrier_address: {datatype: DATATYPES.STRING_LONG, label: 'Tờ khai — địa chỉ đơn vị vận tải'},
            carrier_phone: {datatype: DATATYPES.SHORT_STRING, label: 'Tờ khai — SĐT đơn vị vận tải'},
            route: {datatype: DATATYPES.STRING, label: 'Tờ khai — tuyến'},
            active: {datatype: DATATYPES.BOOLEAN, required, default: 'true', label: 'Hoạt động'},
        }, db);
    }

    permissions(){
        return {read: auth.VIEW.id, write: auth.MANAGE.id};
    }

    /** Sửa trường vận hành của hub có sẵn; tạo tay (trước khi Lilog gửi) cần code + name. */
    async write(data, options){
        const d = {};
        for (const k of EDITABLE) if (data[k] !== undefined) d[k] = data[k] === '' ? null : data[k];
        for (const k of ['station_lat', 'station_lng']){
            if (d[k] != null && !Number.isFinite(Number(d[k]))) throw new KvError(CODES.VALIDATION, `${k} không hợp lệ`);
        }
        if (d.radius_m != null && !(Number(d.radius_m) > 0)) throw new KvError(CODES.VALIDATION, 'Bán kính phải > 0');
        if (data.id){
            d.id = data.id;
        } else {
            if (!data.code || !data.name) throw new KvError(CODES.VALIDATION, 'Hub mới cần mã kho (trùng mã kho Lilog) và tên');
            Object.assign(d, {id: crypto.randomUUID(), code: String(data.code).trim(), name: data.name, partner: data.partner || null});
        }
        return super.write(d, options);
    }
}

KvHub.EDITABLE = EDITABLE;
module.exports = withSchema(KvHub);

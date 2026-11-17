const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const required = true;

/**
 * kv.checkpoint — mốc ghi nhận theo bước (URD b1..b20). APPEND-ONLY: chỉ được ghi bởi
 * lib/transition.js trong transaction chuyển trạng thái. Không có quyền API ghi/xoá.
 */
class KvCheckpoint extends Model {
    constructor(db){
        super('kv_checkpoint', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            request: {datatype: 'UUID', required, label: 'Yêu cầu', relationship: {model: 'kv.request', ondelete: 'CASCADE'}},
            step: {datatype: DATATYPES.SMALLINT, required, label: 'Bước'},
            action: {datatype: DATATYPES.SHORT_STRING, required, label: 'Thao tác'},
            from_status: {datatype: DATATYPES.SHORT_STRING, label: 'Từ trạng thái'},
            to_status: {datatype: DATATYPES.SHORT_STRING, label: 'Sang trạng thái'},
            actor: {datatype: DATATYPES.SHORT_STRING, required, label: 'Người thực hiện'},
            actor_party: {datatype: DATATYPES.INTEGER, label: 'Party'},
            client_time: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm thiết bị'},
            server_time: {datatype: DATATYPES.TIMESTAMPTZ, required, default: 'NOW()', label: 'Thời điểm máy chủ'},
            late_sync: {datatype: DATATYPES.BOOLEAN, required, default: 'false', label: 'Đồng bộ trễ'},
            lat: {datatype: 'NUMERIC(9,6)', label: 'Vĩ độ'},
            lng: {datatype: 'NUMERIC(9,6)', label: 'Kinh độ'},
            device: {datatype: 'VARCHAR(100)', label: 'Thiết bị'},
            photos: {datatype: DATATYPES.JSONB, label: 'Ảnh'},
            notes: {datatype: DATATYPES.TEXT, label: 'Ghi chú'},
            reason: {datatype: DATATYPES.STRING, label: 'Lý do'},
            confirm_method: {datatype: 'VARCHAR(20)', label: 'Cách xác nhận'},
            confirm_by: {datatype: DATATYPES.STRING, label: 'Người xác nhận'},
            op_id: {datatype: 'VARCHAR(100)', unique: true, label: 'Mã thao tác (idempotency)'},
            // YCBS-01 §12.1: lệch đồng hồ máy so với máy chủ khi đồng bộ; > 5 phút thì dùng giờ máy chủ và gắn cờ.
            clock_skew_ms: {datatype: DATATYPES.INTEGER, label: 'Lệch đồng hồ máy (ms)'},
            clock_flag: {datatype: DATATYPES.BOOLEAN, default: 'false', label: 'Đồng hồ máy lệch'},
            meta: {datatype: DATATYPES.JSONB, label: 'Meta'},
        }, db);
    }

    permissions(){
        return {};
    }
}

module.exports = withSchema(KvCheckpoint);

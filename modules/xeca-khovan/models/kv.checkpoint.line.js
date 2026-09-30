const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const required = true;

/** kv.checkpoint.line — số thực tế theo dòng tại một mốc. APPEND-ONLY như kv.checkpoint. */
class KvCheckpointLine extends Model {
    constructor(db){
        super('kv_checkpoint_line', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            checkpoint: {datatype: 'UUID', required, label: 'Mốc', relationship: {model: 'kv.checkpoint', ondelete: 'CASCADE'}},
            request_line: {datatype: 'UUID', required, label: 'Dòng', relationship: {model: 'kv.request.line', ondelete: 'CASCADE'}},
            qty: {datatype: DATATYPES.DECIMAL_3, required, label: 'Số thực tế'},
            reason: {datatype: DATATYPES.STRING, label: 'Lý do chênh lệch'},
            lot: {datatype: DATATYPES.SHORT_STRING, label: 'Lô'},
            expired_date: {datatype: DATATYPES.DATE, label: 'Hạn dùng'},
            mfg_date: {datatype: DATATYPES.DATE, label: 'Ngày sản xuất'},
        }, db);
    }

    permissions(){
        return {};
    }
}

module.exports = withSchema(KvCheckpointLine);

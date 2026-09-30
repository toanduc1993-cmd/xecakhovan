const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {normalizeDates} = require('../lib/dates');
const required = true;

/**
 * kv.request.line — dòng hàng của yêu cầu vận chuyển. BẢN SAO CHỈ ĐỌC từ Lilog BTCOM (ADR XK-0002):
 * chỉ ghi khi ingest từ nguồn, không có API sửa.
 */
class KvRequestLine extends Model {
    constructor(db){
        super('kv_request_line', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            request: {datatype: 'UUID', required, label: 'Yêu cầu', relationship: {model: 'kv.request', ondelete: 'CASCADE'}},
            source_line_id: {datatype: DATATYPES.SHORT_STRING, label: 'Dòng nguồn'},
            product_code: {datatype: DATATYPES.SHORT_STRING, required, label: 'Mã hàng'},
            product_name: {datatype: DATATYPES.STRING, required, label: 'Tên hàng'},
            unit: {datatype: DATATYPES.SHORT_STRING, label: 'Đơn vị'},
            qty: {datatype: DATATYPES.DECIMAL_3, required, label: 'Số lượng'},
            weight: {datatype: DATATYPES.DECIMAL_3, label: 'Khối lượng (kg)'},
            lot: {datatype: DATATYPES.SHORT_STRING, label: 'Lô'},
            expired_date: {datatype: DATATYPES.DATE, label: 'Hạn dùng'},
            sort_order: {datatype: DATATYPES.INTEGER, label: 'Thứ tự'},
        }, db);
    }

    permissions(){
        return {read: auth.VIEW.id};
    }

    // Lọc theo quyền đi qua kv.request (dòng chỉ đọc kèm yêu cầu mà người dùng được xem).
    async search(domains, options){
        const Request = this.db.getModel('kv.request', this.context);
        const ids = domains.filter(d => Array.isArray(d) && /(^|\.)request$/.test(d[0]) && d[1] === '=').map(d => d[2]);
        if (ids.length !== 1){
            throw new Error('Phải lọc theo đúng một yêu cầu (request = id)');
        }
        await Request.get_visible(ids[0]);
        const rows = await super.search(domains, Object.assign({orderBy: ['sort_order', 'ASC']}, options));
        return rows.map(r => normalizeDates(r, ['expired_date']));
    }
}

module.exports = withSchema(KvRequestLine);

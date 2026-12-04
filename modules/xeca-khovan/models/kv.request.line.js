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
            // YCBS-01 (SPEC-ycbs01 §3.1). Chặng 1: dòng đơn được thay bằng dòng theo lô khi Lilog báo xuất kho (T2).
            unit_weight: {datatype: DATATYPES.DECIMAL_3, label: 'kg/đơn vị lúc phát hành'},
            unit_price: {datatype: 'NUMERIC(15,2)', label: 'Đơn giá bán (phiếu OUT)'},
            pack_size: {datatype: DATATYPES.DECIMAL_3, label: 'Quy cách (đơn vị/thùng)'},
            // YCBS-03 Gói C: số kiện của Lilog (wh_inventory_line.qty_box), lưu nguyên — XECA không tự tính. box_group: mã dòng phiếu Lilog
            // (chặng 2 một dòng phiếu giữ nhiều lô: các dòng lô cùng box_group, số kiện tính một lần).
            qty_box: {datatype: 'NUMERIC(15,4)', label: 'Số kiện (Lilog)'},
            box_group: {datatype: DATATYPES.SHORT_STRING, label: 'Dòng phiếu Lilog (nhóm số kiện)'},
            // YCBS-03 đợt 3 (Phần 2, việc 12 — C4): 'package' = gói integ-XECA tính từ quy cách vì Lilog để trống (hiện "gói tính");
            // trống / 'lilog' = số của Lilog. Gói 2.2.0 trở lên, chỉ khi bật integ.xeca.packs_from_packaging.
            qty_box_source: {datatype: DATATYPES.SHORT_STRING, label: 'Nguồn số kiện'},
            missing_expiry: {datatype: DATATYPES.BOOLEAN, default: 'false', label: 'Thiếu hạn dùng'},
            stock_in_status: {datatype: 'VARCHAR(20)', label: 'Kết quả nhập kho b12'},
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
        // Đơn giá bán (phiếu OUT) in trên phiếu xuất kho PX do vận hành đối tác in (YCBS-01 §7.2) — chỉ ẩn với tài xế.
        const can = p => this.db.app.auth.user_can(this.user, p);
        const seePrice = !can(auth.DRIVER.id) || can(auth.VIEW_ALL.id);
        return rows.map(r => {
            if (!seePrice) delete r.unit_price;
            return normalizeDates(r, ['expired_date']);
        });
    }
}

module.exports = withSchema(KvRequestLine);

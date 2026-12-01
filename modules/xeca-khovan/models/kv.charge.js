const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const required = true;

/**
 * kv.charge — lượt tính phí (YCBS-01 §6.3, SPEC-ycbs01 §7.3; cách tính từ 01/12/2026: SPEC-ycbs03-goi-B §2.7).
 * Ghi trong transaction của b12 (nhập kho trung chuyển — lượt chính) và b18 (giao lại từ lần 2, trả về kho — lượt phụ) qua
 * lib/billing.js, hoặc dòng điều chỉnh do Đối soát ghi. Chỉ thêm, không sửa: vô hiệu = thêm dòng kind 'void' (cột voids).
 */
class KvCharge extends Model {
    constructor(db){
        super('kv_charge', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            request: {datatype: 'UUID', label: 'Yêu cầu', relationship: {model: 'kv.request', ondelete: 'SET NULL'}},
            kind: {datatype: 'VARCHAR(20)', required, label: 'Loại lượt'},
            attempt_no: {datatype: DATATYPES.SMALLINT, label: 'Lượt giao thứ'},
            occurred_at: {datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Phát sinh lúc'},
            owner: {datatype: DATATYPES.INTEGER, label: 'Chủ hàng'},
            partner: {datatype: DATATYPES.SHORT_STRING, label: 'Đối tác'},
            weight_kg: {datatype: 'NUMERIC(13,1)', required, label: 'Khối lượng tính (kg)'},
            btcom_price: {datatype: 'NUMERIC(15,2)', label: 'Đơn giá BTCOM → XECA'},
            btcom_amount: {datatype: 'NUMERIC(15,2)', label: 'Tiền BTCOM → XECA'},
            partner_price: {datatype: 'NUMERIC(15,2)', label: 'Đơn giá XECA → đối tác'},
            partner_amount: {datatype: 'NUMERIC(15,2)', label: 'Tiền XECA → đối tác'},
            period: {datatype: 'VARCHAR(7)', required, label: 'Kỳ (YYYY-MM)'},
            note: {datatype: DATATYPES.STRING, label: 'Ghi chú'},
            // YCBS-03 gói B: dòng kind = 'void' trỏ tới lượt bị vô hiệu (chỉ thêm, không sửa dòng cũ).
            voids: {datatype: 'UUID', label: 'Vô hiệu lượt phí'},
            created_by: {datatype: DATATYPES.SHORT_STRING, label: 'Người ghi'},
        }, db);
    }

    permissions(){
        return {read: auth.BILLING.id};
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'kv.charge chỉ ghi qua lib/billing.js');
    }
}

module.exports = withSchema(KvCharge);

const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class SaleOrderLine extends Model {
    constructor(db){
        super("sale_order_line", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            order_id: {datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: {model: 'sale.order', ondelete: "CASCADE"}},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: {model: 'product'}},
            quantity: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng'},
            price: {datatype: DATATYPES.FLOAT, required, label: 'Giá'},
            discount: {datatype: DATATYPES.FLOAT, label: 'Khuyến mãi', default: 0},
            discount_rate: {datatype: DATATYPES.SMALLINT, label: 'Khuyến mãi (%)', default: 0}, //from 0 - 10000
            vat: {datatype: DATATYPES.SMALLINT, label: 'VAT', default: 0}, //from 0 - 10000
            issued: {datatype: DATATYPES.FLOAT, label: 'Đã xuất', default: 0},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            unit: {datatype: DATATYPES.INTEGER, required, label: "Đơn vị tính", relationship: {model: 'res.unit'}},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
            delete: auth.DELETE_ORDER.id,
        }
    }
}

module.exports = SaleOrderLine;
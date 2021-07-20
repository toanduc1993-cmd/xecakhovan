const {Model, DATATYPES} = require('template-core').models;
const {moneyToText} = require('template-core').utils;
const moment = require('moment');
const auth = require('../auth');

class TpLine extends Model {
    constructor(db, order){
        super("tp_order_line", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            tporder: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: order || 'tp.order', ondelete: "CASCADE"}, label: 'Vận đơn'},
            quantity: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng'},
            price: {datatype: DATATYPES.FLOAT, label: 'Giá'},
            product: {datatype: DATATYPES.STRING_LONG, required: true, label: 'Sản phẩm'},
            product_code: {datatype: DATATYPES.SHORT_STRING, label: 'Mã Sản phẩm'},
            weight: {datatype: DATATYPES.FLOAT, label: 'Trọng lượng'},
            size_h: {datatype: DATATYPES.FLOAT, label: 'Cao'},
            size_w: {datatype: DATATYPES.FLOAT, label: 'Rộng'},
            size_d: {datatype: DATATYPES.FLOAT, label: 'Sâu'},
        }, db);
    }
}

module.exports = TpLine;
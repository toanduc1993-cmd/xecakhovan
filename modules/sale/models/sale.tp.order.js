const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

/**
 * 
 * tìm kiếm dòng trùng
 * select tp_order, sale_order, count(*) from sale_tp_order_map group by tp_order, sale_order having count(*) > 1;
 * 
 * xoá dòng trùng
 * delete from sale_tp_order_map a using sale_tp_order_map b where a.id > b.id and a.tp_order = b.tp_order and a.sale_order= b.sale_order;
 * 
 * create unique index idx_sale_tp_order_map_uniq on sale_tp_order_map(tp_order, sale_order) 
 */

class SaleTpOrder extends Model {
    constructor(db){
        super("sale_tp_order_map", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            tp_order: {datatype: DATATYPES.INTEGER, required, label: 'Vận đơn', relationship: {model: 'tp.order', ondelete: "CASCADE"}},
            sale_order: {datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: {model: 'sale.order', ondelete: "CASCADE"}},
        }, db);
        this._unique = ['tp_order', 'sale_order'];
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER
        }
    }
}

module.exports = SaleTpOrder;
const Model = require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const moment = require('moment');
const auth = require('../auth');

/**
 * Link vận đơn và phiếu xuất/nhập
 */
class TpOrderWh extends Model {
    constructor(db){
        super("tp_order_wh", {
            torder_line: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'tp.order.line', ondelete: "CASCADE"}, label: 'Line Vận đơn'},
            inventory_line: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'wh.inventory.line', ondelete: "CASCADE"}, label: 'Line xuất nhập kho'},
            quantity: {datatype: DATATYPES.FLOAT, label: 'Số lượng'},
        }, db);
    }
}

module.exports = TpOrderWh;
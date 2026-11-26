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

    // Bắt buộc có: common.execute (check_join, từ 11/2023) đọc permissions().read của MỌI model được
    // join. Thiếu hàm này thì base trả undefined -> "Cannot read properties of undefined (reading 'read')"
    // ở hộp thoại "Thêm từ phiếu xuất/nhập" của vận đơn (join wh.inventory.line -> tp.order.wh).
    permissions(){
        return {
            read: auth.VIEW.id,
        }
    }
}

module.exports = TpOrderWh;
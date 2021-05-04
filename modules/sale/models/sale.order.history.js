const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class SaleOrderHistory extends Model {
    constructor(db){
        super("sale_order_history", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            who: {datatype: DATATYPES.SHORT_STRING, required, label: "Username"},
            category: {datatype: DATATYPES.SHORT_STRING, required, label: "Nhóm"},
            action: {datatype: DATATYPES.STRING, required, label: "Hành động"},
            order_id: {datatype: DATATYPES.INTEGER, relationship: {model: 'sale.order', ondelete: "CASCADE"}},
            info: {datatype: DATATYPES.JSON, label: "Chi tiết"}
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
        }
    }
}

module.exports = SaleOrderHistory;
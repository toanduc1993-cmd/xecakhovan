const {Model, DATATYPES} = require('template-core').models;
const moment = require('moment');
const auth = require('../auth');

class TpOrderHistory extends Model {
    constructor(db){
        super("tp_order_history", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            who: {datatype: DATATYPES.SHORT_STRING, required: true, label: "Username"},
            category: {datatype: DATATYPES.SHORT_STRING, required: true, label: "Nhóm"},
            action: {datatype: DATATYPES.STRING, required: true, label: "Hành động"},
            tporder: {datatype: DATATYPES.INTEGER, relationship: {model: 'tp.order', ondelete: "CASCADE"}},
            info: {datatype: DATATYPES.JSON, label: "Chi tiết"}
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW.id
        }
    }
}

module.exports = TpOrderHistory;
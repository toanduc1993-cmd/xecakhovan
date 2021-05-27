const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class SaleReceivable extends Model {
    constructor(db){
        super("sale_receivable", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            category: {datatype: DATATYPES.SHORT_STRING, required, label: "Mã Thu Khác"},
            reason: {datatype: DATATYPES.STRING, required, label: "Loại thu"},
            order_id: {datatype: DATATYPES.INTEGER, relationship: {model: 'sale.order', ondelete: "CASCADE"}},
            amount: {datatype: DATATYPES.FLOAT, required, label: "Mức thu"},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
        }
    }

    categories(){
        const Enum = this.db.getModel('res.enum');
        return Enum.search([['category', '=', 'sale.receivables']]);
    }
}

module.exports = SaleReceivable;
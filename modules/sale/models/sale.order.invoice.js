const moment = require('moment');
const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const required = true;

class SaleOrderInvoice extends Model {
    constructor(db) {
        super("sale_order_invoice", {
            id: { pk: true, datatype: DATATYPES.INTEGER, label: 'ID', relationship: {model: 'sale.order'}},
            invoice_ref: {datatype: DATATYPES.STRING, required, label: "Invoice Ref"},
            status: {datatype: DATATYPES.INTEGER, required, label: "Status"},
            meta: { datatype: DATATYPES.JSONB, required, label: 'Meta'},
        }, db);
    }

    permissions() {
        return {
        }
    }
}

module.exports = SaleOrderInvoice;
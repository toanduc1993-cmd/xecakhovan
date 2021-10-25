const moment = require('moment');
const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const required = true;

class SalePromoCustomer extends Model {
    constructor(db) {
        super("sale_promo_customer", {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            promo: {datatype: DATATYPES.INTEGER, required, label: 'KM', relationship: {model: 'sale.promo', ondelete: 'CASCADE'}},
            customer: {datatype: DATATYPES.INTEGER, required, label: 'Khách hàng', relationship: {model: 'wh.customer', ondelete: 'CASCADE'}},
        }, db);
        this._unique = ['promo', 'customer'];
    }

    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.MANAGE.id,
            delete: auth.MANAGE.id,
        }
    }
}

module.exports = SalePromoCustomer;
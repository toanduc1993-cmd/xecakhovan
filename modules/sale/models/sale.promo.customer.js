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

    async _update(client, promo_id, customers){
        let current = await this.search([['promo', '=', promo_id]], {_client: client});
        for(let c of current){
            if (!customers.find(c1 => c1.id == c.customer)){
                await this.remove([['id', '=', c.id]], {_client: client});
            }
        }
        for(let c of customers){
            if (!current.find(c1 => c1.customer == c.id)){
                await this.write({customer: c.id, promo: promo_id}, {_client: client});
            }
        }
    }
}

module.exports = SalePromoCustomer;
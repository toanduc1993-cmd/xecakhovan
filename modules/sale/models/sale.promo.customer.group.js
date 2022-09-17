const moment = require('moment');
const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const required = true;

class SalePromoCustomerGroup extends Model {
    constructor(db) {
        super("sale_promo_customer_group", {
            promo: {pk: true,datatype: DATATYPES.INTEGER, required, label: 'KM', relationship: {model: 'sale.promo', ondelete: 'CASCADE'}},
            customer_group: {pk: true,datatype: DATATYPES.INTEGER, required, label: 'Nhóm Khách hàng', relationship: {model: 'sale.customer.group', ondelete: 'CASCADE'}},
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.MANAGE.id,
            delete: auth.MANAGE.id,
        }
    }

    async _update(client, promo_id, groups){
        let current = await this.search([['promo', '=', promo_id]], {_client: client});
        for(let c of current){
            if (!groups.find(c1 => c1.id == c.customer_group)){
                await this.remove([['promo', '=', promo_id], ['customer_group', '=', c.customer_group]], {_client: client});
            }
        }
        for(let c of groups){
            if (!current.find(c1 => c1.customer_group == c.id)){
                await this.write({customer_group: c.id, promo: promo_id}, {_client: client});
            }
        }
    }
}

module.exports = SalePromoCustomerGroup;
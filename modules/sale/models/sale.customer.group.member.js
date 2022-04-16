const moment = require('moment');
const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const required = true;

class SaleCustomerGroupMember extends Model {
    constructor(db) {
        super("sale_customer_group_member", {
            customer: { pk: true, datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: {model: 'wh.customer', ondelete: 'CASCADE'} },
            customer_group: { pk: true, datatype: DATATYPES.INTEGER, label: 'Nhóm', relationship: {model: 'sale.customer.group', ondelete: 'CASCADE'} },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CUST_MANAGE.id,
            delete: auth.CUST_MANAGE.id,
        }
    }

    async remove(domains, options){
        if (domains[0][0] == 'id'){
            let ids = domains[0][2];
            let rowCount = 0;
            try {
                for(let id of ids){
                    await super.remove([['customer', '=', id.customer], ['customer_group', '=', id.customer_group]]);
                    rowCount++;
                }    
            } catch (error) {
                
            }
            return {
                rowCount
            }
        }
        return super.remove(domains, options)
    }
}

module.exports = SaleCustomerGroupMember;
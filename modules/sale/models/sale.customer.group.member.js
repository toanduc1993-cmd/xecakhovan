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
}

module.exports = SaleCustomerGroupMember;
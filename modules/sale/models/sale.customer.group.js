const moment = require('moment');
const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const required = true;

class SaleCustomerGroup extends Model {
    constructor(db) {
        super("sale_customer_group", {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            code: { datatype: DATATYPES.STRING, required, label: 'Mã', unique: true},
            name: { datatype: DATATYPES.STRING, required, label: 'Tên'},
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.MANAGE.id,
            delete: auth.MANAGE.id,
        }
    }
}

module.exports = SaleCustomerGroup;
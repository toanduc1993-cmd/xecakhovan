const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class LiaLiabilities extends Model {
    constructor(db){
        super("vw_acc_customer", {
            amount: {datatype: DATATYPES.FLOAT, label: "Tổng bán"},
            customer: {datatype: DATATYPES.INTEGER, label: 'Khách hàng'}
        }, db);
    }
    _view_sql(){
        return `${this.tableName} AS
        SELECT 
        l.customer, SUM(l.amount-l.received) AS liabilities, SUM(returned_amount) AS returned_amount 
        FROM vw_acc_liabilities l
        WHERE l.amount <> l.received
        GROUP BY l.customer`;
    }
    async init(){
        return this.pool.query('CREATE OR REPLACE VIEW ' + this._view_sql());
    }

    async sync(){
        return this.pool.query('CREATE OR REPLACE VIEW ' + this._view_sql());
    }
    async _drop(){
        return this.pool.query('DROP VIEW IF EXISTS vw_acc_customer');
    }
    permissions(){
        return {
            read: auth.VIEW,
            get_current: auth.VIEW,
            liabilities: auth.VIEW,
            write: false,
        }
    }
    async liabilities(customer){
        let a = await this.first([['customer', '=', customer]]);
        const Payment = this.db.getModel('lia.customer.payment');
        let unused_payment = await Payment._search([['customer', '=', customer], ['value', '>', 0]], {
            groupBy: 'customer',
            orderBy: '',
        }, {select: 'SUM(value) as balance'});
        let balance = unused_payment[0].balance || 0;
        return {
            liabilities: a ? a.liabilities - a.returned_amount : 0,
            balance,
        }
    }
}

module.exports = LiaLiabilities;
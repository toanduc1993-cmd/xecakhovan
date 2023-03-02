const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class LiaLiabilities extends Model {
    constructor(db){
        super("vw_acc_customer", {
            amount: {datatype: DATATYPES.FLOAT, label: "Tổng bán"},
            customer: {datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: {model: 'wh.customer'}},
            owner: {datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
        }, db);
    }
    _view_sql(){
        return `${this.tableName} AS
        SELECT 
        l.customer, SUM(l.amount-l.received) AS liabilities, SUM(returned_amount) AS returned_amount, l.owner
        FROM vw_acc_liabilities l
        WHERE l.amount <> l.received
        GROUP BY l.customer, l.owner`;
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
    async liabilities(customer, owner){
        let a = await this.first([['customer', '=', customer], ['owner', '=', owner]]);
        const Payment = this.db.getModel('lia.customer.payment');
        let unused_payment = await Payment._search([
            ['customer', '=', customer], 
            ['owner', '=', owner], 
            ['value', '>', 0],
            ['deleted', '=', false],
        ], {
            groupBy: 'customer',
            orderBy: '',
        }, {select: 'SUM(value) as balance'});
        let balance = unused_payment[0].balance || 0;
        return {
            liabilities: a ? a.liabilities : 0,
            balance,
        }
    }

    async search(domains, options={}){
        const Storer = this.db.getModel('wh.storer');
        if (!options.joins){
            options.joins = [];
        }
        if (!domains){
            domains = [];
        }
        if (!Storer.can_user_view_all(this.user)){
            options.joins.push({to: 'wh.storer.user', as: 'owneruser', by: 'owner', column: 'storer'});
            domains.push(['owneruser.party', '=', this.user.party_id]);
        }
        return this._search(domains, options);
    }
}

module.exports = LiaLiabilities;
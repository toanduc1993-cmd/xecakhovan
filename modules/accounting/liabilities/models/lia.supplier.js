const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class LiaLiabilities extends Model {
    constructor(db){
        super("vw_acc_supplier", {
            amount: {datatype: DATATYPES.FLOAT, label: "Tổng bán"},
            supplier: {datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: {model: 'product.supplier'}},
            owner: {datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
        }, db);
    }
    _view_sql(){
        return `${this.tableName} AS
        SELECT 
        l.supplier, SUM(l.amount-l.received) AS liabilities, SUM(returned_amount) AS returned_amount, l.owner
        FROM vw_acc_supplier_liabilities l
        WHERE l.amount <> l.received
        GROUP BY l.supplier, l.owner`;
    }
    async init(){
        return this.pool.query('CREATE OR REPLACE VIEW ' + this._view_sql());
    }

    async sync(){
        return this.pool.query('CREATE OR REPLACE VIEW ' + this._view_sql());
    }
    async _drop(){
        return this.pool.query('DROP VIEW IF EXISTS ' + this.tableName);
    }
    permissions(){
        return {
            read: auth.VIEW,
            get_current: auth.VIEW,
            liabilities: auth.VIEW,
            write: false,
        }
    }
    async liabilities(supplier, owner){
        let a = await this.first([['supplier', '=', supplier], ['owner', '=', owner]]);
        const Payment = this.db.getModel('lia.supplier.payment');
        let unused_payment = await Payment._search([
            ['supplier', '=', supplier], 
            ['owner', '=', owner], 
            ['value', '>', 0],
            ['deleted', '=', false],
        ], {
            groupBy: 'supplier',
            orderBy: '',
        }, {select: 'SUM(value) as balance'});
        let balance = unused_payment[0].balance || 0;
        return {
            liabilities: a ? a.liabilities : 0,
            balance,
        }
    }

    async _search(domains, opts={}, extra){
        const ProductSupplier = this.db.getModel('product.supplier');
        if (!ProductSupplier.can_user_view_all(this.user)){
            if (!opts.joins) opts.joins = [];
            opts.joins.push({to: 'supplier.user', as: 'su', by: 'supplier', column: 'supplier'});
            domains.push(['su.user_id', '=', this.user.id]);
        }
        const Storer = this.db.getModel('wh.storer');
        if (!Storer.can_user_view_all(this.user)){
            if (!opts.joins) opts.joins = [];
            opts.joins.push({to: 'wh.storer.user', as: 'owneruser', by: 'owner', column: 'storer'});
            domains.push(['owneruser.party', '=', this.user.party_id]);
        }
        return super._search(domains, opts, extra);
    }
}

module.exports = LiaLiabilities;
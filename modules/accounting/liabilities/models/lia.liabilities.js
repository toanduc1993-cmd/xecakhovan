const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class LiaLiabilities extends Model {
    constructor(db){
        super("vw_acc_liabilities", {
            amount: {datatype: DATATYPES.FLOAT, label: "Tổng bán"},
        }, db);
    }
    _view_sql(){
        return `vw_acc_liabilities AS
        SELECT 
            l.amount,
            l.collected_amount as received,
            o.customer as customer,
            o.owner,
            0::float as returned_amount, 
            'Đơn hàng' as type, 
            l.code as code, 
            l.created_at,
            l.effective_date,
            o.code as sale_order
        FROM sale_liability l
        JOIN sale_order o ON l.sale_order = o.id
        WHERE l.status <> 90 AND l.effective_date IS NOT NULL
        UNION
        SELECT
            -p.amount as amount,
            p.value - p.amount as received,
            p.customer,
            p.owner,
            0::float as returned_amount, 
            'Thanh toán' as type, 
            p.code as code, 
            p.created_at,
            p.effective_date,
            'N/A' as sale_order
        FROM lia_customer_payment p
        WHERE p.deleted = false
        UNION
        SELECT
            -d.amount as amount,
            0::float as received,
            p.customer,
            p.owner,
            0::float as returned_amount, 
            'Thanh toán trước' as type, 
            p.code as code, 
            p.created_at,
            p.effective_date,
            'N/A' as sale_order
        FROM lia_customer_payment_detail d
        JOIN lia_customer_payment p ON d.payment = p.id
        WHERE p.deleted = false AND d.order_id > 0 AND d.sale_liability = 0 and d.amount > 0 AND p.value = 0
        UNION
        SELECT -r.amount as amount, -r.paid as received, o.customer as customer,
        o.owner,
        amount as returned_amount,
        'Trả hàng' as type, r.code as code, r.created_at, 
        r.effective_date as effective_date,
        o.code as sale_order
        FROM sale_order_return r
        JOIN sale_order o ON r.order_id = o.id
        WHERE r.status <> 2`;
    }
    async init(){
        return this.pool.query('CREATE VIEW ' + this._view_sql());
    }
    async _drop(){
        return this.pool.query('DROP VIEW IF EXISTS vw_acc_liabilities CASCADE');
    }
    async sync(){
        return this.pool.query('CREATE OR REPLACE VIEW ' + this._view_sql());
    }

    async liabilities_before(customer, owner, date){
        let rs = await this.pool.query({
            text: `SELECT SUM(amount) as amount FROM ${this.tableName} WHERE owner=$3 AND customer=$2 AND effective_date <= $1`,
            values: [date, customer, owner]
        });
        if (!rs.rows.length){
            return 0;
        }
        return rs.rows[0].amount || 0;
    }

    async _search_with_remain(domains, opts){
        let rs = await this._search(domains, opts);
        let first = rs[0];
        if (!first) return rs;
        let last_liabilities = await this.liabilities_before(first.customer, first.owner, first.effective_date || first.created_at);
        first.liabilities = last_liabilities;
        for(let i=1; i<rs.length; i++){
            let row = rs[i];
            row.liabilities = last_liabilities - rs[i-1].amount;
            last_liabilities = row.liabilities;
            if (row.owner != first.owner){
                throw new Error('Cannot calculate liabilities for more than 1 owner');
            }
        }
        return rs;
    }

    search(domains, options){
        if (options.calculate_liabilities){
            return this._search_with_remain(domains, options);
        }
        return this._search(domains, options);
    }

    permissions(){
        return {
            read: auth.VIEW,
            sum_by_customer: auth.VIEW,
            write: false,
        }
    }
}

module.exports = LiaLiabilities;
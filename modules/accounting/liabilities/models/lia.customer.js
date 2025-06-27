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
        //Tinh truc tiep cong no tu phieu cong no va tra hang.
        //Se toi uu hon dung view
        let debt = await this.pool.query({
            text: `WITH sale_liability_agg AS (
  SELECT 
    sale_order AS order_id,
    SUM(amount - collected_amount) AS sum1
  FROM sale_liability
  WHERE status = 10 AND effective_date IS NOT NULL
  GROUP BY sale_order
),
payment_agg AS (
  SELECT 
    lcd.order_id,
    SUM(lcd.amount) AS sum2
  FROM lia_customer_payment_detail lcd
  JOIN lia_customer_payment lcp ON lcp.id = lcd.payment
  WHERE lcp.deleted = FALSE AND lcd.sale_liability = 0
  GROUP BY lcd.order_id
),
return_agg AS (
  SELECT 
    order_id,
    SUM(amount - paid) AS sum3
  FROM sale_order_return
  WHERE status <> 2
  GROUP BY order_id
)
SELECT 
  SUM(
    COALESCE(sl.sum1, 0) - 
    COALESCE(p.sum2, 0) - 
    COALESCE(r.sum3, 0)
  ) AS amount
FROM sale_order o
LEFT JOIN sale_liability_agg sl ON sl.order_id = o.id
LEFT JOIN payment_agg p ON p.order_id = o.id
LEFT JOIN return_agg r ON r.order_id = o.id
WHERE o.customer = $2 AND o.owner = $1;`,
            values: [owner, customer]
        });
        //let a = await this.first([['customer', '=', customer], ['owner', '=', owner]]);
        let liabilities = 0;
        if (debt.rows[0]){
            liabilities = debt.rows[0].amount;
        }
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
        //tru con tai khoan.
        liabilities = liabilities - balance;

        return {
            liabilities,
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
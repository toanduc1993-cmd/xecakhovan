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
        SELECT o.total_receivable AS amount, o.received, o.customer, 0::float as returned_amount, 
            'Đơn hàng' as type, o.code, o.created_at
        FROM sale_order o 
        JOIN lia_so_status s ON o.status = s.id
        WHERE s.accountable = true`;
    }
    async init(){
        return this.pool.query('CREATE OR REPLACE VIEW ' + this._view_sql());
    }

    async sync(){
        return this.pool.query('CREATE OR REPLACE VIEW ' + this._view_sql());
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
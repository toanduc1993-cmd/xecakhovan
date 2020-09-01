const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class SaleSession extends Model {
    constructor(db){
        let party = db.getModel("res.party");
        let store = db.getModel("sale.store");
        let def = {
            id: {pk: true, datatype: "serial"},
            open_time: {datatype: DATATYPES.TIMESTAMPTZ, required: true},
            close_time: {datatype: DATATYPES.TIMESTAMPTZ},
            sale_person: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: party}},
            cash_before_hand: {datatype: DATATYPES.INTEGER, required: true},
            receivable: {datatype: DATATYPES.FLOAT, required: true},
            receivable_cash: {datatype: DATATYPES.FLOAT, required: true},
            store_id: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: store}}
        }
        super("sale_session", def, db);
        this.app = db.app;
    }

    permissions(){
        return {
            open: auth.POS_CREATE_ORDER.id,
            check_open: auth.POS_CREATE_ORDER.id
        }
    }

    async open(data){
        data.cash_before_hand = parseInt(data.cash_before_hand);
        if (!data.cash_before_hand || !data.store_id){
            throw new Error("invalid data");
        }
        return this.write({
            open_time: new Date(),
            sale_person: this.user.party_id,
            cash_before_hand: data.cash_before_hand,
            store_id: data.store_id,
            receivable: 0
        });
    }

    async close(id){
        if (!id){
            throw new Error("session id is required");
        }
        let session = await this.findById(id);
        if (session.sale_person != this.user.party_id){
            throw new Error("One can only close his own session");
        }

        var sql = `SELECT ext1.payment_method, SUM(receivable) as receivable FROM sale_order ext1 JOIN sale_session_order ext2 ON ext1.id = ext2.id WHERE ext2.session_id = $1 GROUP BY ext1.payment_method`;
        let total = await this.pool.query({
            text: sql, values: [id]
        });
        var sum = total.rows;
        var receivable = sum.reduce((t, s) => {return t + s.receivable}, 0);
        var receivable_cash = sum.filter(s => s.payment_method == 'cash').reduce((t, s) => {return t + s.receivable}, 0);
        total = total.rows[0].receivable;
        var data = {
            id,
            close_time: new Date(),
            receivable,
            receivable_cash
        }
        await this.write(data);
        return data;
    }

    async check_open(){
        let session = await this.search([['sale_person', '=', this.user.party_id], ['close_time', '=', 'NULL']]);
        if (session.length > 0){
            return session[0];
        }
        return false;
    }
}

module.exports = SaleSession;
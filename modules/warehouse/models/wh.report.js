const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
class WhReport extends Model {
    constructor(db){
        super("wh_report", {}, db);
        this.name = 'wh.report';
    }
    async init(){}
    async sync(){}
    async write(args, options){}

    permissions(){
        return {
        }
    }

    /**
     * Ton kho tinh den thoi diem
     */
    async instock_to_date(warehouse, date){
        //status = 9: Proposal
        let query = {
            text: `SELECT v.product, SUM(quantity) as quantity FROM vw_inventory_instock v JOIN wh_location l ON v.location = l.id
            WHERE l.warehouse=$1 AND v.effective_date<$2 AND status != 9
            GROUP BY v.product`,
            values: [warehouse, date]
        }
        let rs = await this.pool.query(query);
        return rs.rows;
    }

    async inventory_between(warehouse, from, to){
        let query_in = {
            text: `SELECT i.id, i.product, i.qty_approved as quantity FROM wh_inventory_line i JOIN wh_location l ON i.location = l.id
            WHERE l.warehouse=$1 AND i.receive_date >= $2 AND i.receive_date <= $3 AND status=3
            UNION
            SELECT i.id, i.product, -i.qty_approved as quantity FROM wh_inventory_line i JOIN wh_location l ON i.loc_from = l.id
            WHERE l.warehouse=$1 AND i.ship_date >= $2 AND i.ship_date <= $3 AND (status=3 OR status=2)
            `,
            values: [warehouse, from, to]
        }
        let rs = await this.pool.query(query_in);
        return rs.rows;
    }
    /**
     * Bao cao xuat nhap ton theo kho
     */
    async xnt(args){
        let {warehouse, start, end} = args;
        if (!warehouse || !start || !end){
            return {
                items: [], meta: {total: 0}
            }
        }

        let pre = await this.instock_to_date(warehouse, start);
        let bet = await this.inventory_between(warehouse, start, end);

        let result = {};
        for(let line of pre){
            result[line.product] = { product: line.product, before: line.quantity, inbound: 0, outbound: 0, after: line.quantity};
        }
        for(let line of bet){
            if (!result[line.product]){
                result[line.product] = {product: line.product, before: 0, inbound: 0, outbound: 0, after: 0}
            }
            let r = result[line.product];
            if (line.quantity > 0){
                r.inbound += line.quantity;
            }else{
                r.outbound += line.quantity * -1;
            }
            r.after = r.before + r.inbound - r.outbound;
        }
        let items = Object.values(result);
        return {
            items,
            meta: {
                total: items.length
            }
        } 
    }
}

module.exports = WhReport;
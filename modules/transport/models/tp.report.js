const Model= require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
class TpReport extends Model {
    constructor(db){
        super("tp_report", {

        }, db)
    }
    init(){}
    sync(){}
    permissions(){
        return {
            shipper: auth.REPORT_SHIPPER.id
        }
    }

    async shipper(domains, options){
        let opts = options || {};

        let where = this.db.utils.evalPrefix(domains);
        let group_by_person = opts.mode == 'driver' ? 't.driver' : 't.assistant';
        
        let sql = `SELECT ${group_by_person} as person, v.type, SUM(o.product_value) AS product_value FROM tp_order o 
JOIN tp_trip_line tl ON o.id = tl.tporder
JOIN tp_trip t ON tl.trip = t.id
JOIN tp_vehicle v ON t.vehicle = v.id
WHERE ${where.text} ${opts.mode == 'assistant' ? ' AND t.driver != t.assistant' : ''}
        GROUP BY ${group_by_person}, v.type`
        let {rows} = await this.db.pool.query({text: sql, values: where.values});
        
        let dict = {};
        const Party = this.db.getModel('res.party');
        for(let row of rows){
            if (!dict[row.person]){
                let party = await Party.findById(row.person);
                dict[row.person] = {
                    person: row.person,
                    name: party.name,
                    total: 0,
                }
            }
            let item = dict[row.person];
            item[row.type] = parseInt(row.product_value);
            item.total += parseInt(row.product_value);
        }

        //paging?
        let items = Object.values(dict);
        return {
            items,
            meta: {
                total: items.length,
            }
        } 
    }
}

module.exports = TpReport;
const {Model, DATATYPES} = require('./base');
const UnitCategory = require('./res.unit.category');
const utils = require('../../lib/utils');
const core = require('template-core');

class ResourceUnit extends Model {
    constructor(db){
        let categories = new UnitCategory(db);
        super("res_unit", {
            id: {pk: true, datatype: "serial"},
            code: {datatype: "VARCHAR(50)", unique: true, required: true},
            display_name: {datatype: "VARCHAR(100)", required: true},
            symbol: {datatype: "VARCHAR(10)", required: true},
            factor: {datatype: DATATYPES.FLOAT, required: true},
            rate: {datatype: DATATYPES.FLOAT, required: true},
            category_id: {datatype: DATATYPES.INTEGER, relationship: {to: 'res_unit_category', model: categories, ondelete: "CASCADE"}},
            precision: {datatype: DATATYPES.SMALLINT, label: 'Số thập phân', default: 2},
        }, db)
        this.categories = categories;
        this._query_search_fields = ['code', 'display_name'];
        this.name = 'res.unit';
    }

    permissions(){
        return {
            read: true,
            write: "model_res.unit_write"
        }
    }

    async write(args, options){
        let rs = await super.write(args, options);
        return rs;
    }
    async read(domains, options){
        let records = await super.search(domains, options);
        return records;
    }
    async search(domains, options){
        options = options || {};
        if (options.include_relation){
            options.includes = ['category_id'];
            options.fields = ['res_unit.id', 'res_unit.code', 'display_name', 'factor', 'rate', 'symbol', 'category_id.name']
        }
        if (options.category){
            let category = await this.categories.search([['code', '=', options.category]]);
            if (category && category[0]){
                let category_id = category[0].id;
                domains = domains || [];
                domains.push(['category_id', '=', category_id]);
            }
        }
        let rs = await super.search(domains, options);
        for(let r of rs){
            r.name = r.display_name;
        }
        return rs;
    }
    async list(domains){
        return super.search(domains, {
            includes: ['category_id'],
            fields: ['res_unit.id', 'res_unit.code', 'display_name', 'factor', 'precision', 'rate', 'symbol', 'category_id.name']
        })
    }

    /**
     * Convert {quantity} tu {unit} sang đơn vị cơ bản. Vì không biết đơn vị cơ bản
     * có lẻ hay không, lấy 2 số thập phân
     * @param {*} unit 
     * @param {*} quantity 
     * @returns 
     */
    to_base_quantity(unit, quantity){
        let r = 2;
        if (unit.precision || unit.precision == 0){
            r = unit.precision;
        }
        if (unit.factor == 1) {
            return utils.round(quantity, r);
        }
        if (unit.factor > 1){
            return utils.round(quantity * unit.factor, r);
        }else{
            return utils.round(quantity / unit.rate, r);
        }
    }
    to_unit_quantity(unit, base_quantity){
        let r = 2;
        if (unit.precision || unit.precision == 0){
            r = unit.precision;
        }
        let q;
        if (unit.rate > 1){
            q = base_quantity * unit.rate;
        }else{
            q = base_quantity / unit.factor;
        }
        //TODO: precision is differ for each unit.
        q = utils.round(q, r);
        //make sure when convert back to base quantity, it will be the same.
        let b = this.to_base_quantity(unit, q)
        if (b != base_quantity){
            let delta = utils.round((b - base_quantity) / unit.factor, 3);
            q = utils.round(q - delta, 3);
        }
        return q;
    }
}

module.exports = ResourceUnit;
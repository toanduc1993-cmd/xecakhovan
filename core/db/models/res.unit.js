const {Model, DATATYPES} = require('./base');
const UnitCategory = require('./res.unit.category');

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
            category_id: {datatype: DATATYPES.INTEGER, relationship: {to: 'res_unit_category', model: categories, ondelete: "CASCADE"}}
        }, db)
        this.categories = categories;
        this._query_search_fields = ['code', 'display_name'];
        this.name = 'res.unit';
    }

    permissions(){
        return {
            read: true,
            write: "sys_manage"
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
            fields: ['res_unit.id', 'res_unit.code', 'display_name', 'factor', 'rate', 'symbol', 'category_id.name']
        })
    }
    to_base_quantity(unit, quantity){
        if (unit.factor > 1){
            return quantity * unit.factor;
        }else{
            return quantity / unit.rate;
        }
    }
    to_unit_quantity(unit, base_quantity){
        let q;
        if (unit.rate > 1){
            q = base_quantity * unit.rate;
        }else{
            q = base_quantity / unit.factor;
        }
        //round the quantity.
        //TODO: precision is differ for each unit.
        let precision = 100;
        q = Math.floor(q * precision) / precision;
        return q;
    }
}

module.exports = ResourceUnit;
const {Model, DATATYPES} = require('./base');
const UnitCategory = require('./res.unit.category');
const utils = require('../../lib/utils');
const core = require('template-core');
const numeral = require('numeral');
const { AppError, UserError } = require('../../errors');

class UnitConverter {
    constructor(unitmodel){
        this.unit = unitmodel;
        this.units = {};
    }

    async _get_unit(unit){
        if (typeof unit == 'number'){
            if (!this.units[unit]) {
                let u = await this.unit.findById(unit);
                u.unit_coeffection = u.factor > 1 ? u.factor : 1;
                u.base_coeffection = u.rate > 1 ? u.rate : 1;
                this.units[unit] = u;
            }
            return this.units[unit];
        }else if (typeof unit == 'object'){
            if (isNaN(unit.factor) || isNaN(unit.rate)){
                throw new Error('Invalid unit');
            }
            unit.unit_coeffection = unit.factor > 1 ? unit.factor : 1;
            unit.base_coeffection = unit.rate > 1 ? unit.rate : 1;
            return unit;
        }
    }

    is_unit_equals(a, b){
        if (a == b){
            return true;
        }
        if (typeof a == 'object' && typeof b == 'object'){
            if ((a.id && a.id === b.id) || (a.factor && a.factor === b.factor) || (a.rate && a.rate === b.rate)){
                return true;
            }
        }
        return false;
    }

    async to_base_quantity(quantity, from_unit){
        const unit_from = await this._get_unit(from_unit);
        let out = quantity * unit_from.unit_coeffection / unit_from.base_coeffection;
        return utils.round(out, 2);
    }

    async from_base_quantity(quantity, to_unit){
        const unit_to = await this._get_unit(to_unit);
        let scale = 2;
        if (unit_to.precision || unit_to.precision == 0){
            scale = unit_to.precision;
        }
        let out = quantity * unit_to.base_coeffection / unit_to.unit_coeffection;
        return utils.round(out, scale);
    }

    async convert(quantity, from_unit, to_unit){
        if (!from_unit || !to_unit){
            throw new Error('Invalid unit to convert');
        }
        if (this.is_unit_equals(from_unit, to_unit)){
            return quantity;
        }

        const unit_from = await this._get_unit(from_unit);
        const unit_to = await this._get_unit(to_unit);

        let scale = 2;
        if (unit_to.precision || unit_to.precision == 0){
            scale = unit_to.precision;
        }
        let out = quantity * (unit_from.unit_coeffection * unit_to.base_coeffection) / (unit_from.base_coeffection * unit_to.unit_coeffection);
        return utils.round(out, scale);
    }
}

class ResourceUnit extends Model {
    constructor(db){
        let categories = new UnitCategory(db);
        super("res_unit", {
            id: {pk: true, datatype: "serial", label: "ID"},
            code: {datatype: "VARCHAR(50)", unique: true, required: true, label: "Mã"},
            name: {datatype: DATATYPES.STRING_LONG, required: true, label: "Tên"},
            display_name: {datatype: "VARCHAR(100)", required: true, label: "Tên full"},
            symbol: {datatype: "VARCHAR(10)", required: true, label: "Ký hiệu"},
            factor: {datatype: DATATYPES.FLOAT, required: true, label: "Hệ số"},
            rate: {datatype: DATATYPES.FLOAT, required: true, label: "Rate"},
            category_id: {datatype: DATATYPES.INTEGER, relationship: {to: 'res_unit_category', model: categories, ondelete: "CASCADE"}, label: "Nhóm"},
            precision: {datatype: DATATYPES.SMALLINT, label: 'Số thập phân', default: 2},
        }, db)
        this.categories = categories;
        this._query_search_fields = ['code', 'name'];
        this.name = 'res.unit';
    }

    permissions(){
        return {
            read: true,
            write: "model_res.unit_write"
        }
    }

    async write(args, options){
        if (args.id && !this._user_can('sys_manage')){
            throw new UserError("Không được sửa đơn vị tính");
        }
        args.display_name = args.name;
        if (args.factor){
            if (args.factor != 1){
                args.display_name = args.name + ` (${numeral(args.factor).format('0[.]00')})`;
            }
        }
        args.code = args.display_name.toLowerCase();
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
            options.fields = ['res_unit.name', 
                'res_unit.id', 'res_unit.code', 'display_name', 'factor', 'rate', 'symbol', 'category_id.name']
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
            r.list_label =  r.display_name + " = "+r.factor+" ĐV cơ bản";
        }
        return rs;
    }
    async list(domains){
        return super.search(domains, {
            includes: ['category_id'],
            fields: ['res_unit.id', 'res_unit.code', 'display_name', 'factor', 'precision', 'rate', 'symbol', 'category_id.name']
        })
    }

    create_converter(){
        return new UnitConverter(this);
    }

    /**
     * Convert {quantity} tu {unit} sang đơn vị cơ bản. Vì không biết đơn vị cơ bản
     * có lẻ hay không, lấy 2 số thập phân
     * @param {*} unit 
     * @param {*} quantity 
     * @returns 
     */
    to_base_quantity(unit, quantity){
        if (unit.factor == 1) {
            return quantity;
        }
        if (unit.factor > 1){
            return utils.round(quantity * unit.factor, 2);
        }else{
            return utils.round(quantity / unit.rate, 2);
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
const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const { WAREHOUSE_TYPES } = require('./const');

class WhWarehouse extends Model {
    constructor(db){
        super("wh_warehouse", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            name: {datatype: "VARCHAR(100)", required: true, label: 'Tên'},
            code: {datatype: DATATYPES.SHORT_STRING, unique: true, required: true, label: 'Mã'},
            type: {datatype: DATATYPES.SHORT_STRING, required: true, label: 'Loại'},
            address: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.address'}, label: 'Địa chỉ'},
            area_m2: {datatype: DATATYPES.DECIMAL, label: 'Diện tích (m²)'},
            active: {datatype: DATATYPES.BOOLEAN, required: true, label: 'Hoạt động'},
        }, db);
        this.name = 'wh.warehouse';
        this.Types = WAREHOUSE_TYPES;
        this._query_search_fields = ['code', 'name'];
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id
        }
    }
    /**
     * Return the first blackhole store
     */
    async get_blackhole(){
        return this.first([['type', '=', this.Types.BLACKHOLE.id]]);
    }
    async write(args, options){
        return super.write(args, options);
    }
    async search(domains, opts){
        let results = await this._search(domains, opts);
        return results.map(r => {
            r.label = `${r.code}.${r.name}`;
            return r;
        })
    }
}

module.exports = WhWarehouse;
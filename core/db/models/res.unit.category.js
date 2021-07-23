const {Model, DATATYPES} = require('./base');

class UnitCategory extends Model{
    constructor(db){
        super("res_unit_category", {
            id: {pk: true, datatype: "serial"},
            code: {datatype: "VARCHAR(50)", unique: true, required: true},
            name: {datatype: "VARCHAR(100)", required: true},
        }, db);
        this._unit_category = 0;
        this.PROTECT_ID_BELOW = 1;
        this.UNIT_OF_MEASURE = 1;
    }

    permissions(){
        return {
            read: true,
            write: "sys_manage"
        }
    }

    async init(){
        await super.init();
        await this.write({ id: 1, code: "unit", name: "Unit of Measure", _insert: true});
    }

    /**
     * Deprecated
     */
    async unit_category(){
        if (!this._unit_category){
            try{
                let cat = await this.search([['code', '=', 'unit']]);
                if (cat && cat[0]){
                    this._unit_category = cat[0].id;
                }
            }catch(e){
                this._unit_category = 0;
            }
        }
        return this._unit_category;
    }
}

module.exports = UnitCategory;
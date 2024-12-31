const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class BtnetCategory extends Model {
    constructor(db){
        super("bt_category", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            level1: {datatype: DATATYPES.STRING_LONG, required, label: "Ngành hàng"},
            level2: {datatype: DATATYPES.STRING_LONG, label: "Nhóm hàng"},
            level3: {datatype: DATATYPES.STRING_LONG, label: "Nhóm sản phẩm"},
            key: {datatype: DATATYPES.STRING_LONG, label: "Key", unique: true, required},
        }, db);
        this._query_search_fields = ['level1', 'level2', 'level3'];
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            get_level1: true,
        }
    }

    get_level1(domains, opts){
        return this._search([
            ['level2', '=', ''],
            ['level3', '=', '']
        ], opts, {});
    }

    async search(domains, opts={}){
        console.log(opts);
        if (opts.dropdown){
            return this.dropdown(domains, opts);
        }
        let rows = await this._search(domains, opts, {});
        for(let row of rows){
            row.display_name = [row.level1, row.level2, row.level3].filter(l => l).join(" > ");
        }
        return rows;
    }
    async dropdown(domains, opts={}){
        let rows = await this._search(domains, opts, {});
        for(let row of rows){
            row.name = [row.level1, row.level2, row.level3].filter(l => l).join(" > ");
        }
        return rows;
    }

    async write(args, opts){
        if (!args.id){
            args.key = this.makekey([args.level1, args.level2, args.level3]);
        }
        return this._write(args, opts);
    }

    makekey(arr){
        let k = '';
        for(let item of arr){
            if (item){
                k += item.trim().toLowerCase().replace(/\s+/g, '');
            }
        }
        return k;
    }
}

module.exports = BtnetCategory;
const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class BtcProduct extends Model {
    constructor(db){
        super("btc_product", {
            id: {pk: true, datatype: DATATYPES.INTEGER, label: "ID", relationship: {model: 'product'}},
            price: {datatype: DATATYPES.INTEGER, required, label: "Giá bán"},
        }, db);
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id,
        }
    }

    async search(domains, opts={}){
        if (opts.dropdown){
            opts = Object.assign(opts, {
                includes: ['id'],
                fields: ['*', 'id.code', 'id.name']
            });
            domains = ['|', ['id.code', 'ilike', opts.q], ['id.name', 'ilike', opts.q]]
            let products = await this._search(domains, opts);
            return products.map(p => {
                return {
                    id: p.id,
                    name: `${p.id_code}.${p.id_name}`
                }
            })
        }else{
            return this._search(domains, opts);
        }
    }
}

module.exports = BtcProduct;
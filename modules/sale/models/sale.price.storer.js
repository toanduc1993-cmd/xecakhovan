const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class SalePriceStorer extends Model {
    constructor(db){
        super("sale_price_storer", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            storer: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            sale_price: {datatype: DATATYPES.INTEGER, required, label: 'Bảng giá', relationship: {model: 'sale.price'}},
        }, db);
        this._unique = ['storer', 'sale_price'];
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.PRICE.id,
        }
    }
}

module.exports = SalePriceStorer;
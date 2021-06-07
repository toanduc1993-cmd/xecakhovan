const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class SalePriceItem extends Model {
    constructor(db){
        super("sale_price_item", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: {model: 'product'}},
            sale_price: {datatype: DATATYPES.INTEGER, required, label: 'Bảng giá', relationship: {model: 'sale.price'}},
            price: {datatype: DATATYPES.FLOAT, required, label: 'Giá'},
        }, db);
        this._unique = ['product', 'sale_price'];
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.PRICE.id,
            delete: auth.MANAGE.id,
        }
    }
}

module.exports = SalePriceItem;
const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class PurchaseInventoryLimit extends Model {
    constructor(db){
        super("pu_inventory_limit", {
            id: {pk: true, datatype: "serial", label: "ID"},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: {model: 'product', ondelete: 'CASCADE'}},
            warehouse: {datatype: DATATYPES.INTEGER, required, label: 'Kho', relationship: {model: 'wh.warehouse', ondelete: 'CASCADE'}},
            lower_limit: {datatype: DATATYPES.FLOAT, required, label: 'Tối thiểu'},
            upper_limit: {datatype: DATATYPES.FLOAT, required, label: 'Tối đa'},
            min_mos: {datatype: DATATYPES.FLOAT, required, label: 'Số tháng bán hàng ít nhất', default: 0},
        }, db);
        this._unique = ['product', 'warehouse'];
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.MANAGE.id,
        }
    }
}

module.exports = PurchaseInventoryLimit;
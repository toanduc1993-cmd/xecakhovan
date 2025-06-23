const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class ComboOrderLine extends Model {
    constructor(db){
        super("combo_order_line", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            order_id: {datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: {model: 'combo.order', ondelete: "CASCADE"}},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: {model: 'product'}},
            quantity: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng'},
            qty_base: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng cơ bản'},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            unit: {datatype: DATATYPES.INTEGER, required, label: "Đơn vị tính", relationship: {model: 'res.unit'}},
            meta: {datatype: DATATYPES.JSONB, label: "Meta"},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
            delete: auth.DELETE_ORDER.id,
        }
    }

    async write(data, options){
        const Unit = this.db.getModel('res.unit');
        if (data.quantity){
            let unit = await Unit.findById(data.unit);
            data.qty_base = Unit.to_base_quantity(unit, data.quantity);
        }   
        return super.write(data, options);
    }
}

module.exports = ComboOrderLine;
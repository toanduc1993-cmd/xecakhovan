const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class PurchaseOrderLine extends Model {
    constructor(db){
        super("pu_order_line", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            order_id: {datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: {model: 'pu.order', ondelete: "CASCADE"}},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: {model: 'product'}},
            quantity: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng'},
            qty_base: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng cơ bản'},
            price: {datatype: DATATYPES.FLOAT, required, label: 'Giá'},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            unit: {datatype: DATATYPES.INTEGER, required, label: "Đơn vị tính", relationship: {model: 'res.unit'}},
            discount: {datatype: DATATYPES.FLOAT, label: 'Khuyến mãi', default: 0},
            discount_rate: {datatype: DATATYPES.PERCENT, label: 'Khuyến mãi (%)', default: 0},
            vat: {datatype: DATATYPES.PERCENT, label: 'VAT', default: 0}, //00.00
            meta: {datatype: DATATYPES.JSONB, label: 'Meta data', computed: true},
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
        if (data.quantity == 0){
            data.qty_base = 0
        }else if (data.quantity){
            const Unit = this.db.getModel('res.unit');
            let unit = await Unit.findById(data.unit);
            data.qty_base = Unit.to_base_quantity(unit, data.quantity);
        }
        if (!data.discount) {data.discount = 0;}
        if (!data.vat) {data.vat = 0;}
        return super.write(data, options);
    }

    async search(domains, opts){
        opts = opts || {};
        if (!opts.orderBy){
            opts.orderBy = 'pu_order_line.id ASC';
        }
        let results = await super.search(domains, opts);
        if (!this._user_can(auth.VIEW_PRICE)){
            results = results.map(r => {
                delete r.price;
                return r;
            })
        }
        return results;
    }
}

module.exports = PurchaseOrderLine;
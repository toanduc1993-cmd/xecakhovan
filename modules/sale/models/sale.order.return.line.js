const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class SaleOrderReturnLine extends Model {
    constructor(db){
        super("sale_order_return_line", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            order_return_id: {datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng trả lại', relationship: {model: 'sale.order.return', ondelete: "CASCADE"}},
            order_id: {datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng'},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: {model: 'product'}},
            quantity: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng'},
            quantity_return: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng trả lại'},
            qty_base: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng cơ bản'},
            price: {datatype: DATATYPES.FLOAT, required, label: 'Giá'},
            discount: {datatype: DATATYPES.FLOAT, label: 'Khuyến mãi', default: 0},
            discount_rate: {datatype: DATATYPES.PERCENT, label: 'Khuyến mãi (%)', default: 0},
            vat: {datatype: DATATYPES.PERCENT, label: 'VAT', default: 0},
            issued: {datatype: DATATYPES.FLOAT, label: 'Đã xuất', default: 0},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            unit: {datatype: DATATYPES.INTEGER, required, label: "Đơn vị tính", relationship: {model: 'res.unit'}},
            inventory: {datatype: DATATYPES.INTEGER, label: 'Phiếu xuất kho', required},
            inventory_line_id: {datatype: DATATYPES.BIGINT, label: "Inv Line ID"},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
            delete: auth.DELETE_ORDER.id,
        }
    }
    async search(domains, opts){
        const Product = this.db.getModel('product');

        let results = await super.search(domains, opts);

        // them truong co the ban => highlight
        for (let r of results){
            const product = await Product.findById(r.product);
            
            Object.assign(r, {product_salable: product.salable});
        }
        return results;
    }
}

module.exports = SaleOrderReturnLine;
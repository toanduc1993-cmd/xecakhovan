const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class SaleOrderLine extends Model {
    constructor(db){
        super("sale_order_line", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            order_id: {datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: {model: 'sale.order', ondelete: "CASCADE"}},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: {model: 'product'}},
            quantity: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng'},
            qty_base: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng cơ bản'},
            price: {datatype: DATATYPES.FLOAT, required, label: 'Giá'},
            discount: {datatype: DATATYPES.FLOAT, label: 'Khuyến mãi', default: 0},
            discount_rate: {datatype: DATATYPES.PERCENT, label: 'Khuyến mãi (%)', default: 0},
            vat: {datatype: DATATYPES.PERCENT, label: 'VAT', default: 0},
            issued: {datatype: DATATYPES.FLOAT, label: 'Đã xuất', default: 0},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            unit: {datatype: DATATYPES.INTEGER, required, label: "Đơn vị tính", relationship: {model: 'res.unit'}},
            promotion_status: {datatype: DATATYPES.INTEGER, label: 'TTKM', default: 0},
            issue_code: {datatype: DATATYPES.INTEGER, label: "Mã vụ việc", default: 0},
            cost: {datatype: DATATYPES.FLOAT, label: "Thành tiền", computed: true, sql: "quantity*(price-COALESCE(sale_order_line.discount,0))*(1+ vat/100)"},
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
        if (data.discount_rate){
            if (data.discount_rate > 100 || data.discount_rate < 0) {
                throw new Error('Tỉ lệ chiết khẩu không hợp lệ')
            }
        }else{
            data.discount_rate = 0;
        }
        if (data.vat){
            if (data.vat > 100 || data.vat < 0) {
                throw new Error('Invalid VAT')
            }
        }else{
            data.vat = 0;
        }
        if (!data.discount){
            data.discount = 0;
        }
        if (data.quantity){
            let unit = await Unit.findById(data.unit);
            data.qty_base = Unit.to_base_quantity(unit, data.quantity);
        }   
        !data.meta ?  {} : data.meta.packing_code = data.meta.packing_code;
        return super.write(data, options);
    }

    async search(domains, opts){
        opts = opts || {};
        if (!opts.orderBy){
            opts.orderBy = 'sale_order_line.id ASC';
        }
        let results = await super.search(domains, opts);
        return results;
    }
}

module.exports = SaleOrderLine;
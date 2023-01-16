const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class SaleQuotationLine extends Model {
    constructor(db){
        super("sale_quotation_line", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            quotation: {datatype: DATATYPES.INTEGER, required, label: 'Báo giá', relationship: {model: 'sale.quotation', ondelete: "CASCADE"}},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: {model: 'product'}},
            quantity: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng'},
            qty_base: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng cơ bản'},
            price: {datatype: DATATYPES.FLOAT, required, label: 'Giá'},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            unit: {datatype: DATATYPES.INTEGER, required, label: "Đơn vị tính", relationship: {model: 'res.unit'}},
            notes: {datatype: DATATYPES.STRING_LONG, label: 'Ghi chú'},
            vat: {datatype: DATATYPES.SMALLINT, label: 'VAT', default: 0}, //from 0 - 10000
            discount: {datatype: DATATYPES.FLOAT, label: 'Khuyến mãi', default: 0},
            discount_rate: {datatype: DATATYPES.PERCENT, label: 'Khuyến mãi (%)', default: 0},
        }, db);
    }

    permissions(){
        return {
            read: auth.QUOTE_VIEW.id,
            write: auth.QUOTE_CREATE.id,
            delete: auth.QUOTE_DELETE.id,
        }
    }

    async write(data, options){
        const Unit = this.db.getModel('res.unit');
        if (data.quantity){
            let unit = await Unit.findById(data.unit);
            data.qty_base = Unit.to_base_quantity(unit, data.quantity);
        }
        if (data.vat){
            if (data.vat > 100 || data.vat < 0) {
                throw new Error('Invalid VAT')
            }
            data.vat = parseInt(data.vat * 100);
        }
        return super.write(data, options);
    }
    async search(domains, opts){
        opts = opts || {};
        if (!opts.orderBy){
            opts.orderBy = 'sale_quotation_line.id ASC';
        }
        let results = await super.search(domains, opts);
        for(let r of results){
            r.vat = r.vat / 100;
            //try calculate cost
            if (r.quantity && r.price >= 0 && r.discount >= 0 && r.vat >= 0){
                r.cost = r.quantity * (r.price - r.discount) * (1+r.vat/100)
            }
            //need to get status_text for report.
        }
        return results;
    }
}

module.exports = SaleQuotationLine;
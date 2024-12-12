const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
const {
    INQUIRY_STATUS,
    INQUIRY_LINE_STATUS
} = require('./const');

class InqInquiryLine extends Model {
    constructor(db){
        super("inq_inquiry_line", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL, label: "ID"},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            inquiry: {datatype: DATATYPES.BIGINT, required, label: 'Inquiry', relationship: {model: 'inq.inquiry', ondelete: 'CASCADE'}},
            customer_product_code: {datatype: DATATYPES.TEXT, label: 'Mã sản phẩm khách hàng'},
            customer_product_name: {datatype: DATATYPES.TEXT, label: 'Tên sản phẩm khách hàng'},
            customer_product_mfr: {datatype: DATATYPES.TEXT, label: 'Hãng'},
            customer_product_org: {datatype: DATATYPES.TEXT, label: 'Xuất xứ'},
            product_mfr_code: {datatype: DATATYPES.TEXT, label: 'Mã hãng'},
            customer_product_price: {datatype: DATATYPES.DECIMAL, label: "Giá toán"}, //Giá muốn mua
            customer_product_unit: {datatype: DATATYPES.TEXT, label: 'Đơn vị'},
            quantity: {datatype: DATATYPES.DECIMAL, label: "Số lượng"},
            specs: {datatype: DATATYPES.TEXT, label: "Thông số"},
            description: {datatype: DATATYPES.TEXT, label: "Mô tả"},
            pic: {datatype: DATATYPES.INTEGER, label: "Phụ trách", relationship: {model: 'user'}}, //person in charge
            status: {datatype: DATATYPES.STRING, label: 'Trạng thái', required},
        }, db);

        this.fields.status.options = Object.values(INQUIRY_LINE_STATUS);
    }

    async read(domains, opts){
        const records = await this._search(domains, opts);
        const Product = this.db.getModel('inq.inquiry.line.product');
        for(let record of records){
            record._status = INQUIRY_LINE_STATUS[record.status] || {id: record.status, text: `<${record.status}>`};
            record.products = await Product.search([['line', '=', record.id]], {
                fields: ['*', 
                    'product.name', 
                    'product.code', 
                    'product.manufacturer_code',
                    'product.list_price',
                    'product.catalog_page',
                    'supplier.name',
                    'mfr.name', 'unit.display_name'],
                joins: [
                    {to: 'product', by: 'product', as: 'product'},
                    {to: 'product.manufacturer', by: 'product.manufacturer_id', as: 'mfr'},
                    {to: 'product.supplier', by: 'supplier', as: 'supplier'},
                    {to: 'res.unit', by: 'unit', as: 'unit'},
                ]
            });
            for(let p of record.products){
                if (p.product_catalog_page == 'SP_TAM'){
                    p.product_display_name = `[SP Tạm] ${p.product_code}.${p.product_name}`;
                }else{
                    p.product_display_name = `${p.product_code}.${p.product_name}`;
                }
            }
        }
        return records;
    }

    async write(data, opts){
        if (!data.id){
            data.status = INQUIRY_LINE_STATUS.NEW.id;
        }else{
            const r = await this.findById(data.id);
            const status = INQUIRY_LINE_STATUS[r.status];
            if (status && status.edit !== true){
                return r;
            }
        }
        const record = await this._write(data, opts);
        const Product = this.db.getModel('inq.inquiry.line.product');
        const current_lines = await Product.search([['line', '=', record.id]]);
        for(let line of current_lines){
            if (!data.products.find(p => p.id == line.id)){
                await Product.remove([['id', '=', line.id]]);
            }
        }
        for(let product of data.products){
            product.line = record.id;
            await Product.write(product, opts);
        }
        return record;
    }
}

module.exports = InqInquiryLine;
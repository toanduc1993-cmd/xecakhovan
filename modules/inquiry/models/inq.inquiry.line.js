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
        const Attributes = this.db.getModel('product.attribute.values');
        for(let record of records){
            record._status = INQUIRY_LINE_STATUS[record.status] || {id: record.status, text: `<${record.status}>`};
            record.products = await Product.search([['line', '=', record.id]], {
                fields: ['*', 
                    'product.id',
                    'product.name', 
                    'product.code', 
                    'product.manufacturer_code',
                    'product.list_price',
                    'product.catalog_page',
                    'product.origin',
                    'product.vat',
                    'product.life_time',
                    'product.description',
                    'product.mro_size',
                    'product.weight',
                    'product.mro_warranty',
                    'product.item_per_pallet',
                    'product.items_per_box',
                    'product.life_time',
                    'supplier.name',
                    'price_id.docs',
                    'price_id.notes',
                    'price_id.has_invoice',
                    'price_id.lead_days',
                    'price_id.product_link',
                    'mfr.name', 'unit.display_name'],
                joins: [
                    {to: 'product', by: 'product', as: 'product'},
                    {to: 'product.manufacturer', by: 'product.manufacturer_id', as: 'mfr'},
                    {to: 'product.supplier', by: 'supplier', as: 'supplier'},
                    {to: 'res.unit', by: 'unit', as: 'unit'},
                    {to: 'inq.product.price', by: 'price_id', as: 'price_id'},
                ]
            });
            for(let p of record.products){
                if (p.product_catalog_page == 'SP_TAM'){
                    p.product_display_name = `[SP Tạm] ${p.product_code}.${p.product_name}`;
                }else{
                    p.product_display_name = `${p.product_code}.${p.product_name}`;
                }
                //read product specs
                let items = await Attributes.search([['product_id', '=', p.product]], 
                    {includes: ['unit_id', 'attribute_id'], 
                    fields: ['string_value', 'integer_value', 'double_value', 'unit_id.id', 'attribute_id.id',
                        'unit_id.display_name', 
                        'unit_id.symbol',
                        'attribute_id.display_name', 'attribute_id.datatype']});
                p.attributes = items.map(item => {
                    let value = item.string_value;
                    switch (item.attribute_id_datatype ){
                        case "integer": value = item.integer_value; break;
                        case "double": value = item.double_value; break;
                    }
                    let unit_symbol = item.unit_id_symbol;
                    if (item.unit_id == 1 || item.unit_id_symbol == '[KHONG]'){
                        unit_symbol = '';
                    }
                    return {
                        attribute_id: item.attribute_id,
                        unit_id: item.unit_id,
                        unit_name: item.unit_id_display_name,
                        unit_symbol,
                        attribute_name: item.attribute_id_display_name,
                        datatype: item.attribute_id_datatype,
                        value
                    }
                });
                p.attributes_str = p.attributes.map(a => `${a.attribute_name}: ${a.value} ${a.unit_symbol}`).join('\n');
            }
        }
        return records;
    }

    async write(data, opts={}){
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
        let allow_remove = true;
        if (opts.inq_status && opts.inq_status == INQUIRY_STATUS.QUOTED.id){
            allow_remove = false;
            if (data.products.find(p => !p.id)){
                throw new Error('Không được thêm mới sản phẩm')
            }
        }
        if (allow_remove){
            for(let line of current_lines){
                if (!data.products.find(p => p.id == line.id)){
                    await Product.remove([['id', '=', line.id]]);
                }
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
const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
const {
    INQUIRY_STATUS
} = require('./const');

class InqInquiryLineProduct extends Model {
    constructor(db){
        super("inq_inquiry_line_product", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL, label: "ID"},
            line: {datatype: DATATYPES.BIGINT, label: "Line ID", required, relationship: {model: 'inq.inquiry.line', ondelete: 'CASCADE'}},
            product: {datatype: DATATYPES.INTEGER, label: "Sản phẩm", required, relationship: {model: 'product'}},
            unit: {datatype: DATATYPES.INTEGER, label: "Đơn vị", required, relationship: {model: 'res.unit'}},
            purchase_price: {datatype: DATATYPES.DECIMAL, label: "Giá mua"},
            margin: {datatype: DATATYPES.PERCENT, required, label: "Lợi nhuận"},
            list_price: {datatype: DATATYPES.DECIMAL, label: "Giá niêm yết"},
            select_type: {datatype: DATATYPES.STRING, label: "Phân loại"},
            score: {datatype: DATATYPES.FLOAT, required, label: "Match score", default: 0},
            notes: {datatype: DATATYPES.TEXT, label: "Ghi chú"},
            supplier: {datatype: DATATYPES.INTEGER, label: "Nhà cung cấp", relationship: {model: 'product.supplier'}},
            price_id: {datatype: DATATYPES.INTEGER, label: "Price Id", relationship: {model: 'inq.product.price'}},
            approved: {datatype: DATATYPES.BOOLEAN, label: "Đạt?"},
        }, db);

        /**
         * 11/12/2024. Bỏ required
         * alter table inq_inquiry_line_product alter column supplier drop not null;
         */
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.MANAGE.id,
        }
    }

    /**
     * Lấy full chi tiết để update frontend.
     * @param {*} id 
     * @returns 
     */
    async _read(id){
        let p = await this.findById(id, {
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
        if (p.product_catalog_page == 'SP_TAM'){
            p.product_display_name = `[SP Tạm] ${p.product_code}.${p.product_name}`;
        }else{
            p.product_display_name = `${p.product_code}.${p.product_name}`;
        }
        return p;
    }

    async write(args, opts){
        if (args.margin > 99){
            throw new Error('Invalid margin');
        }
        if (args.select_type == 'Đáp ứng'){
            args.score = 1;
        }else if (args.select_type == 'Tương đương'){
            args.score = 0.9;
        }else{
            if (!args.id){
                args.score = 0;
            }
        }
        if (!this._user_can(auth.APPROVE)){
            delete args.approved;
        }
        //https://jira.ipcoms.vn/browse/LILOG-52
        //Chỉ chấp nhận đơn vị tính cơ bản.
        if (args.unit){
            const Unit = this.db.getModel('res.unit');
            const unit = await Unit.findById(args.unit);
            if (unit.factor != 1){
                throw new Error("Chỉ chấp nhận đơn vị tính cơ bản");
            }
        }
        return this._write(args, opts, {});
    }
}

module.exports = InqInquiryLineProduct;
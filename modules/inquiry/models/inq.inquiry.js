const core = require('template-core');
const {DATATYPES, Model} = core.models;
const moment = require('moment');

const auth = require('../auth');
const required = true;
const {
    INQUIRY_STATUS
} = require('./const');

class InqInquiry extends Model {
    constructor(db){
        super("inq_inquiry", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL, label: "ID"},
            code: {datatype: DATATYPES.STRING, required, label: 'Mã', unique: true},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            customer: {datatype: DATATYPES.INTEGER, required, label: 'Khách hàng', relationship: {model: 'wh.customer'}},
            quotation_days: {datatype: DATATYPES.INTEGER, required, label: 'Thời hạn báo giá'},
            status: {datatype: DATATYPES.SHORT_STRING, required, label: "Trạng thái"},
            created_by: {datatype: DATATYPES.STRING, required, label: "Người tạo"},
            notes: {datatype: DATATYPES.TEXT, label: "Ghi chú"},
            product_count: {datatype: DATATYPES.INTEGER, required, label: 'Số lượng hàng'},
        }, db);

        this.fields.status.options = Object.values(INQUIRY_STATUS);
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id,
            search_product: auth.VIEW.id,
        }
    }

    async write(args, opts){
        if (!args.id){
            args.created_by = this.user ? this.user.username : 'system';
            args.status = INQUIRY_STATUS.NEW;
            //generate code
            const Sequence = this.db.getModel('res.sequence', this.context);
            let sequence = await Sequence.findById('inq.inquiry');
            args.code = await Sequence.generate(sequence, args);
        }else{
            delete args.created_by;
        }
        args.product_count = args.lines.length;
        const record = await this._write(args, opts);
        const Line = this.db.getModel('inq.inquiry.line');
        //handle removed lines
        const current_lines = await Line.search([['inquiry', '=', record.id]]);
        for(let line of current_lines){
            if (!args.lines.find(l => l.id == line.id)){
                await Line.remove([['id', '=', line.id]]);
            }
        }
        for(let line of args.lines){
            line.owner = args.owner;
            line.inquiry = record.id;
            await Line.write(line);
        }
        return record;
    }

    async read(domains, opts){
        const records = await this.search(domains, opts);
        const Line = this.db.getModel('inq.inquiry.line');
        for(let record of records){
            record.lines = await Line.search([['inquiry', '=', record.id]], {
                includes: ['pic'],
                fields: ['*', 'pic.name']
            });
        }
        return records;
    }

    /**
     * Tìm sản phẩm 
     */
    async search_product(domains, opts){
        const Product = this.db.getModel('product');
        const POLine = this.db.getModel('pu.order.line');

        const opts_ = Object.assign({
            limit: 25,
            includes: ['manufacturer_id'],
            fields: ['*', 'manufacturer_id.name'],
        }, opts);

        let products = await Product.search(domains, opts_);
        let limitDate = moment().add(-3, 'months');

        let po = await POLine.search([
            ['product', 'IN', products.map(p => p.id)],
            ['po.status', 'IN', [30, 40, 50, 51, 80]],
            ['created_at', '>=', limitDate.toDate()],
            ['price', '>', 0],
        ], {
            joins: [
                {to: 'pu.order', by: 'order_id', as: 'po'}
            ],
            groupby: 'pu_order_line.product',
            orderBy: ['price', 'asc'],
            fields: [
                'product',
                {col: 'price', func: 'MIN'}
            ]
        });
        for(let product of products){
            let pp = po.find(p => p.product == product.id);
            if (pp){
                product.purchase_price = pp.price;
            }else{
                product.purchase_price = 0;
            }
        }
        return products.map(p => {
            return {
                id: p.id,
                code: p.code,
                name: p.name,
                display_name: p.display_name,
                price: p.price,
                purchase_price: p.purchase_price,
                list_price: p.list_price,
                mfr_name: p.manufacturer_id_name,
            }
        });
    }
}

module.exports = InqInquiry;
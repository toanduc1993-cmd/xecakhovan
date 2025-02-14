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
const core = require('template-core');
const {DATATYPES, Model} = core.models;
const moment = require('moment');

const auth = require('../auth');
const required = true;

class InqProductPrice extends Model {
    constructor(db){
        super("inq_product_price", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL, label: "ID"},
            product: {datatype: DATATYPES.INTEGER, required, label: "Sản phâm", relationship: {model: 'product'}},
            supplier: {datatype: DATATYPES.INTEGER, required, label: "Nhà cung cấp", relationship: {model: 'product.supplier'}},
            docs: {datatype: DATATYPES.TEXT, label: "Giấy tờ đi kèm"},
            notes: {datatype: DATATYPES.TEXT, label: "Tình trạng hàng hóa"},
            price: {datatype: DATATYPES.DECIMAL, required, label: "Giá"},
            created_by: {datatype: DATATYPES.STRING, required, label: "Người hỏi"},
            has_invoice: {datatype: DATATYPES.BOOLEAN, required, label: "Có hóa đơn"},
            lead_days: {datatype: DATATYPES.INTEGER, required, label: "Thời gian có hàng tại kho"},
            product_link: {datatype: DATATYPES.STRING_LONG, required, label: "Link sản phẩm"},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW,
            write: auth.ADD_PRICE
        }
    }
    validate(data, insert){
        if (data.price && data.price <= 0){
            throw new Error("Giá phải lớn hơn 0");
        }
        return super.validate(data, insert);
    }
    async write(args, opts){
        if (!args.id){
            args.created_by = this.user ? this.user.username : "-";
        }else{
            delete args.created_by;
        }
        const r = await this._write(args, opts);
        return r;
    }
    _import(args, opts) {
        if (!this._user_can('sys_manage')){
            args.created_by = this.user ? this.user.username : null;
        }
        return this._write(args, opts);
    }
}

module.exports = InqProductPrice;
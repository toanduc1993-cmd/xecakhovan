const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class Supplier extends Model {
    constructor(db){
        super("product_supplier", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            name: {datatype: "VARCHAR(100)", required: true, label: 'Tên'},
            code: {datatype: DATATYPES.SHORT_STRING, unique: true, required: true, label: 'Mã'},
            active: {datatype: DATATYPES.BOOLEAN, required: true, label: 'Hoạt động'},
            fullname: {datatype: DATATYPES.STRING, label: 'Tên đầy đủ'},
            website: {datatype: DATATYPES.STRING, label: 'Website'},
            email: {datatype: DATATYPES.STRING, label: 'Email'},
            phone: {datatype: DATATYPES.SHORT_STRING, label: 'Số điện thoại'},
            tax_id: {datatype: DATATYPES.STRING, label: 'Mã số thuế'},
            address: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.address'}, label: 'Địa chỉ'},
            bank_account_number: {datatype: DATATYPES.STRING, label: 'Số tài khoản'},
            bank_account_name: {datatype: DATATYPES.STRING, label: 'Tên tài khoản'},
            bank_account_bank: {datatype: DATATYPES.STRING, label: 'Ngân hàng'},
            bank_account_branch: {datatype: DATATYPES.STRING, label: 'Chi nhánh'},
        }, db);
        this._query_search_fields = ['name', 'code', 'fullname'];
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id
        }
    }

    async write(args, options){
        if (!args.id && !args.code){
            const Seq = this.db.getModel('res.sequence');
            args.code = await Seq.gen('product.supplier.seq', args);
        }
        return super.write(args, options);
    }
}

module.exports = Supplier;
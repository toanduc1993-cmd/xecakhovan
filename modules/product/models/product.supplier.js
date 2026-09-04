const {Model, DATATYPES} = require('template-core').models;
const { utils } = require('template-core');
const auth = require('../auth');

class Supplier extends Model {
    constructor(db){
        super("product_supplier", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            name: {datatype: "VARCHAR(100)", required: true, label: 'Tên'},
            code: {datatype: DATATYPES.SHORT_STRING, unique: true, required: true, label: 'Mã'},
            active: {datatype: DATATYPES.BOOLEAN, required: true, label: 'Hoạt động'},
            fullname: {datatype: DATATYPES.STRING, label: 'Tên đầy đủ'},
            website: {datatype: DATATYPES.STRING, required: true, label: 'Website'},
            email: {datatype: DATATYPES.STRING, label: 'Email'},
            phone: {datatype: DATATYPES.SHORT_STRING, required: true, label: 'Số điện thoại'},
            tax_id: {datatype: DATATYPES.STRING, required: true, label: 'Mã số thuế'},
            address: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.address'}, label: 'Địa chỉ'},
            bank_account_number: {datatype: DATATYPES.STRING, label: 'Số tài khoản'},
            bank_account_name: {datatype: DATATYPES.STRING, label: 'Tên tài khoản'},
            bank_account_bank: {datatype: DATATYPES.STRING, label: 'Ngân hàng'},
            bank_account_branch: {datatype: DATATYPES.STRING, label: 'Chi nhánh'},
            representative_name: {datatype: DATATYPES.STRING, label: 'Người đại diện'},
            representative_title: {datatype: DATATYPES.STRING, label: 'Chức vụ người đại diện'},
            payment_terms: {datatype: DATATYPES.TEXT, label: 'Điều kiện thanh toán'},
        }, db);
        this._query_search_fields = ['name', 'code', 'fullname'];
    }

    permissions(){
        return {
            write: auth.MANAGE_SUPPLIER.id,
            delete: auth.MANAGE.id,
            read: auth.VIEW.id
        }
    }

    can_user_view_all(user){
        return this.db.app.auth.user_can(user, auth.VIEW_ALL_SUPPLIER);
    }

    async _search(domains, opts={}, extra){
        if (this._user_can(auth.VIEW_ALL_SUPPLIER)){
            return super._search(domains, opts, extra);
        }else{
            if (!opts.joins) opts.joins = [];
            opts.joins.push({to: 'supplier.user', by: 'id', column: 'supplier', as: 'su'});
            let d = utils.cloneDomains(domains);
            d.unshift(['su.user_id', '=', this.user.id]);
            return super._search(d, opts, extra);
        }
    }

    async write(args, options){
        if (!args.id && !args.code){
            const Seq = this.db.getModel('res.sequence');
            args.code = await Seq.gen('product.supplier.seq', args);
        }
        //chưa đặt index được nên phải check thủ công.
        if (args.tax_id){
            const exist = await this.first([['tax_id', '=', args.tax_id], ['id', '<>', args.id]])
            if (exist){
                throw new Error('Trùng mã số thuế với ' + exist.name);
            }
        }
        return super.write(args, options);
    }
}

module.exports = Supplier;
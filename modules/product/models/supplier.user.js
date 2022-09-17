const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class SupplierUser extends Model {
    constructor(db){
        super("supplier_user", {
            id: {pk: true, datatype: "serial", label: "ID"},
            supplier: {datatype: DATATYPES.INTEGER, required, label: 'Nhà cung cấp', relationship: {model: 'product.supplier', ondelete: 'CASCADE'}},
            user_id: {datatype: DATATYPES.INTEGER, required, label: 'Người dùng', relationship: {model: 'user', ondelete: 'CASCADE'}},
        }, db);
        this._unique = ['supplier', 'user_id'];
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.MANAGE.id,
        }
    }

    async is_assigned(user_id, supplier){
        if (this._user_can(auth.VIEW_ALL_SUPPLIER)){
            return true;
        }
        let assigned = await this.count([['supplier', '=', supplier], ['user_id', '=', user_id]]);
        return assigned > 0;
    }
}

module.exports = SupplierUser;
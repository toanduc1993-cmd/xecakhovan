const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const { VOUCHER_STATUSES } = require('./const');
const required = true;

class CbgVoucher extends Model {
    constructor(db){
        super("cbg_voucher", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            code: {datatype: DATATYPES.STRING, required, unique: true, label: "Mã"},
            status: {datatype: DATATYPES.INTEGER, required, label: "Trạng thái"},
        }, db);
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id,
        }
    }

    async search(domains, opts){
        let items = await this._search(domains, opts);
        for(let item of items){
            item._status = VOUCHER_STATUSES._properties[item.status] || {};
        }
        return items;
    }
}

module.exports = CbgVoucher;
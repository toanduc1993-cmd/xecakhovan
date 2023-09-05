const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;
class LiaBankAccount extends Model {
    constructor(db) {
        super("lia_bank_account", {
            id: { datatype: "serial", label: "ID", pk: true },
            number: {datatype: DATATYPES.STRING, required, label: "Số tài khoản"},
            holder_name: {datatype: DATATYPES.STRING, label: "Tên chủ tk"},
            bank_name: {datatype: DATATYPES.STRING, required, label: "Tên ngân hàng"},
            bank_branch: {datatype: DATATYPES.STRING, label: "Chi nhánh"},
        }, db);
    }
    permissions() {
        return {
            read: true,
            write: auth.MANAGE,
            list: true,
        }
    }

    async list(domains, opts){
        let items = await this.search(domains, opts);
        return items.map(item => {
            return {
                id: item.id,
                name: `${item.number} @ ${item.bank_name} (${item.bank_branch})`
            }
        })
    }
}

module.exports = LiaBankAccount;
const core = require('template-core');
const { DATATYPES, Model } = core.models;
const {BANKS} = require('../utils');
const auth = require('../auth');
const required = true;


let BANK_MAP = {};
for(let b of BANKS){
    BANK_MAP[b.bin] = b;
}

class SaleStorerBankAccount extends Model {
    constructor(db) {
        super("sale_storer_bankaccount", {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên', unique: true },
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            bin: {datatype: DATATYPES.STRING, required, label: "Mã ngân hàng (BIN)"},
            account: {datatype: DATATYPES.STRING, required, label: "Số tài khoản"},
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.MANAGE,
            banks: true,
        }
    }

    async search(domains, opts){
        let records = await this._search(domains, opts);
        for(let r of records){
            r.bank_name = BANK_MAP[r.bin] ? BANK_MAP[r.bin].name : r.bin;
        }
        return records;
    }

    banks(){
        return BANKS.map(b => {
            return {
                id: b.bin,
                name: b.name,
                code: b.code,
                display_name: `${b.name} - ${b.code}`
            }
        })
    }
}

module.exports = SaleStorerBankAccount;
const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class BtcRegion extends Model {
    constructor(db){
        super("btc_region", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            name: {datatype: DATATYPES.STRING, required, label: 'Tên', unique: true},
        }, db);
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id,
        }
    }
}

module.exports = BtcRegion;
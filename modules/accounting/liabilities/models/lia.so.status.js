const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class PUSOStatus extends Model {
    constructor(db){
        super("lia_so_status", {
            id: {pk: true, datatype: DATATYPES.SMALLINT, label: 'ID'},
            accountable: {datatype: DATATYPES.BOOLEAN, label: 'Có thể tính công nợ'},
        }, db);
    }

    permissions(){
        return {
        }
    }
}

module.exports = PUSOStatus;
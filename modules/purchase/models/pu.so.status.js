const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class PUSOStatus extends Model {
    constructor(db){
        super("pu_so_status", {
            id: {pk: true, datatype: DATATYPES.SMALLINT, label: 'ID'},
            purchase: {datatype: DATATYPES.BOOLEAN, label: 'Có thể mua hàng'},
        }, db);
    }

    permissions(){
        return {
        }
    }
}

module.exports = PUSOStatus;
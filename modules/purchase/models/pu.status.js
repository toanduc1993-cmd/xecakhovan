const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class POStatus extends Model {
    constructor(db){
        super("pu_status", {
            id: {pk: true, datatype: DATATYPES.SMALLINT, label: 'ID'},
            purchasing: {datatype: DATATYPES.BOOLEAN, label: 'Đang mua'},
            can_buy_material: {datatype: DATATYPES.BOOLEAN, label: 'Có thể mua vật tư'},
        }, db);
    }

    permissions(){
        return {
        }
    }
}

module.exports = POStatus;
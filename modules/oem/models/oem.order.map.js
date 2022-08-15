const core = require('template-core');
const {DATATYPES, Model} = core.models;
const {round} = core.utils;

const auth = require('../auth');
const required = true;

class OEMOrderMap extends Model {
    constructor(db){
        super("oem_order_map", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL, label: "ID"},
            oem_order_id: {datatype: DATATYPES.INTEGER, required, label: "Source ID", relationship: {model: 'oem.order', ondelete: 'CASCADE'}},
            po_line: {datatype: DATATYPES.INTEGER, required, label: "PO line", relationship: {model: 'pu.order.line', ondelete: 'CASCADE'}},
        }, db);
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.MANAGE.id,
        }
    }
}

module.exports = OEMOrderMap;
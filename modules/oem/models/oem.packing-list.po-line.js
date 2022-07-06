const core = require('template-core');
const {DATATYPES, Model} = core.models;
const {round} = core.utils;

const auth = require('../auth');
const required = true;

class OEMPackingList extends Model {
    constructor(db){
        super("oem_packing_list_po_line", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL, label: "ID"},
            packing_list_id: {datatype: DATATYPES.INTEGER, required, label: "ID hàng về", relationship: {model: 'oem.packing-list', ondelete: 'CASCADE'}},
            po_line: {datatype: DATATYPES.INTEGER, required, label: "PO line", relationship: {model: 'pu.order.line'}},
            quantity: {datatype: DATATYPES.DECIMAL, required, label: 'Số lượng'},
            unit: {datatype: DATATYPES.INTEGER, required, label: "Đơn vị", relationship: {model: 'res.unit'}},
        }, db);
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.MANAGE.id,
        }
    }
}

module.exports = OEMPackingList;
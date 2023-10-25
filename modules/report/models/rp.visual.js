const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class ReportVisual extends Model {
    constructor(db){
        super("rp_visual", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            name: {datatype: DATATYPES.STRING, label: "Tên", required},
            dashboard: {datatype: DATATYPES.INTEGER, label: "Dashboard", required},
            ordering: {datatype: DATATYPES.INTEGER, label: "Ordering", required},
            size: {datatype: DATATYPES.STRING, label: "Size", required},
            type: {datatype: DATATYPES.STRING, label: "Type", required},
            options: {datatype: DATATYPES.JSONB, label: "Options"},
        }, db);
    }

    permissions(){
        return {
            models: true,
            read: auth.VIEW.id,
            write: auth.MANAGE,
        }
    }
}

module.exports = ReportVisual;
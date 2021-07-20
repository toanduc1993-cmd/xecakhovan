const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class PurchaseTpOrder extends Model {
    constructor(db){
        super("rp_basic", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            name: {datatype: DATATYPES.STRING, label: "Tên", required},
            model: {datatype: DATATYPES.STRING, label: "Main Model", required},
            orderby: {datatype: DATATYPES.STRING, label: "Sắp xếp"},
            groupby: {datatype: DATATYPES.STRING, label: "Group by"},
            timestamp: {datatype: DATATYPES.STRING, label: "Trường thời gian"},
            fields: {datatype: DATATYPES.JSON, label: "Trường", required},
            joins: {datatype: DATATYPES.JSON, label: "Join", required},
            domains: {datatype: DATATYPES.JSON, label: "Điều kiện", required},
        }, db);
    }

    permissions(){
        return {
            models: true,
            read: auth.VIEW.id,
            write: auth.MANAGE,
        }
    }

    models(){
        console.log(this.db.models);
        return this.db.models.map(m => {
            return {
                id: m,
                text: m
            }
        });
    }
}

module.exports = PurchaseTpOrder;
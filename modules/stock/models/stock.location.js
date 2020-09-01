const {Model, DATATYPES} = require('template-core').models;

class InventoryLocation extends Model {
    constructor(db){
        super("stock_location", {
            id: {pk: true, datatype: "serial"},
            name: {datatype: "VARCHAR(100)", required: true},
            code: {datatype: DATATYPES.SHORT_STRING, unique: true, required: true},
            type: {datatype: DATATYPES.SHORT_STRING, required: true},
            active: {datatype: DATATYPES.BOOLEAN, required: true},
            parent_id: {datatype: DATATYPES.INTEGER, relationship: {to: "stock_location"}},
        }, db);
        this.Types = {
            SUPPLIER: {id: "supplier", text: "Supplier"},
            CUSTOMER: {id: "customer", text: "Customer"},
            WAREHOUSE: {id: "warehouse", text: "Warehouse"},
            TRANSFER: {id: "transfer", text: "Trung chuyển"},
            DROP: {id: "drop", text: "Drop"}
        }
    }

    async write(args, options){
        if (args.parent_id == "" || args.parent_id == 0){
            delete args.parent_id;
        }
        return super.write(args, options);
    }
}

module.exports = InventoryLocation;
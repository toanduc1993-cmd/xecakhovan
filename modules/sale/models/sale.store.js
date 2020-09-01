const {Model, DATATYPES} = require('template-core').models;

class SaleStore extends Model {
    constructor(db){
        let address = db.getModel("res.address");
        let def = {
            id: {pk: true, datatype: "serial"},
            name: {datatype: "VARCHAR(100)", required: true},
            active: {datatype: DATATYPES.BOOLEAN, required: true},
            address_id: {datatype: DATATYPES.INTEGER, relationship: {model: address}, required: true}
        }
        //NOTE: there is one problem. if module stock is installed after this module
        //is initialized, this definition and actual db scheme will mismatched.
        if (db.hasModel("stock.location")){
            let location = db.getModel("stock.location");
            def.stock_location_id = {datatype: DATATYPES.INTEGER, relationship: {model: location}};
        }
        super("sale_store", def, db);
    }

    async write(args, options){
        return super.write(args, options);
    }
}

module.exports = SaleStore;
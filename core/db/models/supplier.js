const {Model, DATATYPES} = require('./base');

class Supplier extends Model {
    constructor(db){
        super("supplier", {
            id: {pk: true, datatype: "serial"},
            name: {datatype: "VARCHAR(100)", required: true},
            code: {datatype: DATATYPES.SHORT_STRING, unique: true, required: true},
            active: {datatype: DATATYPES.BOOLEAN, required: true},
        }, db);
        
    }
}

module.exports = Supplier;
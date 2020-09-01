const {Model, DATATYPES} = require('template-core').models;

class Tier extends Model {
    constructor(db){
        super("catsale_tier", {
            id: {pk: true, datatype: "serial"},
            name: {datatype: DATATYPES.SHORT_STRING, required: true}
        }, db);
    }
}

module.exports = Tier;
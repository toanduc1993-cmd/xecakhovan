const {Model, DATATYPES} = require('template-core').models;

class Role extends Model{
    constructor(db){
        super("role", {
            id: {pk: true, datatype: "serial"},
            name: {datatype: "VARCHAR(100)", required: true, unique: true},
            granted: {datatype: "TEXT"}
        }, db)
    }
}

module.exports = Role;
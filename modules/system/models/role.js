const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

class Role extends Model {
    constructor(db) {
        super("role", {
            id: { pk: true, datatype: "serial" },
            name: { datatype: "VARCHAR(100)", required: true, unique: true },
            granted: { datatype: "TEXT" }
        }, db)
    }

    permissions() {
        return {
            read: true,
            write: auth.MANAGER.id
        }
    }

    async init() {
        await super.init();
        await this.write({
            name: 'administrator'
        });
    }
}

module.exports = Role;
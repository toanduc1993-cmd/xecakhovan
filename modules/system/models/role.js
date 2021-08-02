const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');
const BitArray = require('bit-array');

let dict = {};
class Role extends Model {
    constructor(db) {
        super("role", {
            id: { pk: true, datatype: "serial" },
            name: { datatype: "VARCHAR(100)", required: true, unique: true },
            granted: { datatype: "TEXT" }
        }, db);
    }
    on_registered(db){
        let self = this;
        db.on('role:change', function(data){
            self.build_permissions(data.id);
        });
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

    async build_permissions(id){
        var _role = await this.findById(id);
        let permissions = new BitArray(this.db.app.auth.permissionSize);
        if (_role.granted) {
            let grants = _role.granted.split(',');
            for (var j = 0; j < grants.length; j++) {
                permissions.set(this.db.app.auth.permissionKey[grants[j]], true);
            }
        }
        dict[id] = permissions;
        return permissions;
    }

    async can(id, action){
        let permissions = await this.get_permission(id);
        return this.db.app.auth.user_can({
            permissions
        }, action);
    }

    async get_permission(id){
        if (dict[id]) return dict[id];
        await this.build_permissions(id);
        return dict[id];
    }
}

module.exports = Role;
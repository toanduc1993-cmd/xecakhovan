const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class WhWarehouseUser extends Model {
    constructor(db){
        super("wh_warehouse_user", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            warehouse: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.warehouse', ondelete: "CASCADE"}, required: true, label: 'Kho'},
            party: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.party', ondelete: "CASCADE"}, required: true, label: 'User'},
            role: {datatype: DATATYPES.INTEGER, relationship: {model: "role"}, label: "Quyền", required: true,},
        }, db);
        this.name = 'wh.warehouse.user';
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            mine: true,
            write: auth.MANAGE.id
        }
    }
    
    async write(args, options){
        return super.write(args, options);
    }

    async has_permission(party, warehouse, auth){
        let map = await this.search([['party', '=', party], ['warehouse', '=', warehouse]]);
        const Role = this.db.getModel('role');
        for(let m of map){
            if (await Role.can(m.role, auth)){
                return true;
            }
        }
        return false;
    }

    async mine(){
        if (this._user_can(auth.ALL_WAREHOUSE)){
            const Warehouse = this.db.getModel('wh.warehouse');
            return Warehouse.search([['type', '<>', Warehouse.Types.BLACKHOLE.id]])
        }
        let warehouses = await this.search([['party', '=', this.user.party_id]], {
            includes: ['warehouse'],
            fields: ['warehouse.id', 'warehouse.name', 'warehouse.code']
        })
        return warehouses.map(w => {
            return {
                id: w.warehouse_id,
                name: w.warehouse_name,
                code: w.warehouse_code
            }
        });
    }
}

module.exports = WhWarehouseUser;
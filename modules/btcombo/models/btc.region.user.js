const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const { REGION_ROLES } = require('./const');
const required = true;

class BtcRegionUser extends Model {
    constructor(db){
        super("btc_region_user", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            region: {datatype: DATATYPES.INTEGER, required, label: 'Tỉnh', relationship: {model: 'btc.region'}},
            user_id: {datatype: DATATYPES.INTEGER, required, label: 'User', relationship: {model: 'user'}},
            role: {datatype: DATATYPES.INTEGER, required, label: 'Vai trò'},
        }, db);

        //Mot user khong the thuoc 2 tinh.
        this._unique = ['region', 'user_id'];
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id,
            roles: true,
        }
    }

    roles(){
        return Object.values(REGION_ROLES._properties);
    }

    async search(domains, opts){
        let items = await this._search(domains, opts);
        for(let item of items){
            item._role = REGION_ROLES._properties[item.role];
        }
        return items;
    }
}

module.exports = BtcRegionUser;
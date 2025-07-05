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
            group_label: {datatype: DATATYPES.STRING, label: "Nhóm"},
            display_index: {datatype: DATATYPES.INTEGER, label: "Thứ tự", default: 0},
            print_category: {datatype: DATATYPES.STRING, label: "Nhóm in"},
            read_options: {datatype: DATATYPES.JSON, label: "Read Options"},
            roles: {datatype: DATATYPES.ARRAY_INT, label: "Roles"},
            script: {datatype: DATATYPES.TEXT, label: "Script"},
            meta: {datatype: DATATYPES.JSONB, label: "Meta"},
            description: {datatype: DATATYPES.TEXT, label: "Mô tả"},
        }, db);
    }

    permissions(){
        return {
            models: true,
            read: auth.VIEW.id,
            write: auth.MANAGE,
            get: true,
        }
    }

    async get(domains){
        domains = [['roles', '&&', this.user.roles]].concat(domains);
        return this._search(domains, {});
    }
    
    async search(domains, options){
        if (!this.user){
            return [];
        }
        if (!this._user_can(auth.MANAGE)){
            if (!this._user_can(auth.VIEW_ALL)){
                domains = [['roles', '&&', this.user.roles]].concat(domains);
            }else{
                domains = ['|', '|', ['roles', '&&', this.user.roles], ['roles', '=', 'NULL'], ['roles', '=', '{}']].concat(domains);
            }
        }
        return super.search(domains, options)
    }

    async write(args, options){
        if (!this._user_can(auth.EDIT_SCRIPT)){
            delete args.script;
        }
        return this._write(args, options, {});
    }

    models(){
        return this.db.models.map(m => {
            return {
                id: m,
                text: m
            }
        });
    }

    groups(){
        return this.search([], {fields: ['group_label'], distinct: true, orderBy: ''});
    }
}

module.exports = PurchaseTpOrder;
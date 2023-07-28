const Model= require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
const required = true;

const STATUS = {
    ACTIVE: 1,
    DISABLED: 0,
    _properties: {
        0: {id: 0, text: 'Dừng hoạt động'},
        1: {id: 1, text: 'Hoạt động'},
    }
}

class TpCarrier extends Model {
    constructor(db){
        super("tp_carrier", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            name: {datatype: DATATYPES.STRING, label: 'Tên', required},
            fullname: {datatype: DATATYPES.STRING, label: 'Tên đầy đủ'},
            provider: {datatype: DATATYPES.STRING, label: 'Provider Class ID', required},
            config: {datatype: DATATYPES.JSONB, label: "Config", required},
            status: {datatype: DATATYPES.INTEGER, label: "Trạng thái", required},
        }, db)
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id,
            delete: auth.DELETE.id,
            providers: true,
            statuses: true,
            list: true,
        }
    }

    async list(domains=[]){
        let pre_condition = [['status', '=', STATUS.ACTIVE]];
        if (domains.length > 0){
            domains = pre_condition.concat(domains);
        }else{
            domains = pre_condition;
        }
        return await this.search(domains, {
            fields: ['id', 'name']
        });
    }

    statuses(){
        return Object.values(STATUS._properties);
    }

    providers(){
        const providers = require('../providers');
        return providers.list();
    }
}

module.exports = TpCarrier;
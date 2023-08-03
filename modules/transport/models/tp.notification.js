const Model= require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
class TpNotification extends Model {
    constructor(db){
        super("tp_notification", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            name: {datatype: DATATYPES.STRING, label: 'Tên'},
            owner: {datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            status: {datatype: DATATYPES.INTEGER, label: "Trạng thái"},
            provider: {datatype: DATATYPES.STRING, label: "NCC", relationship: {model: 'sys.service.provider'}},
            template: {datatype: DATATYPES.STRING_LONG, label: "Mẫu"},
        }, db)
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id,
            delete: auth.DELETE.id,
        }
    }
}

module.exports = TpNotification;
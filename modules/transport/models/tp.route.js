const Model = require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');

class TpRoute extends Model {
    constructor(db){
        super("tp_route", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            code: {datatype: DATATYPES.SHORT_STRING, required: true, unique: true, label: 'Mã tuyến'},
            name: {datatype: DATATYPES.STRING, required: true, label: 'Tên tuyến'},
            description: {datatype: DATATYPES.STRING_LONG, label: 'Mô tả'},
            default_vehicle: {datatype: DATATYPES.INTEGER, relationship: {model: 'tp.vehicle'}, label: 'Xe mặc định'},
            active: {datatype: DATATYPES.BOOLEAN, default: true, label: 'Hoạt động'},
        }, db);
        this._query_search_fields = ['code', 'name'];
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id,
            delete: auth.MANAGE.id,
        }
    }
}

module.exports = TpRoute;

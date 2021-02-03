const Model= require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
class TpVehicle extends Model {
    constructor(db){
        super("tp_vehicle", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            name: {datatype: DATATYPES.STRING, label: 'Tên'},
            type: {datatype: DATATYPES.SHORT_STRING, label: 'Loại phương tiện'},
            license_plate: {datatype: DATATYPES.SHORT_STRING, label: 'Biển số'},
            capacity: {datatype: DATATYPES.STRING, label: 'Tải trọng'}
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

module.exports = TpVehicle;
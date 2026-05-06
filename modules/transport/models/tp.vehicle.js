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
            capacity: {datatype: DATATYPES.STRING, label: 'Tải trọng'},
            weight_capacity: {datatype: DATATYPES.FLOAT, label: 'Tải trọng (kg)', default: 0},
            volume_capacity: {datatype: DATATYPES.FLOAT, label: 'Dung tích (m³)', default: 0},
            warehouse: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.warehouse'}, label: 'Kho'},
            monthly_cost: {datatype: DATATYPES.FLOAT, label: 'Khấu hao/thuê xe tháng', default: 0},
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
const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class TpRouteArea extends Model {
    constructor(db){
        super("tp_route_area", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            route: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'tp.route'}, label: 'Tuyến'},
            province_id: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'res.address.entity'}, label: 'Tỉnh/Thành phố'},
            ward_id: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.address.entity'}, label: 'Xã/Phường'},
            active: {datatype: DATATYPES.BOOLEAN, default: true, label: 'Hoạt động'},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id,
            delete: auth.MANAGE.id,
        }
    }
}

module.exports = TpRouteArea;

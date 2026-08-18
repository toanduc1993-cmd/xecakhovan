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
            read: auth.ROUTE_MANAGE.id,
            write: auth.ROUTE_MANAGE.id,
            delete: true,
        }
    }

    async delete(...args){
        if (!this._user_can(auth.ROUTE_MANAGE.id) && !this._user_can(auth.ROUTE_DELETE.id)){
            throw new Error("Access denied");
        }
        return super.delete(...args);
    }
}

module.exports = TpRouteArea;

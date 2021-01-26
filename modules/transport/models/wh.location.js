const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
class WhLocation extends Model {
    constructor(db){
        super("wh_location", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            name: {datatype: "VARCHAR(100)", required: true, label: 'Tên'},
            code: {datatype: DATATYPES.SHORT_STRING, unique: true, required: true, label: 'Mã'},
            warehouse: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'wh.warehouse'}, label: 'Kho'}
        }, db);
        this.name = 'wh.location';
    }
    async write(args, options){
        return super.write(args, options);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id
        }
    }
}

module.exports = WhLocation;
const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class WhStorer extends Model {
    constructor(db){
        super("wh_storer", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            name: {datatype: "VARCHAR(100)", required: true, label: 'Tên'},
            code: {datatype: DATATYPES.SHORT_STRING, unique: true, required: true, label: 'Mã'},
            email: {datatype: DATATYPES.STRING, required: true, label: 'Email'},
            address: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.address'}, label: 'Địa chỉ'}
        }, db);
        this.name = 'wh.storer';
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id
        }
    }
    
    async write(args, options){
        return super.write(args, options);
    }
}

module.exports = WhStorer;
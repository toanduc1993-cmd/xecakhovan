const {Model, DATATYPES} = require('template-core').models;
const { ApiError } = require('../../api/errors');
const auth = require('../auth');
const required = true;
const utils =  require('template-core').utils;

class NhanhVNLocation extends Model {
    constructor(db){
        super("nhanhvn_location", {
            id: {pk: true,  datatype: DATATYPES.INTEGER, label: "Nhanh ID"},
            lilog_entity_id: {datatype: DATATYPES.INTEGER, label: "Lilog ID"},
        }, db);
    }
    
    permissions(){
        return {
            read: true,
        }
    }

}

module.exports = NhanhVNLocation;
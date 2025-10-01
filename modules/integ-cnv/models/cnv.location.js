const {Model, DATATYPES} = require('template-core').models;
const { ApiError } = require('../../api/errors');
const auth = require('../auth');
const required = true;
const utils =  require('template-core').utils;

class CNVocation extends Model {
    constructor(db){
        super("cnv_location", {
            id: {pk: true,  datatype: DATATYPES.STRING, label: "CNV Ward ID"},
            lilog_entity_id: {datatype: DATATYPES.INTEGER, label: "Lilog ID"},
        }, db);
    }
    
    permissions(){
        return {
            read: true,
        }
    }

}

module.exports = CNVocation;
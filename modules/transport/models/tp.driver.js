const Model= require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
class TpDriver extends Model {
    constructor(db){
        super("tp_driver", {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'res.party'}, label: 'ID'},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id,
            delete: auth.DELETE.id,
        }
    }
}

module.exports = TpDriver;
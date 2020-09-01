const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class AgencyAccount extends Model {
    constructor(db, tier){
        let user = db.getModel("user");
        super("catsale_agency_user", {
            agency: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: tier}},
            user: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: user}}
        }, db);
    }
}

class Agency extends Model {
    constructor(db){
        //co luu level hay khong, thong tin nay khong de cap nhat neu co thay doi
        //thong tin nay huu ich trong nhieu tac vu khac nhau.
        super("catsale_agency", {
            id: {pk: true, datatype: "serial"},
            name: {datatype: "VARCHAR(100)", required: true},
            active: {datatype: DATATYPES.BOOLEAN, required: true},
            parent: {datatype: DATATYPES.INTEGER, relationship: {model: "self"}},
            code: {datatype: DATATYPES.SHORT_STRING, required: true, unique: true},
        }, db);

        this.account = new AgencyAccount(db, this);
        db.register_instance("catsale.agency.user",this.account);
    }

    permissions(){
        return{
            write: auth.MANAGE.id,
        }
    }
}

module.exports = Agency;
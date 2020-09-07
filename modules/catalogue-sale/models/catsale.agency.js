const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

/**
 * Chi co the tao moi record ma khong the sua.
 * Khi co thay doi ve don vi quan ly, thi set active cua cac ban ghi cu ve false,
 * va tao cac ban ghi moi.
 * 
 * Mot user chi co the co 1 ban ghi active ma thoi. neu khong thi khong the tinh duoc
 * hoa hong cho cac cap.
 */
class AgencyAccount extends Model {
    constructor(db, tier){
        let user = db.getModel("user");
        super("catsale_agency_user", {
            id: {pk: true, datatype: "serial"},
            user: {datatype: DATATYPES.INTEGER, relationship: {model: user}},
            tier1: {datatype: DATATYPES.INTEGER, relationship: {model: tier}},
            tier2: {datatype: DATATYPES.INTEGER, relationship: {model: tier}},
            tier3: {datatype: DATATYPES.INTEGER, relationship: {model: tier}},
            tier4: {datatype: DATATYPES.INTEGER, relationship: {model: tier}},
            tier5: {datatype: DATATYPES.INTEGER, relationship: {model: tier}},
            active: {datatype: DATATYPES.BOOLEAN, required: true}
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
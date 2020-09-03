const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class AgencyCommission extends Model {
    constructor(db){
        let Commission = db.getModel("catsale.product.commission");
        let Agency = db.getModel("catsale.agency");
        super("catsale_agency_commission", {
            agency: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: Agency}},
            commission: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: Commission}},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, required: true},
        }, db);
    }
}

class TierCommission extends Model {
    constructor(db){
        let Commission = db.getModel("catsale.product.commission");
        let Tier = db.getModel("catsale.tier");
        super("catsale_tier_commission", {
            tier: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: Tier}},
            commission: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: Commission}},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, required: true},
        }, db);
    }
}

class ProductCommission extends Model {
    constructor(db){
        let Product = db.getModel("product");
        super("catsale_product_commission", {
            id: {pk: true, datatype: "serial"},
            product: {datatype: DATATYPES.INTEGER, relationship: {model: Product}},
            commission: {datatype: DATATYPES.INTEGER, required: true},
        }, db);

        this.agency = new AgencyCommission(db);
        this.tier = new TierCommission(db);

        db.register_instance("catsale.commission.agency", this.agency);
        db.register_instance("catsale.commission.tier", this.tier);
    }

    permissions(){
        return {
            write: auth.MANAGE_COMMISSION_POLICY.id,
            read: true
        }
    }
}



module.exports = ProductCommission;
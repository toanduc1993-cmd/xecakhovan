const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

/**
 * Map request user to customer
 */
class DMSCustomer extends Model {
    constructor(db){
        super("dms_lilog_customer", {
            id: {pk: true,  datatype: DATATYPES.STRING, label: "DMS User Code"},
            customer: {datatype: DATATYPES.INTEGER, required: true, label: "Lilog Customer", relationship: {model: 'wh.customer'}},
        }, db)
    }
    permissions(){
        return {
            read: auth.MANAGE,
            write: auth.MANAGE,
        }
    }

    async get_customer(customer_code, usercode){
        try {
            const Customer = this.db.getModel('wh.customer');
            let cust = await Customer.first([['code', '=', customer_code]]);
            if (cust){
                return cust;
            }else{
                let map = await this.findById(usercode);
                cust = await Customer.findById(map.customer);
            }
            return cust;
        } catch (error) {
            return null;
            //throw new Error('Cannot find customer for "' + usercode + '"');    
        }
    }
}

module.exports = DMSCustomer;
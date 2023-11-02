const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

/**
 * Map request user to customer
 */
class DMSCustomer extends Model {
    constructor(db){
        super("dms_lilog_customer", {
            id: {datatype: DATATYPES.INTEGER, pk: true, required: true, label: "Lilog Customer", relationship: {model: 'wh.customer'}},
            dms_code: {datatype: DATATYPES.STRING, label: "DMS User Code"},
            last_sync: {datatype: DATATYPES.TIMESTAMPTZ, label: "Đồng bộ lúc"},
            message: {datatype: DATATYPES.STRING_LONG, label: "Message"},
        }, db)
    }
    permissions(){
        return {
            read: auth.MANAGE,
            write: auth.MANAGE,
            push: auth.MANAGE,
        }
    }

    async push(data = {}){
        await this.db.createJob('dms-customer', data, {
            attempts: 5,
            jobId: `dms-customer-sync-${data.id}`,
            removeOnFail: true,
            removeOnComplete: true,
        });
        return true;
    }

    async write(args, opts={}){
        const r = await this._write(args, opts);
        this.db.publish('dms.update', JSON.stringify({type: 'customer', id: r.id}));
        return r;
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
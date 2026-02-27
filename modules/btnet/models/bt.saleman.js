const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class BtnetSaleman extends Model {
    constructor(db){
        super("bt_saleman", {
            id: {pk: true, datatype: DATATYPES.INTEGER, label: "User Id", relationship: {model: 'user'}},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            profile: true,
            create_order: auth.CREATE_ORDER,
        }
    }

    async profile(){
        const WarehouseUser = this.db.getModel('wh.warehouse.user', this.context);
        const warehouses = await WarehouseUser.mine();
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        const storers = await StorerUser.mine();
        const Settings = this.db.getModel('res.setting', this.context);
        let sale_price = await Settings.readInt('bt.saleman.sale_price', 0);
        return {
            name: this.user.name,
            mobile: this.user.mobile,
            email: this.user.email,
            warehouses,
            storers,
            sale_price
        }
    }

    /**
     * hàm này sẽ tạo đơn bán.
     */
    async create_order(order) {
        const Order = this.db.getModel('sale.order');
        const Customer = this.db.getModel('wh.customer');
        this.log.debug({
            order
        }, 'btnet create order');

        const required = [
            'customer', 'owner', 'sale_price', 'address', 'lines'
        ];
        for(let r of required){
            if (!order[r]){
                throw new Error(`${r} is required`);
            }
        }

        let lines = [];
        for (let line of order.lines) {
            lines.push({
                product: line.product,
                quantity: line.quantity,
                price: line.price,
                discount: 0,
                discount_rate: 0,
                vat: 0,
                issued: 0,
                unit: line.unit,
                promotion_status: 0,
                issue_code: 1, 
                meta: {
                }
            })
        }
        //TODO: ctkm tinh sao?
        const customer = await Customer.findById(order.customer);
        return Order.write({
            //_skip_promotion: true,
            customer: order.customer,
            status: 1,
            payment_method: 5, //Khac
            payment_status: 1,
            discount: 0,
            discount_rate: 0,

            billing_name: customer.billing_name,
            billing_address: customer.address,
            billing_notes: '',

            shipping_name: customer.name,
            shipping_address: order.address,
            shipping_notes: '',
            shipping_mobile: order.mobile || customer.contact_number,

            sale_price: order.sale_price,
            created_by: this.user ? this.user.username : 'bt_saleman',
            owner: order.owner,
            notes: 'BTNET Saleman',
            support: null,
            received: 0,
            cod_amount: 0,
            promotion_status: 0,
            meta: {
                channel: 'bt.saleman'
            },
            receivables: [],
            lines
        }, { 
            _allow_expired_sale_price: true,
        });
    }
}

module.exports = BtnetSaleman;
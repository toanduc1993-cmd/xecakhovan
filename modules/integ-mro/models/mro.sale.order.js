const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const MROClient = require('../../../services/mro_sudo');

class MROSaleOrder extends Model {
    constructor(db){
        super("mro_sale_order", {
            id: {pk: true,  datatype: DATATYPES.INTEGER, label: "ID"},
            code: {datatype: DATATYPES.STRING, required: true, label: "Mã MRO"},
            message: {datatype: DATATYPES.STRING_LONG, label: "Message"},
            lilog_id: {datatype: DATATYPES.INTEGER, label: "ID lilog", relationship: {model: 'sale.order', ondelete: 'CASCADE'}},
        }, db)
    }
    permissions(){
        return {
            read: auth.MANAGE,
            write: false,
            pull: auth.MANAGE.id,
        }
    }

    async init(){
        await super.init();
        await this.pool.query(`CREATE UNIQUE INDEX idx_unique_lilog_id ON ${this.tableName} (lilog_id) WHERE lilog_id > 0`);
    }

    /**
     * 1: {text: 'COD - Thu tiền khi giao hàng'},
        2: {text: 'Chuyển khoản trước'},
        4: {text: 'Chuyển khoản sau khi giao hàng'},
        3: {text: 'Công nợ'},
        5: {text: 'Khác'},
     * @param {*} p 
     * @returns 
     */
    to_lilog_payment_method(p){
        switch(p){
            case 1: return 2;
            case 3: return 1;
            default: return 5;
        }
    }

    /**
     *  Trangj thais LILOG
     *  1:  { text: 'Mới', update: true, split: true},
        10: { text: 'Cần gom hàng', payment: true, prepaid: true},
        20: { text: 'Đã xác nhận', update: true, split: true, prepaid: true},
        30: { text: 'Đã duyệt', payment: true, prepaid: true},
        31: { text: 'Đã tách', payment: true, prepaid: true},
        32: { text: 'Đã yêu cầu XK', payment: true, prepaid: false},
        40: { text: 'Đã xuất một phần', payment: true},
        50: { text: 'Đã xuất kho', payment: true},
        60: { text: 'Đang giao', payment: true},
        61: { text: 'Đã giao', payment: true},
        62: { text: 'Bị trả lại', payment: true},
        63: { text: 'Đã giao một phần', payment: true},
        80: { text: 'Hoàn thành', payment: true},
        90: { text: 'Hủy'},

        Trạng thái MRO
        1 => 'Đơn hàng mới',
        11=> 'Đã xác nhận',
        2 => 'Đang giao',
        3 => 'Huỷ',
        4 => 'Thành công',
     * 
     */
    /**
     * 
     * @param {*} status 
     * @returns 
     */
    to_mro_status(status, def){
        switch(status){
            case 1: return 1;
            case 20: return 11;
            case 60:
                return 2;
            case 80: return 4;
            case 90: return 3;
            default: return undefined;
        }
    }
    /**
     * 1: {text: 'Chưa thanh toán'},
        20: {text: 'Đã thanh toán 1 phần'},
        80: {text: 'Đã thanh toán'},
     */
    /**
     * 
     * @param {*} status 
     * @returns 
     */
    to_mro_payment_status(status){
        switch(status){
            case 20:
            case 1: return 0;
            case 80: return 1;
            default: return 0;
        }
    }

    async _do_sync_orders(){
        let locker = await this.db.lock('update-super-mro-order', 60000);
        try {
            let context = {
                user: {username: 'system', admin: true}
            }
            const Setting = this.db.getModel('res.setting');
            const Order = this.db.getModel('sale.order', context);
            const ProductMap = this.db.getModel('mro.product');
            const MROAddress = this.db.getModel('mro.address');
            const Customer = this.db.getModel('wh.customer');
    
            let config = await Setting.read_to_object('integ.mro');
            let client = await MROClient.create_instance(this.db);
             
            const page_size = 20;
            let skip = config['integ.mro.skip_orders'];
            let page = Math.floor(skip / page_size);
            const last_order = await this.first([['lilog_id', '>', 0]], {orderBy: ['id', 'desc']});
            const default_owner = config['integ.mro.default_owner'];
            const sale_price_id = config['integ.mro.default_sale_price'];
            const min_order_id  = config['integ.mro.min_order_id'];
            const last_id = last_order ? Math.max(last_order.id, min_order_id) : min_order_id;

            this.log.debug({
                last_id,
                default_owner,
                sale_price_id,
                page,
                page_size
            }, 'update mro orders');
            while(true){
                let orders = await client.orders({limit: page_size, page});
                if (orders.length < 1){
                    break;
                }
                this.log.info({order_count: orders.length}, 'update orders');
                for(let order of orders){
                    if (order.id <= last_id) continue;
                    if (order.status != 1) continue;
                    try {
                        let lines = [];
                        for(let line of order.order_details){
                            let product = await ProductMap.get_product(line.product_id);
                            lines.push({
                                product: product.id,
                                quantity: line.quantity,
                                price: line.price,
                                discount: 0,
                                discount_rate: 0,
                                vat: 0,
                                issued: 0,
                                unit: product.default_uom,
                                promotion_status: 0,
                                issue_code: 0,
                            })
                        }
                        let address = await MROAddress.get_address({ward_id: order.customer_ward_id, line1: order.customer_address});
                        //TODO: Lấy khách hàng
                        if (order.customer_phone){
                            order.customer_phone = order.customer_phone.trim();
                        }
                        let customers = await Customer.search([['contact_number', 'IEQ', order.customer_phone]]);
                        let customer;
                        if (customers.length == 1){
                            customer = customers[0].id;
                        }else if (customers.length < 1){
                            let cust = await Customer.write({
                                name: order.customer_name,
                                email: order.customer_email,
                                contact_number: order.customer_phone,
                                address: address.id,
                                address_raw: '',
                                tax_code: null,
                                notes: 'Tự động tạo từ đơn hàng MRO ' + order.code,
                            });
                            customer = cust.id;
                        }else{
                            customer = await Setting.readInt('integ.mro.default_customer', 1);
                        }
                        let lilog_order = await Order.write({
                            customer,
                            status: 1,
                            payment_method: this.to_lilog_payment_method(order.payment_method),
                            payment_status: 1,
                            discount: 0,
                            discount_rate: 0,
    
                            billing_name: order.customer_name,
                            billing_address: address.id,
                            billing_notes: '',
                            
                            shipping_name: order.customer_name,
                            shipping_address: address.id,
                            shipping_notes: order.note,
                            shipping_mobile: order.customer_phone,
    
                            sale_price: sale_price_id,
                            created_by: 'super-mro-api',
                            owner: default_owner,
                            notes: order.code + ' ' + order.note,
                            received: 0,
                            cod_amount: 0,
                            promotion_status: 0,
                            meta: {mro_order_id: order.id, mro_order_code: order.code},
                            receivables: [],
                            lines
                        }, {_allow_expired_sale_price: true});
                        await this.write({
                            id: order.id,
                            code: order.code,
                            message: 'OK',
                            lilog_id: lilog_order.id
                        });
                    } catch (error) {
                        this.db.log('system', 'Pull Order From MRO ' + error.message, 'integ.mro.mro.error', {order, stack: error.stack});
                        await this.write({
                            id: order.id,
                            code: order.code,
                            message: error.message,
                            lilog_id: null
                        });
                    }
                }
                skip = page * page_size;
                Setting.write({id: 'integ.mro.skip_orders', _value: skip});
                page++;
                locker.extend(10000);
            }
            this.log.info('order synced');
        } catch (error) {
            this.log.error({error_msg: error.message}, 'pulling order failed with error');
            throw error;            
        } finally{
            locker.unlock();
        }
    }
    async pull(){
        this._do_sync_orders().catch(err => {
            this.log.error({stack: err.stack}, err.message)
        });
        return true;
    }
}

module.exports = MROSaleOrder;
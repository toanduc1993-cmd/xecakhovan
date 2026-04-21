const { Model, DATATYPES } = require('template-core').models;
const { ApiError } = require('../../api/errors');
const auth = require('../auth');
const moment = require('moment');
const utils = require('template-core').utils;

class CNVSaleOrder extends Model {
    constructor(db) {
        super("cnv_sale_order", {
            id: { pk: true, datatype: DATATYPES.STRING, label: "CNV ID" },
            message: { datatype: DATATYPES.STRING_LONG, label: "Message" },
            inventory: { datatype: DATATYPES.INTEGER, label: "ID YCXK", relationship: { model: 'wh.inventory', ondelete: 'CASCADE' } },
            lilog_id: { datatype: DATATYPES.INTEGER, label: "ID lilog", relationship: { model: 'sale.order', ondelete: 'CASCADE' } },
            raw: {datatype: DATATYPES.JSONB, label: "CNV Raw Order"},
        }, db)
    }
    permissions() {
        return {
            read: auth.MANAGE,
            write: false,
            pull: auth.MANAGE.id,
            create: auth.CREATE_ORDER,
            create_note: auth.CREATE_ORDER,
        }
    }

    async get_customer(order, provider){
        const Customer = this.db.getModel('wh.customer');
        let customer = await Customer.first([['contact_number', '=', order.customer.phone]]);
        if (!customer){
            let addr = order.customer.addresses.find(a => a.default) || order.customer.addresses[0] || {};
            customer = {
                contact_number: order.customer.phone,
                name: `${order.customer.last_name} ${order.customer.first_name}`,
                email: '',
                address_raw: `${addr.address1}, ${addr.ward_name}, ${addr.district_name}, ${addr.province_name}`,
                notes: `CNV#${order.customer.id}`
            }
            const MapAddress = this.db.getModel('cnv.location');
            const Address = this.db.getModel('res.address');
            if (addr && addr.ward_code){
                const map = await MapAddress.findById(addr.ward_code);
                if (map){
                    const a = await Address.find_or_create({ ward_id: map.lilog_entity_id, line1: addr.address1 });
                    customer.address = a.id;
                }
            }
            
            let c = await Customer.write(customer)
            customer.id = c.id;
        }
        return customer;
    }
    async handle_webhook(data, provider){
        if (data.status == 'PROCESSING' && (data.event == 'orderUpdate' || data.event == 'orderCreate')){
            const order = await provider.get_order(data.id);
            return this.create(order.order, provider);
        }
    }

    async pull(day){
        const ServiceProvider = this.db.getModel('sys.service.provider');
        const Setting = this.db.getModel('res.setting');
        const client_id = await Setting.readStr('integ.cnv.client')
        let client = await ServiceProvider.get_provider(client_id);
        let that = this;
        async function do_pull_orders(page=1){
            const orders = await client.get_orders({
                statuses: ['Confirmed'], 
                updatedDateTimeFrom: moment().add(-2, 'days').format('YYYY-MM-DD 00:00:00'),
                page,
            });
            for(let order of Object.values(orders.orders)){
                await that.create(order, client).catch(e => {
                    that.log.error({order, category: 'integ-cnv.error', stack: e.stack}, e.message);
                });
            }
            if (orders.totalPages > orders.page){
                await do_pull_orders(page + 1);
            }
        }

        do_pull_orders(1).catch(e => { this.log.error({err: e.message}, 'cnv order pull failed'); });
        return true;
    }

    /**
     * hàm này sẽ tạo đơn bán.
     */
    async create(order, provider) {
        if (order.confirmed_status != 'confirmed'){
            return false;
        }
        if (order.cancelled_status != 'uncancelled'){
            return false;
        }

        const Setting = this.db.getModel('res.setting');
        const Order = this.db.getModel('sale.order', {user: {admin: true, username: "cnv"}});
        const Address = this.db.getModel('res.address');
        const NProduct = this.db.getModel('cnv.product');

        let config = await Setting.read_to_object('integ.cnv');
        const default_owner = config['integ.cnv.default_owner'];
        const sale_price_id = config['integ.cnv.default_sale_price'];

        this.log.debug({
            order
        }, 'incoming cnv orders');

        //LOCK?
        const exist = await this.first([['id', '=', order.id]]);
        if (exist) {
            if (exist.lilog_id > 0) {
                return false;
            }
        }
        let lines = [];
        for (let line of order.line_items) {
            let nproduct = await NProduct.first([['sku', '=', line.sku]]);
            if (!nproduct) {
                throw new ApiError("Product not found: " + line.sku);
            }
            const qty = parseFloat(line.quantity);
            const final_price = parseFloat(line.price) - utils.round(line.total_discount / qty, 3);
            let line_discount_rate = 0;
            if (line.buyXgetY && line.buyXgetY.value_discounted){
                line_discount_rate = line.buyXgetY.value_discounted;
            }
            lines.push({
                product: nproduct.product,
                quantity: qty,
                price: parseFloat(line.price),
                discount: utils.round(line.total_discount / qty, 3),
                discount_rate: line_discount_rate,
                vat: 0,
                issued: 0,
                unit: nproduct.unit,
                promotion_status: 0,
                issue_code: final_price > 0 ? 0 : 1, 
                meta: {
                }
            })
        }
        //tim dia chi.
        //CNV đang dùng địa chỉ 3 cấp. Không thể map vào địa chỉ lilog được.
        const MapAddress = this.db.getModel('cnv.location');

        const receivables = [];
        if (order.shipment_fee > 0) {
            receivables.push({
                "category": "THK00001",
                "reason": "Phí vận chuyển",
                "amount": order.shipment_fee
            })
        }

        //Tim khach hang bằng sdt
        const customer = await this.get_customer(order, provider);
        let ship_address_text = '';
        if (order.shipping_address.address1){
            ship_address_text = `${order.shipping_address.address1} ${order.shipping_address.ward_name} ${order.shipping_address.district_name} ${order.shipping_address.province_name}`;
        }else{
            ship_address_text = customer.address_raw;
        }

        let address_id;
        if (order.shipping_address && order.shipping_address.ward_code){
            const map = await MapAddress.findById(order.shipping_address.ward_code);
            if (map){
                const addr = await Address.find_or_create({ ward_id: map.lilog_entity_id, line1: order.shipping_address.address1 });
                address_id = addr.id;
                ship_address_text = '';
            }
        }

        let lilog_order = await Order.write({
            _skip_promotion: config['integ.cnv.disable_promotion'] == 'true',
            customer: customer.id,
            status: 1,
            payment_method: 5, //Khac
            payment_status: 1,
            discount: order.total_discounts || 0,
            discount_rate: 0,

            billing_name: customer.billing_name || `${order.customer.first_name} ${order.customer.last_name}`,
            billing_address: customer.address,
            billing_notes: '',

            shipping_name: `${order.shipping_address.first_name || order.customer.first_name} ${order.shipping_address.last_name || order.customer.last_name}`,
            shipping_address: address_id,
            shipping_notes: ship_address_text,
            shipping_mobile: order.shipping_address.phone || order.customer.phone,

            sale_price: sale_price_id,
            created_by: 'cnv',
            owner: order.owner ? order.owner : default_owner,
            notes: `CNV#${order.name}\n${order.note}`,
            support: order.sale_support,
            received: 0,
            cod_amount: 0,
            promotion_status: 0,
            meta: {
                cnv_order_code: order.id,
                //customer_group: customer.group,
            },
            receivables,
            lines
        }, { 
            _allow_expired_sale_price: true,
        });
        await Order._write({
            id: lilog_order.id,
            status: Order.STATUS.CONFIRMED
        });
        await this.write({
            id: order.id,
            message: 'OK',
            lilog_id: lilog_order.id,
            raw: order,
        });
        return {
            order_id: lilog_order.id
        }
    }
}

module.exports = CNVSaleOrder;
const { Model, DATATYPES } = require('template-core').models;
const { ApiError } = require('../../api/errors');
const auth = require('../auth');
const moment = require('moment');
const utils = require('template-core').utils;

class NhanhVNSaleOrder extends Model {
    constructor(db) {
        super("nhanhvn_sale_order", {
            id: { pk: true, datatype: DATATYPES.STRING, label: "Nhanh ID" },
            message: { datatype: DATATYPES.STRING_LONG, label: "Message" },
            inventory: { datatype: DATATYPES.INTEGER, label: "ID YCXK", relationship: { model: 'wh.inventory', ondelete: 'CASCADE' } },
            lilog_id: { datatype: DATATYPES.INTEGER, label: "ID lilog", relationship: { model: 'sale.order', ondelete: 'CASCADE' } },
            raw: {datatype: DATATYPES.JSONB, label: "Nhanh Raw Order"},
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
        let customer = await Customer.first([['contact_number', '=', order.customerMobile]]);
        if (!customer){
            customer = {
                contact_number: order.customerMobile,
                name: order.customerName,
                email: order.customerEmail,
                address_raw: `${order.customerAddress}, ${order.customerWard}, ${order.customerDistrict}, ${order.customerCity}`,
                notes: `Nhanh.vn#${order.customerId}`
            }
            let c = await Customer.write(customer)
            customer.id = c.id;
        }
        if (provider){
            //lấy full thông tin khách hàng để gắn nhóm.
            let res = await provider.get_customers({id: order.customerId});
            let nhanh_customer = res.customers[order.customerId];
            if (nhanh_customer){
                customer.group = nhanh_customer.group;
                const CustomerGroup = this.db.getModel('sale.customer.group');
                const group  = await CustomerGroup.first([['name', '=', nhanh_customer.group]]);
                if (group){
                    const GroupMember = this.db.getModel('sale.customer.group.member');
                    const exist = GroupMember.first([
                        ['customer', '=', customer.id],
                        ['customer_group', '=', group.id]
                    ]);
                    if (!exist){
                        await GroupMember.write({
                            customer: customer.id,
                            customer_group: group.id,
                        }).catch(e => {});
                    }
                }
            }
        }
        return customer;
    }
    async handle_webhook(data, provider){
        if (data.event == 'orderUpdate'){
            if (data.data.status == 'Confirmed'){
                const orders = await provider.get_orders({id: data.data.orderId});
                const order = orders.orders[data.data.orderId];
                return this.create(order, provider);
            }else if (data.data.status == 'Canceled'){
                const norder = await this.findById(data.data.orderId);
                const Order = this.db.getModel('sale.order');
                await Order._might_set_status(norder.lilog_id, Order.STATUS.CANCELED, 'Hủy từ nhanh.vn');
                return true;
            }
        }
    }

    async pull(day){
        const ServiceProvider = this.db.getModel('sys.service.provider');
        const Setting = this.db.getModel('res.setting');
        const client_id = await Setting.readStr('integ.nhanhvn.client')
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
                    that.log.error({order, category: 'integ-nhanhvn.error', stack: e.stack}, e.message);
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
        if (order.statusCode != 'Confirmed'){
            return false;
        }

        const Setting = this.db.getModel('res.setting');
        const Order = this.db.getModel('sale.order', {user: {admin: true, username: "nhanh.vn"}});
        const Address = this.db.getModel('res.address');
        const NProduct = this.db.getModel('nhanhvn.product');

        let config = await Setting.read_to_object('integ.nhanhvn');
        const default_owner = config['integ.nhanhvn.default_owner'];
        const sale_price_id = config['integ.nhanhvn.default_sale_price'];
        const default_customer = config['integ.nhanhvn.default_customer'];

        this.log.debug({
            order
        }, 'incoming nhanhvn orders');

        //LOCK?
        const exist = await this.first([['id', '=', order.id]]);
        if (exist) {
            if (exist.lilog_id > 0) {
                return false;
            }
        }
        let lines = [];
        for (let line of order.products) {
            let nproduct = await NProduct.first([['sku', '=', line.productCode]]);
            if (!nproduct) {
                throw new ApiError("Product not found: " + line.productCode);
            }
            lines.push({
                product: nproduct.product,
                quantity: parseFloat(line.quantity),
                price: parseFloat(line.price),
                discount: line.discount,
                discount_rate: 0,
                vat: line.vat,
                issued: 0,
                unit: nproduct.unit,
                promotion_status: 0,
                issue_code: 0,
                meta: {
                }
            })
        }
        //tim dia chi.
        //map dia chi cua nhanh sang dia chi cua lilog.
        const MapAddress = this.db.getModel('nhanhvn.location');
        const map = await MapAddress.findById(order.shipToWardLocationId);
        const lilog_address = await Address.find_or_create({ ward_id: map.lilog_entity_id, line1: order.customerAddress });

        const receivables = [];
        if (order.customerShipFee > 0) {
            receivables.push({
                "category": "THK00001",
                "reason": "Phí vận chuyển",
                "amount": order.customerShipFee
            })
        }

        //Tim khach hang bằng sdt
        const customer = await this.get_customer(order, provider);

        let lilog_order = await Order.write({
            _skip_promotion: config['integ.nhanhvn.disable_promotion'] == 'true',
            customer: customer.id,
            status: 1,
            payment_method: 5, //Khac
            payment_status: 1,
            discount: 0,
            discount_rate: 0,

            billing_name: customer.billing_name || order.customerName,
            billing_address: lilog_address.id,
            billing_notes: order.description,

            shipping_name: order.customerName,
            shipping_address: lilog_address.id,
            shipping_notes: order.description,
            shipping_mobile: order.customerMobile,

            sale_price: sale_price_id,
            created_by: 'nhanhvn',
            owner: default_owner,
            notes: `Nhanh.vn#${order.id} ${customer.group || ''}`,
            received: 0,
            cod_amount: 0,
            promotion_status: 0,
            meta: {
                nhanhvn_order_code: order.id,
                customer_group: customer.group,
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

module.exports = NhanhVNSaleOrder;
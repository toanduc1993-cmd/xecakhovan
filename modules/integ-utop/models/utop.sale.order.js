const { Model, DATATYPES } = require('template-core').models;
const { ApiError } = require('../../api/errors');
const auth = require('../auth');
const moment = require('moment');
const utils = require('template-core').utils;

class UtopSaleOrder extends Model {
    constructor(db) {
        super("utop_sale_order", {
            id: { pk: true, datatype: DATATYPES.STRING, label: "Utop ID" },
            message: { datatype: DATATYPES.STRING_LONG, label: "Message" },
            lilog_id: { datatype: DATATYPES.INTEGER, label: "ID lilog", relationship: { model: 'sale.order', ondelete: 'CASCADE' } },
        }, db)
    }
    permissions() {
        return {
            read: auth.MANAGE,
            write: false,
            pull: auth.MANAGE.id,
            create: auth.CREATE_ORDER,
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

        Trạng thái DMS
        1 => 'Đơn hàng mới',
        11=> 'Đã xác nhận',
        2 => 'Đang giao',
        3 => 'Huỷ',
        4 => 'Thành công',
     * 
     */

    async to_lilog_payment_method(method) {
        switch (method){
            case 1:
            case 2:
            case 3:
            case 4:
                return method;
            default:
                return 5;
        }
    }

    async to_lilog_payment_status(status) {
        switch (status){
            case 1:
            case 20:
            case 80:
                return status;
            default:
                return 1;
        }
    }

    /**
     * UTOP sẽ gọi api này để tạo đơn
     */
    async create(order) {
        const Setting = this.db.getModel('res.setting');
        const Order = this.db.getModel('sale.order');
        const Product = this.db.getModel('product');
        const Address = this.db.getModel('res.address');

        let config = await Setting.read_to_object('integ.utop');
        const default_owner = config['integ.utop.default_owner'];
        const sale_price_id = config['integ.utop.default_sale_price'];
        const default_customer = config['integ.utop.default_customer'];

        this.log.debug({
            order
        }, 'create utop purchase orders');

        //đảm bảo chỉ có 1 worker
        const locker = await this.db.lock('create-utop-order: ' + order.code, 60000);

        let lilog_id = 0;
        const exist = await this.first([['id', '=', order.order]]);
        if (exist) {
            if (exist.lilog_id > 0) {
                return {
                    message: "Order existed"
                }
            }
        }

        try {
            let lines = [];
            for (let line of order.lines) {
                let product = await Product.first([['code', '=', line.sku]]);
                if (!product) {
                    throw new ApiError("Product not found");
                }
                lines.push({
                    product: product.id,
                    quantity: parseFloat(line.quantity),
                    price: parseFloat(line.price),
                    discount: utils.round((parseFloat(line.discount) || 0) / parseFloat(line.quantity), 1),
                    discount_rate: 0,
                    vat: 0,//TODO
                    issued: 0,
                    unit: product.default_uom,
                    promotion_status: 0,
                    issue_code: 0,
                    meta: {
                    }
                })
            }
            //tim dia chi.
            const billing_address = await Address.find_or_create({ ward_id: order.billing_ward_id, line1: order.billing_address });
            const shipping_address = await Address.find_or_create({ ward_id: order.shipping_ward_id, line1: order.shipping_address });

            const receivables = [];
            if (order.shipping_fee > 0) {
                receivables.push({
                    "category": "THK00001",
                    "reason": "Phí vận chuyển",
                    "amount": order.shipping_fee
                })
            }

            //Tim khach hang theo ma nguoi dat
            let customer = await Customer.get_customer(order.ma_ben_mua, order.ma_nv_dat);
            let lilog_order = await Order.write({
                _skip_promotion: config['integ.utop.disable_promotion'] == 'true',
                id: lilog_id,
                customer: customer || default_customer,
                status: 1,
                payment_method: this.to_lilog_payment_method(order.payment_method), //Khac
                payment_status: this.to_lilog_payment_status(order.payment_status),
                discount: order.order_discount,
                discount_rate: 0,

                billing_name: order.billing_name,
                billing_address: billing_address.id,
                billing_notes: order.billing_notes,

                shipping_name: order.shipping_name,
                shipping_address: shipping_address.id,
                shipping_notes: order.shipping_notes,
                shipping_mobile: order.shipping_mobile,

                sale_price: sale_price_id,
                created_by: this.user.username,
                owner: default_owner,
                notes: order.code,
                received: 0,
                cod_amount: 0,
                promotion_status: 0,
                meta: {
                    utop_order_code: order.code,
                    warehouse_number: order.warehouse_number,
                },
                receivables,
                lines
            }, { _allow_expired_sale_price: true });
            await this.write({
                id: order.code,
                message: 'OK',
                lilog_id: lilog_order.id
            });
        } catch (error) {
            this.db.log('system', 'DMS create Order ' + error.message, 'integ.utop.error', { order, stack: error.stack });
            await this.write({
                id: order.code,
                message: error.message,
                lilog_id: null
            });
            throw error;
        } finally {
            locker.unlock();
        }
    }
}

module.exports = UtopSaleOrder;
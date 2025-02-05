const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');
const moment = require('moment');
const utils = require('template-core').utils;

class DMSSaleOrder extends Model {
    constructor(db) {
        super("dms_sale_order", {
            id: { pk: true, datatype: DATATYPES.STRING, label: "DMS ID" },
            code: { datatype: DATATYPES.STRING, required: true, label: "Mã DMS" },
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
            create_sale_out: auth.CREATE_ORDER,
        }
    }

    async init() {
        await this.pool.query(`DROP INDEX IF EXISTS idx_unique_lilog_id`);
        await super.init();
        await this.pool.query(`CREATE UNIQUE INDEX idx_unique_lilog_id ON ${this.tableName} (lilog_id) WHERE lilog_id > 0`);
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
    /**
     * 
     * @param {*} status 
     * @returns 
     */
    to_dms_status(status, def) {
        switch (status) {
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
     * Lấy đơn mua (purchase request) từ hệ thống dms mobilework về.
     * Chỉ lấy các đơn chờ duyệt
     */
    async _do_sync_orders(args) {
        let locker = await this.db.lock('update-dms-purchase-orders', 60000);
        try {
            let context = {
                user: { username: 'system', admin: true }
            }
            const Setting = this.db.getModel('res.setting');
            const Order = this.db.getModel('sale.order', context);
            const ProductMap = this.db.getModel('dms.product');
            const Customer = this.db.getModel('dms.customer');


            const ServiceProvider = this.db.getModel('sys.service.provider');

            let config = await Setting.read_to_object('integ.dms');
            let client = await ServiceProvider.get_provider(config['integ.dms.client_openapi']);

            const page_size = 100;
            const default_owner = config['integ.dms.default_owner'];
            const sale_price_id = config['integ.dms.default_sale_price'];
            const default_address = config['integ.dms.default_address'];
            const default_customer = config['integ.dms.default_customer'];

            this.log.debug({
                default_owner,
                sale_price_id,
                page_size
            }, 'update dms purchase orders');

            let page = 1;
            //lam sao de lay cac don hang dai ngay?
            let tomorrow = moment().add(1, 'day').format('DD/MM/YYYY');
            let yesterday = moment().add(-1, 'day').format('DD/MM/YYYY');
            if (args && args.fromdate) {
                yesterday = args.fromdate;
            }
            while (true) {
                let orders = await client.get_purchase_orders({
                    tu_ngay: yesterday,
                    den_ngay: tomorrow,
                    trang_thai_phieu: 'Chờ duyệt',
                    page_size,
                    page_number: page,
                });
                if (orders.length < 1) {
                    break;
                }
                this.log.info({ order_count: orders.length }, 'update orders');
                for (let order of orders) {
                    //không có id.
                    //if (order.id <= last_id) continue;
                    let lilog_id = 0;
                    const exist = await this.first([['code', '=', order.ma_phieu_ycmh]]);
                    if (exist) {
                        if (exist.lilog_id > 0) {
                            continue;
                        }
                        //truong hop nay dong bo loi => dong bo lai.
                    }

                    try {
                        let lines = [];
                        for (let line of order.san_pham) {
                            let product = await ProductMap.get_product(line);
                            lines.push({
                                product: product.id,
                                quantity: parseFloat(line.so_luong),
                                price: parseFloat(line.don_gia),
                                discount: utils.round((parseFloat(line.chiet_khau) || 0) / parseFloat(line.so_luong), 1),
                                discount_rate: 0,
                                vat: parseFloat(line.vat) || 0,
                                issued: 0,
                                unit: product.default_uom,
                                promotion_status: 0,
                                issue_code: 0,
                                meta: {
                                    dms_note: line.ghi_chu,
                                    dms_ctkm: line.ctkm,
                                    ma_kho_xuat: line.ma_kho_xuat,
                                }
                            })
                        }
                        for (let line of order.san_pham_km) {
                            line.ma_sp = line.ma_sp_km;
                            line.ten_dvt = line.ten_dvt_km;
                            let product = await ProductMap.get_product(line);
                            lines.push({
                                product: product.id,
                                quantity: parseFloat(line.so_luong_km),
                                price: 0,
                                discount: 0,
                                discount_rate: 0,
                                vat: 0,
                                issued: 0,
                                unit: product.default_uom,
                                promotion_status: 3, //sp km bang tay
                                issue_code: 1, //km
                                meta: {
                                    dms_note: line.ghi_chu,
                                    dms_ctkm: line.ctkm,
                                    ma_kho_xuat: line.ma_kho_xuat_km,
                                    dms_promotion: {},
                                }
                            })
                        }
                        //Tim khach hang theo ma nguoi dat
                        let customer = await Customer.get_customer(order.ma_ben_mua, order.ma_nv_dat);
                        let lilog_order = await Order.write({
                            _skip_promotion: config['integ.dms.disable_promotion'] == 'true',
                            id: lilog_id,
                            customer: customer ? customer.id : default_customer,
                            status: 1,
                            payment_method: 5, //Khac
                            payment_status: 1,
                            discount: 0,
                            discount_rate: 0,

                            billing_name: order.ten_ben_mua || order.nguoi_yc,
                            billing_address: customer ? customer.address : default_address,
                            billing_notes: '',

                            shipping_name: order.nguoi_yc,
                            shipping_address: customer ? customer.address : '',
                            shipping_notes: order.dia_chi,
                            shipping_mobile: order.sdt || '0',

                            sale_price: sale_price_id,
                            created_by: 'dms-api',
                            owner: default_owner,
                            notes: order.ma_phieu_ycmh + ' ' + order.dien_giai,
                            received: 0,
                            cod_amount: 0,
                            promotion_status: 0,
                            meta: { dms_order_code: order.ma_phieu_ycmh },
                            receivables: [],
                            lines
                        }, { _allow_expired_sale_price: true });
                        await this.write({
                            id: order.ma_phieu_ycmh,
                            code: order.ma_phieu_ycmh,
                            message: 'OK',
                            lilog_id: lilog_order.id
                        });
                    } catch (error) {
                        this.db.log('system', 'Pull Order From DMS ' + error.message, 'integ.dms.error', { order, stack: error.stack });
                        await this.write({
                            id: order.ma_phieu_ycmh,
                            code: order.ma_phieu_ycmh,
                            message: error.message,
                            lilog_id: null
                        });
                    }
                }
                page++;
                locker.extend(10000);
            }
            this.log.info('order synced');
        } catch (error) {
            this.log.error({ error_msg: error.message }, 'pulling order failed with error');
            throw error;
        } finally {
            locker.unlock();
        }
    }

    /**
     * DMS sẽ gọi api này để tạo đơn
     */
    async create(order) {
        let context = {
            user: { username: 'system', admin: true }
        }
        const Setting = this.db.getModel('res.setting');
        const Order = this.db.getModel('sale.order', context);
        const ProductMap = this.db.getModel('dms.product');
        const Customer = this.db.getModel('dms.customer');

        let config = await Setting.read_to_object('integ.dms');
        const default_owner = config['integ.dms.default_owner'];
        const sale_price_id = config['integ.dms.default_sale_price'];
        const default_address = config['integ.dms.default_address'];
        const default_customer = config['integ.dms.default_customer'];

        this.log.info({
            order
        }, 'create dms purchase orders');

        //đảm bảo chỉ có 1 worker
        const locker = await this.db.lock('create-dms-order: ' + order.ma_phieu_ycmh, 60000);

        let lilog_id = 0;
        const exist = await this.first([['code', '=', order.ma_phieu_ycmh]]);
        if (exist) {
            if (exist.lilog_id > 0) {
                return {
                    message: "Order existed"
                }
            }
        }

        try {
            let lines = [];
            for (let line of order.san_pham) {
                let product = await ProductMap.get_product(line);
                lines.push({
                    product: product.id,
                    quantity: parseFloat(line.so_luong),
                    price: parseFloat(line.don_gia),
                    discount: utils.round((parseFloat(line.chiet_khau) || 0) / parseFloat(line.so_luong), 1),
                    discount_rate: 0,
                    vat: parseFloat(line.vat) || 0,
                    issued: 0,
                    unit: product.default_uom,
                    promotion_status: 0,
                    issue_code: 0,
                    meta: {
                        lock_product: true, //khong doi san pham hay don vi tinh
                        dms_note: line.ghi_chu,
                        dms_ctkm: line.ctkm,
                        dms_product: line.ma_sp,
                        dms_unit: line.ten_dvt,
                        ma_kho_xuat: line.ma_kho_xuat,
                    }
                })
            }
            for (let line of order.san_pham_km) {
                let product = await ProductMap.get_product(line);
                lines.push({
                    product: product.id,
                    quantity: parseFloat(line.so_luong),
                    price: 0,
                    discount: 0,
                    discount_rate: 0,
                    vat: 0,
                    issued: 0,
                    unit: product.default_uom,
                    promotion_status: 3, //sp km bang tay
                    issue_code: 1, //km
                    meta: {
                        lock_product: true,
                        dms_note: line.ghi_chu,
                        dms_ctkm: line.ctkm,
                        dms_product: line.ma_sp,
                        dms_unit: line.ten_dvt,
                        ma_kho_xuat: line.ma_kho_xuat_km,
                        dms_promotion: {},
                    }
                })
            }
            //Tim khach hang theo ma nguoi dat
            let customer = await Customer.get_customer(order.ma_ben_mua, order.ma_nv_dat);
            let planned_date = moment(order.ngay_du_kien_giao_hang, "YYYY-MM-DD");

            let lilog_order = await Order.write({
                _skip_promotion: config['integ.dms.disable_promotion'] == 'true',
                id: lilog_id,
                customer: customer ? customer.id : default_customer,
                status: 1,
                payment_method: 5, //Khac
                payment_status: 1,
                discount: order.chiet_khau,
                discount_rate: 0,

                billing_name: order.ten_ben_mua || order.nguoi_yc,
                billing_address: customer ? customer.address: default_address,
                billing_notes: '',

                shipping_name: order.ten_ben_mua || order.nguoi_yc,
                shipping_address: customer ? customer.address: "",
                shipping_notes: order.dia_chi,
                shipping_mobile: order.sdt || '0',

                expected_delivery: planned_date.isValid() ? planned_date.toDate() : undefined,

                sale_price: sale_price_id,
                created_by: this.user ? this.user.username : 'dms-api',
                owner: default_owner,
                notes: order.ma_phieu_ycmh + ' ' + order.dien_giai,
                received: 0,
                cod_amount: 0,
                promotion_status: 0,
                meta: { dms_order_code: order.ma_phieu_ycmh },
                receivables: [],
                lines
            }, { _allow_expired_sale_price: true });
            await this.write({
                id: order.ma_phieu_ycmh,
                code: order.ma_phieu_ycmh,
                message: 'OK',
                lilog_id: lilog_order.id
            });
        } catch (error) {
            this.db.log('system', 'DMS create Order ' + error.message, 'integ.dms.error', { order, stack: error.stack });
            await this.write({
                id: order.ma_phieu_ycmh,
                code: order.ma_phieu_ycmh,
                message: error.message,
                lilog_id: null
            });
            throw error;
        } finally {
            locker.unlock();
        }
    }

    async create_sale_out(order){
        const Setting = this.db.getModel('res.setting');
        const Order = this.db.getModel('sale.order', this.context);
        const ProductMap = this.db.getModel('dms.product');
        const Customer = this.db.getModel('dms.customer');

        let config = await Setting.read_to_object('integ.dms');
        const default_owner = config['integ.dms.default_owner'];
        const sale_price_id = config['integ.dms.default_sale_price'];
        const default_address = config['integ.dms.default_address'];
        const default_customer = config['integ.dms.default_customer'];

        this.log.info({
            order
        }, 'create dms sale out orders');

        //đảm bảo chỉ có 1 worker
        const locker = await this.db.lock('create-dms-order: ' + order.ma_phieu, 60000);

        let lilog_id = 0;
        const exist = await this.first([['code', '=', order.ma_phieu]]);
        if (exist) {
            if (exist.lilog_id > 0) {
                return {
                    message: "Order existed"
                }
            }
        }

        try {
            let lines = [];
            for (let line of order.san_pham) {
                let product = await ProductMap.get_product(line);
                if (line.is_km){
                    line.don_gia = 0;
                    line.chiet_khau = 0;
                    line.vat = 0;
                }
                let l = {
                    product: product.id,
                    quantity: parseFloat(line.so_luong),
                    price: parseFloat(line.don_gia),
                    discount: utils.round((parseFloat(line.chiet_khau) || 0) / parseFloat(line.so_luong), 1),
                    discount_rate: 0,
                    vat: parseFloat(line.vat) || 0,
                    issued: 0,
                    unit: product.default_uom,
                    promotion_status: 0,
                    issue_code: 0,
                    meta: {
                        lock_product: true, //khong doi san pham hay don vi tinh
                        dms_note: line.ghi_chu,
                        dms_ctkm: line.ctkm,
                        dms_product: line.ma_sp,
                        dms_unit: line.ten_dvt,
                        ma_kho_xuat: line.ma_kho_xuat,
                    }
                }
                if (line.is_km){
                    l.promotion_status = 3; //sp km bang tay
                    l.issue_code = 1; //km
                    l.meta.dms_promotion = {};
                }
                lines.push(l);
            }
            //Tim khach hang theo ma nguoi dat
            let customer = await Customer.get_customer(order.ma_kh, order.ma_nv_dat);
            //tạo mới khách hàng nếu cần.
            if (!customer){
                const LilogCustomer = this.db.getModel('wh.customer');
                customer = await LilogCustomer.write({
                    name: order.ten_kh || ('KH ' + order.sdt),
                    contact_number: order.sdt,
                    address_raw: order.dia_chi,
                    notes: 'Tạo từ DMS ' + order.ma_kh,
                    meta: {
                        dms_code: order.ma_kh
                    }
                });
                await Customer.write({
                    id: customer.id,
                    dms_code: order.ma_kh,
                    message: 'OK',
                    last_sync: new Date()
                });
            }
            //tìm người phụ trách
            const User = this.db.getModel('user');
            const user = await User.first([['name', '=', order.ten_nguoi_dat]]);

            let planned_date = moment(order.ngay_du_kien_giao_hang, "YYYY-MM-DD");

            let lilog_order = await Order.write({
                _skip_promotion: config['integ.dms.disable_promotion'] == 'true',
                id: lilog_id,
                customer: customer ? customer.id : default_customer,
                status: 1,
                payment_method: 5, //Khac
                payment_status: 1,
                discount: order.ck_don_hang,
                discount_rate: 0,

                billing_name: order.ten_kh || order.ten_nguoi_dat,
                billing_address: customer ? customer.address: default_address,
                billing_notes: '',

                shipping_name: order.ten_kh || order.ten_nguoi_dat,
                shipping_address: customer ? customer.address: "",
                shipping_notes: order.dia_chi,
                shipping_mobile: order.sdt || '0',

                expected_delivery: planned_date.isValid() ? planned_date.toDate() : undefined,

                sale_price: sale_price_id,
                created_by: this.user ? this.user.username : 'dms-api',
                support: user ? user.party_id : undefined,
                owner: default_owner,
                notes: order.ma_phieu + ' ' + order.dien_giai,
                received: 0,
                cod_amount: 0,
                promotion_status: 0,
                meta: { 
                    nhanhvn_push: 'dms_saleout', //đánh dấu để đẩy đơn này sang nhanhvn
                    dms_order_sale_code: order.ma_phieu 
                },
                receivables: [],
                lines
            }, { _allow_expired_sale_price: true });
            await Order._write({
                id: lilog_order.id,
                status: Order.STATUS.APPROVED
            });
            await this.write({
                id: order.ma_phieu,
                code: order.ma_phieu,
                message: 'OK',
                lilog_id: lilog_order.id
            });
        } catch (error) {
            this.db.log('system', 'DMS create Order Sale ' + error.message, 'integ.dms.error', { order, stack: error.stack });
            await this.write({
                id: order.ma_phieu,
                code: order.ma_phieu,
                message: error.message,
                lilog_id: null
            });
            throw error;
        } finally {
            locker.unlock();
        }
    }

    async pull(args) {
        this._do_sync_orders(args).catch(err => {
            this.log.error({ stack: err.stack }, err.message)
        });
        return true;
    }
}

module.exports = DMSSaleOrder;
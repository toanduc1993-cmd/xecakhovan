const {
    BaseProvider
} = require('template-core/services/providers');
const axios = require('axios');
const moment = require('moment');
const crypto = require('crypto');

class DMSClient extends BaseProvider {
    constructor(opts) {
        super(opts);
        this.opts = Object.assign({
            baseURL: "",
            username: "",
            password: "",
            timeout: 3 * 60 * 1000, //3 minutes
        }, opts);
        this._logger = opts.logger;
        this._api = axios.create({
            baseURL: this.opts.baseURL,
            timeout: this.opts.timeout,
            auth: {
                username: this.opts.username,
                password: this.opts.password,
            },
            validateStatus: function (status) {
                //status 4xx là lỗi, không thành công
                //2xx là thành công, theo tài liệu thì chỉ có 200.
                return (status >= 200 && status < 300) || (status >= 400 && status < 500);
            },
        })
    }
    static get_config() {
        return {
            id: 'dms-btcom',
            name: 'DMS 2 (BTCOM)',
            config_template: {
                baseURL: "http://btcom.mobiwork.vn:4090/PublicAPI/",
                username: "",
                password: "",
            }
        }
    }

    async _get(url, params = {}) {
        try {
            this._logger.debug({ url, params }, "request " + this.id);
            let res = await this._api.get(url, { params });
            this._logger.info(Object.assign({}, res.data), this.id + " response");
            return res.data;
        } catch (res) {
            if (!res.response) {
                throw new Error(this.id + 'does not response: ' + res.code);
            }
            let err = new Error("Unknown error");
            err.response = res.response.data;
            throw err;
        }
    }
    async _post(url, params, context = {}) {
        try {
            //Save request/response to database?
            this._logger.debug(Object.assign({}, context.logs, params), "request " + this.id, url);
            let res = await this._api.post(url, params);
            this._logger.info(Object.assign({}, context.logs, res.data), this.id + " response");
            return res.data;
        } catch (res) {
            if (!res.response || !res.response.data) {
                let error = new Error('DMS does not response: ' + res.code);
                error.request_body = params;
                error.response = {
                    message: res.message,
                    url,
                }
                throw error;
            }
            this._logger.error(res.response.data, this.id + " error");
            let message = res.response.data.detail || res.response.data.message;
            if (!message) {
                if (typeof res.response.data == 'string') {
                    message = res.response.data;
                } else {
                    message = 'Error';
                }
            }
            let err = new Error(message);
            err.response = res.response.data;
            err.request_body = params;
            throw err;
        }
    }

    async _put(url, params, context = {}) {
        try {
            //Save request/response to database?
            this._logger.debug(Object.assign({}, context.logs, params), "request " + this.id, url);
            let res = await this._api.put(url, params);
            this._logger.info(Object.assign({}, context.logs, res.data), this.id + "response");
            return res.data;
        } catch (res) {
            if (!res.response || !res.response.data) {
                let error = new Error('DMS does not response: ' + res.code);
                error.request_body = params;
                error.response = {
                    message: res.message,
                    url,
                }
                throw error;
            }
            this._logger.error(res.response.data, this.id + " error");
            let message = res.response.data.detail || res.response.data.message;
            if (!message) {
                if (typeof res.response.data == 'string') {
                    message = res.response.data;
                } else {
                    message = 'Error';
                }
            }
            let err = new Error(message);
            err.response = res.response.data;
            err.request_body = params;
            throw err;
        }
    }

    to_dms_status(status) {
        //convert status
        const status_map = {
            1: "Chờ duyệt",
            20: "Đã xác nhận",
            30: "Đã duyệt",
            40: "Nhập một phần", //đơn hàng xuất 1 phần
            50: "Đã nhập hàng",  //đơn hàng xuất hết
            80: "Đã nhập hàng",  //đơn hàng hoàn thành
            90: "Từ chối",
        }
        return status_map[status];
    }

    saleout_to_dms_status(status) {
        //convert status
        //Hủy, Đã duyệt, Xuất kho một phần, Đã xuất kho, Đã giao hàng
        const status_map = {
            //30: "Đã duyệt",
            //40: "Xuất kho một phần", //đơn hàng xuất 1 phần
            50: "Đã xuất kho",  //đơn hàng xuất hết
            80: "Đã giao hàng",  //đơn hàng hoàn thành
            90: "Hủy",
            61: "Đã giao hàng",
        }
        return status_map[status];
    }

    should_update(order) {
        return !!this.to_dms_status(order.status);
    }

    async update_purchase_order_status(order){
        if (!order.meta || !order.meta.dms_order_code){
            return;
        }
        let status = this.to_dms_status(order.status);
        if (!status){
            return;
        }
        let payload = {
            data: [
                {
                    code: order.meta.dms_order_code,
                    status
                }
            ]
        }
        let res = await this._post('OrderStatus', payload);
        return res;
    }
    /**
     * {
            "data": [
                {
                    "code": "ĐH_031502025",
                    "status": "Xuất kho một phần",
                    "data": {
                        "san_pham": [
                            {
                                "ma_san_pham": "1X500",
                                "don_gia": 174000,
                                "so_luong": 1,
                                "is_km": false
                            }
                        ]
                    }
                }
            ]
        }
     * @param {*} order 
     * @returns 
     */
    async update_order_sale_status(order){
        if (!order.meta || !order.meta.dms_order_sale_code){
            return;
        }
        let status = this.saleout_to_dms_status(order.status);
        if (!status){
            return;
        }
        let payload = {
            data: [
                {
                    code: order.meta.dms_order_sale_code,
                    status
                }
            ]
        }
        let res = await this._post('SaloutStatus', payload);
        return res;
    }

    async create_inventory_import(order){
        if (!order.meta || !order.meta.dms_order_code){
            return;
        }
        let status = this.to_dms_status(order.status);
        let payload = {
            data: [
                {
                    code: order.meta.dms_order_code,
                    status,
                    data: {
                        san_pham: order.lines.map(l => {
                            return {
                                "ma_san_pham": l.product,
                                "don_gia": l.price,
                                "so_luong":l.quantity,
                                "don_vi_tinh": l.unit,
                                "is_km": l.issue_code == 1
                            }
                        })
                    }
                }
            ]
        }
        let res = await this._post('OrderStatus', payload);
        return res;
    }

    async update_agents(agents) {
        let payload = {
            "data": agents.map(a => {
                return {
                    "code": a.code,
                    "name": a.name,
                    "address": [a.line1, a.ward, a.district, a.province].filter(add => !!add).join(', '),
                    "sdt": a.contact_number,
                    "ma_so_thue": a.tax_code,
                    "email": a.email,
                    "nguoi_dai_dien": "",
                    "phuongxa": a.ward,
                    "quanhuyen": a.district,
                    "tinhthanh_pho": a.province,
                    "quoc_gia": ""
                }
            })
        }
        let res = await this._post('SyncNPP', payload);
        return res;
    }

    async update_products(products) {
        let payload = {
            "data": products.map(p => {
                return {
                    "code": p.code,
                    "name": p.name,
                    "unit_odd": p.dms_base_unit_name,
                    "unit_even": p.dms_pack_unit_name,
                    "conversion_rate": p.dms_hsqd,
                    "tax": p.vat,
                    brand: p.manufacturer_name,
                    gia: p.list_price * p.dms_hsqd,
                    gia_le: p.list_price,
                }
            })
        }
        let res = await this._post('ProductSync', payload);
        return res;
    }

    async test(data) {
        throw new Error('Not implemented');
    }
}

module.exports = DMSClient;
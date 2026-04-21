const {
    BaseProvider
} = require('template-core/services/providers');
const axios = require('axios');
const moment = require('moment');
const crypto = require('crypto');
const { wrap } = require('../../services/circuit_breaker');

class DMSClient extends BaseProvider{
    constructor(opts){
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
        this._breaker = wrap((method, url, ...args) => this._api[method](url, ...args), {
            name: 'dms.http',
            timeout: this.opts.timeout,
            errorThresholdPercentage: 50,
            resetTimeout: 30_000,
            logger: this._logger,
        });
    }
    static get_config(){
        return {
            id: 'dms-mobiwork',
            name: 'DMS (Mobiwork)',
            config_template: {
                baseURL: "https://openapi.mobiwork.vn/OpenAPI/V1/",
                username: "",
                password: "",
            }
        }
    }

    async _get(url, params={}){
        try {
            this._logger.debug({url, params}, "request " + this.id);
            let res = await this._breaker.fire('get', url, {params});
            this._logger.info(Object.assign({}, res.data), this.id + "response");
            return res.data;
        } catch (res) {
            if (res.code === 'EOPENBREAKER') {
                this._logger.warn({url, breaker: 'dms.http'}, 'request rejected — circuit open');
                throw new Error('DMS circuit breaker open');
            }
            this._logger.error({err: res.message, code: res.code}, 'dms_client request failed');
            if (!res.response){
                throw new Error(this.id + 'does not response: ' + res.code);
            }
            let err = new Error("Unknown error");
            err.response = res.response.data;
            throw err;
        }
    }
    async _post(url, params, context={}){
        try {
            //Save request/response to database?
            this._logger.debug(Object.assign({}, context.logs, params), "request " + this.id, url);
            let res = await this._breaker.fire('post', url, params);
            this._logger.info(Object.assign({}, context.logs, res.data), this.id + "response");
            return res.data;
        } catch (res) {
            if (res.code === 'EOPENBREAKER') {
                this._logger.warn({url, breaker: 'dms.http'}, 'request rejected — circuit open');
                throw new Error('DMS circuit breaker open');
            }
            if (!res.response || !res.response.data){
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
            if (!message){
                if (typeof res.response.data == 'string'){
                    message = res.response.data;
                }else{
                    message = 'Error';
                }
            }
            let err = new Error(message);
            err.response = res.response.data;
            err.request_body = params;
            throw err;
        }
    }

    async _put(url, params, context={}){
        try {
            //Save request/response to database?
            this._logger.debug(Object.assign({}, context.logs, params), "request " + this.id, url);
            let res = await this._breaker.fire('put', url, params);
            this._logger.info(Object.assign({}, context.logs, res.data), this.id + "response");
            return res.data;
        } catch (res) {
            if (res.code === 'EOPENBREAKER') {
                this._logger.warn({url, breaker: 'dms.http'}, 'request rejected — circuit open');
                throw new Error('DMS circuit breaker open');
            }
            if (!res.response || !res.response.data){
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
            if (!message){
                if (typeof res.response.data == 'string'){
                    message = res.response.data;
                }else{
                    message = 'Error';
                }
            }
            let err = new Error(message);
            err.response = res.response.data;
            err.request_body = params;
            throw err;
        }
    }

    async get_purchase_orders(params){
        let res = await this._get('PurchaseRequest', params);
        if (res.status){
            return res.data;
        }
        //TODO: error?
        return [];
    }
    to_dms_status(status){
        //convert status
        const status_map = {
            1:  "Chờ duyệt",
            20: "Đã xác nhận",
            30: "Đã duyệt",
            80: "Đã nhập hàng",
            90: "Từ chối",
        }
        return status_map[status];
    }
    should_update(order){
        return !!this.to_dms_status(order.status);
    }
    async update_purchase_order(order){
        
        let status = this.to_dms_status(order.status);
        if (!status){
            return;
        }
        let payload = {
            "trang_thai": status,
            "ma_phieu_ycmh_cu": order.meta.dms_order_code,
            "sdt": order.shipping_mobile  || "",
            //"dia_chi": "test",
            //"ngay_mua_hang": "09/12/2022",
            //"ngay_yc": "09/12/2022",
            //"dien_giai": "test diễn giải",
            "tong_tien_hang": order.total_cost,
            //"tong_tien_vat": 11477,
            //"tong_ck_sp": 5000,
            //"ck_don_hang": 1000,
            "phai_thanh_toan": order.total_receivable,
            "san_pham": order.lines.filter(line => line.issue_code == 0).map(line => {
                return {
                    "ma_sp": line.dms_product,
                    "ma_dvt": line.dms_unit,
                    "vat": line.vat,
                    "so_luong": line.quantity,
                    "ma_kho_xuat": line.meta.ma_kho_xuat,
                    "don_gia": line.price,
                    "chiet_khau_sp": line.discount,
                    "ghi_chu": line.meta.dms_note,
                  }
            }),
            "san_pham_km": order.lines.filter(line => line.issue_code == 1).map(line => {
                return {
                    "ma_sp_km":  line.dms_product,
                    "ma_dvt_km": line.dms_unit,
                    "so_luong_km": line.quantity,
                    "ma_kho_xuat_km": line.meta.ma_kho_xuat,
                    "don_gia": line.price,
                    "chiet_khau_sp": line.discount,
                    "ghi_chu_km": line.meta.dms_note,
                    //"promotion": line.meta.dms_promotion,
                  }
            }),
        }

        let res = await this._put('PurchaseRequest', payload);
        return res;
    }
    async update_purchase_order_status(order){
        let status = this.to_dms_status(order.status);
        if (!status){
            return;
        }
        let payload = {
            "trang_thai": status,
            "ma_phieu_ycmh_cu": order.meta.dms_order_code,
        }
        let res = await this._put('PurchaseRequest', payload);
        return res;
    }
    async update_order_sale_status(order){
        let status = this.to_dms_status(order.status);
        if (!status){
            return;
        }
        let payload = {
            "trang_thai": status,
            "ma_phieu": order.meta.dms_order_sale_code,
        }
        let res = await this._put('Bill', payload);
        return res;
    }

    async get_products(params){
        let res = await this._get('Product', params);
        if (res.status){
            return res.data;
        }
        //TODO: error?
        return [];
    }
    async test(data){
        throw new Error('Not implemented');
    }
}

//'https://openapi.mobiwork.vn/OpenAPI/V1/PurchaseRequest?tu_ngay=01%2F01%2F2023&den_ngay=31%2F12%2F2023&kieu_ngay=cdate&page_size=100&page_number=1'
// client.get_products({
//     tu_ngay: '01/01/2023',
//     den_ngay: '31/12/2023',
//     kieu_ngay: 'cdate',
//     page_size: 100,
//     page_number: 1,
    
// }).then(p => {
//     console.log(p.length)
// })

module.exports = DMSClient;
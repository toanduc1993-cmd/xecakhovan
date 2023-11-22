const {
    BaseProvider
} = require('template-core/services/providers');
const axios = require('axios');
const moment = require('moment');
const crypto = require('crypto');

class UtopClient extends BaseProvider {
    constructor(opts) {
        super(opts);
        this.opts = Object.assign({
            baseURL: "",
            clientId: "",
            clientSecret: "",
            timeout: 3 * 60 * 1000, //3 minutes
        }, opts);
        this._logger = opts.logger;
        this._login_req = null;
        this._access_token = null;
        this._expires = 0;
        let self = this;
        this._api = axios.create({
            baseURL: this.opts.baseURL,
            timeout: this.opts.timeout,
            validateStatus: function (status) {
                //status 4xx là lỗi, không thành công
                //2xx là thành công, theo tài liệu thì chỉ có 200.
                return (status >= 200 && status < 300) || (status >= 400 && status < 500);
            },
        });
        this._api.interceptors.request.use(function(config){
            config.headers['Authorization'] = 'Bearer ' + self._access_token;
            return config;
        });
    }
    static get_config() {
        return {
            id: 'utop',
            name: 'Utop Ecommerce',
            config_template: {
                baseURL: "https://btcom-ecommerce-qa.akachains.io/",
                clientId: "",
                clientSecret: "",
            }
        }
    }
    async might_login(){
        try{
            if (this._expires > moment().unix()){
                return;
            }
            if (this._login_req){
                await this._login_req;
                return;
            }
            const params = new URLSearchParams();
            params.append('grant_type', 'client_credentials')
            params.append('client_id', this.opts.clientId)
            params.append('client_secret', this.opts.clientSecret)
            this._login_req = axios.post(this.opts.baseURL + 'connect/token', params, {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            });
            let res = await this._login_req;
            this._access_token = res.data.access_token;
            this._expires = moment().unix() + res.data.expires_in - 30;
            this._login_req = null;
            return;
        }catch(e){
            this._login_req = null;
            this._expires = 0;
            throw e;
        }
    }
    async _get(url, params = {}) {
        try {
            await this.might_login();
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
            await this.might_login();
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
            await this.might_login();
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


    to_utop_status(status) {
        //convert status
        const status_map = {
            50: 50, //sẵn sàng bàn giao
            60: 60, //đang giao hàng
            64: 64, //giao không thành công
            61: 61, //đã giao
            90: 90, //Hủy đơn
            100: 100, //Đã hoàn kho (khi trạng thái đơn trả là đã nhập kho). Đây không phải trạng thái thật của đơn.
        }
        return status_map[status];
    }
    should_update(order) {
        return !!this.to_utop_status(order.status);
    }

    async update_order_status(order){
        if (!order.meta || !order.meta.utop_order_code){
            return;
        }
        let status = this.to_utop_status(order.status);
        if (!status){
            return;
        }
        let payload = {
            "code": order.meta.utop_order_code,
            "status": status,
            "time": new Date(),
            "notes": ""
        }
        let res = await this._post('api/lilog/sync-order-status', payload);
        //TODO:
        return true;
    }

    async update_inventory(data){
        await this._post('api/lilog/sync-inventory-number', data);
        //TODO:
        return true;
    }

    async test(data) {
        throw new Error('Not implemented');
    }
}

module.exports = UtopClient;
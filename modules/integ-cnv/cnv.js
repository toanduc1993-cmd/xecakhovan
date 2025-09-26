const {
    BaseProvider
} = require('template-core/services/providers');
const axios = require('axios');
const moment = require('moment');
const crypto = require('crypto');

class CnvClient extends BaseProvider {
    constructor(opts) {
        super(opts);
        this.opts = Object.assign({
            baseURL: "",
            appId: "",
            appSecret: "",
            redirectUrl: "",
            accessToken: "",
            timeout: 3 * 60 * 1000, //3 minutes
        }, opts);
        this._logger = opts.logger;
        this._login_req = null;
        this._access_token = this.opts.accessToken;
        this._expires = 0;
        let self = this;
        this._api = axios.create({
            baseURL: this.opts.baseURL,
            timeout: this.opts.timeout,
            validateStatus: function (status) {
                return (status >= 200 && status < 300);
            },
        });
        this._api.interceptors.request.use(function(config){
            config.headers['Authorization'] = 'TOKEN ' + self._access_token;
            return config;
        });
        this.refresh_token();
        setInterval(this.refresh_token, 24*3600*1000);
    }
    static get_config() {
        return {
            id: 'cnv',
            name: 'CNV',
            config_template: {
                baseURL: "https://apis.cnvloyalty.com",
                appId: "",
                appSecret: "",
                redirectUrl: "/integration/cnv/cnv/oauth",
                refreshToken: "",
                accessToken: "",
                webhookToken: "",
                ownerMaps: {}
            }
        }
    }

    get_login_url(){
        const url = new URL('https://id.cnv.vn/oauth');
        url.searchParams.set('client_id', this.opts.appId);
        url.searchParams.set('scope', 'read_products,write_products,read_customers,write_customers,read_orders,write_orders');
        url.searchParams.set('redirect_uri', this.opts.redirectUrl);
        url.searchParams.set('response_type', 'code');
        url.searchParams.set('state', crypto.randomUUID());
        return url.toString();
    }

    async refresh_token(){
        if (this.opts.refreshToken){
            const res = await axios.get('https://id.cnv.vn/oauth/token', {
                params: {
                    grant_type: 'refresh_token',
                    client_id: this.opts.appId,
                    client_secret: this.opts.appSecret,
                    redirect_uri: this.opts.redirectUrl,
                    refresh_token: this.opts.refreshToken
                }
            });
            if (res.data.access_token){
                this.opts.refreshToken = res.data.refresh_token;
                this._access_token = res.data.access_token;
                this._expires = res.data.issued_at + res.data.expires_in - 100;
            }
        }
    }
    async get_access_token(accessCode){
        const res = await axios.get('https://id.cnv.vn/oauth/token', {
            params: {
                grant_type: 'authorization_code',
                client_id: this.opts.appId,
                client_secret: this.opts.appSecret,
                redirect_uri: this.opts.redirectUrl,
                code: accessCode
            }
        });
        if (res.data.access_token){
            this.opts.refreshToken = res.data.refresh_token;
            this._access_token = res.data.access_token;
            this._expires = res.data.issued_at + res.data.expires_in - 100;
        }
        return res.data;
    }

    async _post(url, params, context = {}) {
        try {
            this._logger.info(Object.assign({}, context.logs, params), "request " + this.id, url);
            let res = await this._api.post(url, params, {});
            this._logger.info(Object.assign({params}, context.logs, res.data), this.id + " response");
            return res.data;
        } catch (res) {
            if (!res.response || !res.response.data) {
                let error = new Error(this.id + ' does not response');
                error.request_body = params;
                error.response = {
                    message: res.message,
                    url,
                }
                throw error;
            }
            this._logger.error(res.response.data, this.id + " error");
            let message = res.message;
            let err = new Error(message);
            err.response = res.response.data;
            err.request_body = params;
            throw err;
        }
    }

    async _put(url, params, context = {}) {
        try {
            this._logger.info(Object.assign({}, context.logs, params), "request " + this.id);
            let res = await this._api.put(url, params, {});
            this._logger.info(Object.assign({params}, context.logs, res.data), this.id + " response");
            return res.data;
        } catch (res) {
            if (!res.response || !res.response.data) {
                let error = new Error(this.id + ' does not response');
                error.request_body = params;
                error.response = {
                    message: res.message,
                    url,
                }
                throw error;
            }
            this._logger.error(res.response.data, this.id + " error");
            let message = res.message;
            let err = new Error(message);
            err.response = res.response.data;
            err.request_body = params;
            throw err;
        }
    }

    async _get(url, params, context = {}) {
        try {
            this._logger.info(Object.assign({url}, context.logs, params), "request " + this.id);
            let res = await this._api.get(url, {params});
            this._logger.info(Object.assign({params}, context.logs, res.data), this.id + " response");
            return res.data;
        } catch (res) {
            console.log(this._access_token);
            console.log(res);
            if (!res.response || !res.response.data) {
                let error = new Error(this.id + ' does not response');
                error.request_body = params;
                error.response = {
                    message: res.message,
                    url,
                }
                throw error;
            }
            this._logger.error(res.response.data, this.id + " error");
            let message = res.message;
            let err = new Error(message);
            err.response = res.response.data;
            err.request_body = params;
            throw err;
        }
    }

    async update_product(product){
        if (product.cnv_id){
            let payload = {
                "product": {
                    "id": product.cnv_id,
                    "title": product.name,
                    "body_html": "",
                    "published_at": "2025-09-25T04:00:15.122Z",
                    "tags": "",
                    "options": [
                        {
                            "name": "string",
                            "position": 0,
                            "product_id": product.cnv_id
                        }
                    ],
                    "variants": [
                        {
                            "id": product.cnv_variant_id,
                            "product_id": product.cnv_id,
                            "title": product.name,
                            "option1": product.name,
                            "sku": product.sku,
                            "barcode": "",
                            "price": product.price,
                            "compare_at_price": 0.0,
                            "cost_per_item": 0.0,
                            "inventory_quantity": 0.0,
                            "requires_shipping": false,
                            "weight": product.ship_weight / 1000,
                        }
                    ],
                    "images": []
                }
            }
            const res = await this._put(`products/${product.cnv_id}.json`, payload);
            return res;
        }else{
            let payload = {
                "product": {
                    "id": product.cnv_id,
                    "title": product.name,
                    "body_html": "",
                    "published_at": "2025-09-25T04:00:15.122Z",
                    "tags": "",
                    "options": [
                        {
                            "name": "string",
                            "position": 0,
                            "product_id": product.cnv_id
                        }
                    ],
                    "variants": [
                        {
                            "id": product.cnv_variant_id,
                            "product_id": product.cnv_id,
                            "title": product.name,
                            "option1": product.name,
                            "sku": product.sku,
                            "barcode": "",
                            "price": product.price,
                            "compare_at_price": 0.0,
                            "cost_per_item": 0.0,
                            "inventory_quantity": 0.0,
                            "requires_shipping": false,
                            "weight":  product.ship_weight / 1000,
                            "weight_unit": "kg",
                            "grams": product.ship_weight
                        }
                    ],
                    "images": []
                }
            }
            const res = await this._post("products.json", payload);
            return res;
        }
    }

    async create_order(order){
        //Có thể sẽ cần phải mapping lại tên tỉnh, huyện cho khớp với api của NhanhVN.
        let delivery_date = moment(order.expected_delivery);
        let payload = {
            "id": `${this.opts.orderIdPrefix || ''}${order.id}`,
            "customerName": order.shipping_name,
            "customerMobile": order.shipping_mobile,
            "customerAddress": order.address.line1,
            "customerCityName": order.address.province,
            "customerDistrictName": order.address.district,
            moneyDiscount: order.discount,
            //saleId
            //customerEmail
            //customerWardLocationName
            //paymentMethod Các giá trị có thể là: COD //Thanh toán tại nhà Store // Thanh toán tại cửa hàng Gateway // Thanh toán qua cổng thanh toán Online // thanh toán Online
            deliveryDate: delivery_date.isValid() ? delivery_date.format('YYYY-MM-DD') : undefined, //Ngày giao hàng của đơn hàng này, định dạng yyyy-mm-dd
            status: 'Confirmed',
            description: order.notes,
            trafficSource: order.source || 'utm_lilog',
            productList: order.lines.map(line => {
                return {
                    id: line.product,
                    idNhanh: line.nId,
                    quantity: line.nQuantity,
                    name: line.product_name,
                    code: line.product_code,
                    type: 'Product',
                    price: line.price,
                }
            }),
        }
        const res = await this._post("order/add", payload);
        return res;
    }

    async get_order(id){
        let rs = await this._get(`orders/${id}.json`);
        if (this.opts.ownerMaps && this.opts.ownerMaps[rs.order.location_id]){
            rs.order.owner = this.opts.ownerMaps[rs.order.location_id];
        }
        return rs;
    }

    check_webhook(data, req){
        return req.headers && req.headers['authorization'] == this.opts.webhookToken;
    }

    to_cnv_status(status) {
        //convert status
        const status_map = {
            //50: 'Packed', //sẵn sàng bàn giao
            //60: 'Shipping', //đang giao hàng
            //64: 'Failed', //giao không thành công
            61: {"fulfillment_status": "fulfilled"}, //đã giao
            90: {"cancelled_status": "cancelled"}, //Hủy đơn
            100: {"fulfillment_status": "restocked"}, //Đã hoàn kho (khi trạng thái đơn trả là đã nhập kho). Đây không phải trạng thái thật của đơn.
        }
        return status_map[status];
    }
    should_update(order) {
        return !!this.to_cnv_status(order.status);
    }

    async update_order_status(order){
        if (!order.meta || !order.meta.cnv_order_code){
            return;
        }
        let status = this.to_cnv_status(order.status);
        if (!status){
            return;
        }
        let cnv_order = await this.get_order(order.meta.cnv_order_code);
        cnv_order.order = Object.assign(cnv_order.order, status);
        return this._put(`orders/${order.meta.cnv_order_code}.json`, cnv_order);
    }

    async test(data) {
        throw new Error('Not implemented');
    }
}

module.exports = CnvClient;
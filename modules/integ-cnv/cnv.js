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
            businessId: "",
            syncVAT: false,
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
                redirectUrl: "",
                syncVAT: false,
                version: "2.0"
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
            this._logger.info(Object.assign({}, context.logs, params), "request " + this.id, url);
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

    async update_product(product){
        if (product.cnv_id){
            let payload = {
                "product": {
                    "id": product.cnv_id,
                    "title": product.name,
                    "body_html": "",
                    "handle": "",
                    "product_type": "",
                    "vendor": "",
                    "published_scope": "",
                    "template_suffix": "",
                    "tags": "",
                    "options": [],
                    "variants": [
                    {
                        "id": product.cnv_variant_id,
                        "product_id": product.cnv_id,
                        "image_id": 0,
                        "title": product.name,
                        "option1": "",
                        "option2": "",
                        "option3": "",
                        "sku": product.sku,
                        "barcode": "",
                        "price": product.price,
                        "compare_at_price": 0,
                        "position": 0,
                        "inventory_management": "",
                        "inventory_policy": "",
                        "inventory_quantity": 0,
                        "old_inventory_quantity": 0,
                        "fulfillment_service": "",
                        "requires_shipping": true,
                        "weight": product.ship_weight / 1000,
                        "weight_unit": "kg",
                        "grams": product.ship_weight,
                    }
                    ],
                    "images": [],
                    "metafields": []
                }
            }
            const res = await this._put(`products/${product.cnv_id}.json`, payload);
            return res.data;
        }else{
            let payload = {
                "product": {
                    "id": 0,
                    "title": product.name,
                    "body_html": "",
                    "handle": "",
                    "product_type": "",
                    "vendor": "",
                    "published_scope": "",
                    "template_suffix": "",
                    "tags": "",
                    "options": [],
                    "variants": [
                    {
                        "id": 0,
                        "product_id": 0,
                        "image_id": 0,
                        "title": product.name,
                        "option1": "",
                        "option2": "",
                        "option3": "",
                        "sku": product.sku,
                        "barcode": "",
                        "price": product.price,
                        "compare_at_price": 0,
                        "position": 0,
                        "inventory_management": "",
                        "inventory_policy": "",
                        "inventory_quantity": 0,
                        "old_inventory_quantity": 0,
                        "fulfillment_service": "",
                        "requires_shipping": true,
                        "weight": product.ship_weight / 1000,
                        "weight_unit": "kg",
                        "grams": product.ship_weight,
                    }
                    ],
                    "images": [],
                    "metafields": []
                }
            }
            const res = await this._post("products.json", payload);
            return res.data;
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

    async get_orders(filter){
        const res = await this._post("order/index", filter);
        return res.data;
    }

    async get_customers(filter){
        const res = await this._post("customer/search", filter);
        return res.data;
    }

    async get_location(params){
        const res = await this._post('shipping/location', params);
        return res.data;
    }

    check_webhook(data){
        return data.webhooksVerifyToken == this.opts.webhookToken;
    }

    to_nhanh_status(status) {
        //convert status
        const status_map = {
            //50: 'Packed', //sẵn sàng bàn giao
            //60: 'Shipping', //đang giao hàng
            64: 'Failed', //giao không thành công
            61: 'Success', //đã giao
            90: 'Aborted', //Hủy đơn
            100: 100, //Đã hoàn kho (khi trạng thái đơn trả là đã nhập kho). Đây không phải trạng thái thật của đơn.
        }
        return status_map[status];
    }
    should_update(order) {
        return !!this.to_nhanh_status(order.status);
    }

    async update_order_status(order){
        if (!order.meta || !order.meta.nhanhvn_order_code){
            return;
        }
        let status = this.to_nhanh_status(order.status);
        if (!status){
            return;
        }
        let payload = {
            orderId: order.meta.nhanhvn_order_code,
            status,
        }
        let res = await this._post('order/update', payload);
        return res;
    }

    async test(data) {
        throw new Error('Not implemented');
    }
}

let test = new CnvClient({
    logger: {},
    baseURL: "https://apis.cnvloyalty.com",
    appId: "309d64bbeee745359751d93b01b4ca16",
    appSecret: "fadb9f654a0e40449473180d8ca959ee",
    redirectUrl: "http://localhost",
    refreshToken: "68cccb07a30b9ad1e1c8b951"
});

console.log(test.get_login_url())

module.exports = CnvClient;
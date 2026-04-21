const {
    BaseProvider
} = require('template-core/services/providers');
const axios = require('axios');
const moment = require('moment');
const crypto = require('crypto');
const { wrap } = require('../../services/circuit_breaker');

class NhanhClient extends BaseProvider {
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
            config.headers['Authorization'] = 'Bearer ' + self._access_token;
            return config;
        });
        this._breaker = wrap((method, url, ...args) => this._api[method](url, ...args), {
            name: 'nhanh.http',
            timeout: this.opts.timeout,
            errorThresholdPercentage: 50,
            resetTimeout: 30_000,
            logger: this._logger,
        });
    }
    static get_config() {
        return {
            id: 'nhanh-vn',
            name: 'Nhanh.vn',
            config_template: {
                baseURL: "https://open.nhanh.vn/api",
                appId: "",
                appSecret: "",
                redirectUrl: "",
                syncVAT: false,
                version: "2.0"
            }
        }
    }

    get_login_url(){
        return `https://nhanh.vn/oauth?version=${this.opts.version}&appId=${this.opts.appId}&returnLink=${encodeURIComponent(this.opts.redirectUrl)}`;
    }

    async get_access_token(accessCode){
        const res = await this._api.post('oauth/access_token', {
            version: this.opts.version,
            appId: this.opts.appId,
            accessCode: accessCode,
            secretKey: this.opts.appSecret,
        }, {
            headers: {
                "Content-Type": "multipart/form-data"
            }
        });
        return res.data;
    }

    async _post(url, params, context = {}) {
        try {
            this._logger.info(Object.assign({}, context.logs, params), "request " + this.id, url);
            let res = await this._breaker.fire('post', url, {
                version: this.opts.version,
                appId: this.opts.appId,
                businessId: this.opts.businessId,
                accessToken: this.opts.accessToken,
                data: JSON.stringify(params)
            }, {
                headers: {
                    "Content-Type": "multipart/form-data"
                }
            });
            this._logger.info(Object.assign({params}, context.logs, res.data), this.id + " response");
            return res.data;
        } catch (res) {
            if (res.code === 'EOPENBREAKER') {
                this._logger.warn({url, breaker: 'nhanh.http'}, 'request rejected — circuit open');
                const err = new Error('Nhanh.vn circuit breaker open');
                err.request_body = params;
                throw err;
            }
            if (!res.response || !res.response.data) {
                let error = new Error(this.id + ' does not response');
                error.request_body = params;
                error.response = {
                    message: res.message,
                    url,
                }
                this._logger.error({err: res.message}, 'nhanhvn no response');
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

    async update_product(product){
        let payload = {
            id: product.sku,
            idNhanh: product.nhanh_id,
            code: product.sku,
            name: product.name,
            shippingWeight: product.ship_weight,
            price: product.price,
            status: product.is_published ? 'Active' : 'Inactive'
        }
        if (this.opts.syncVA === true){
            payload.vat = product.va;
        }
        const res = await this._post("product/add", [payload]);
        return res.data;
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

module.exports = NhanhClient;
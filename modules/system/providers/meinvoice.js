const {
    BaseProvider
} = require('template-core/services/providers');
const axios = require('axios');
const moment = require('moment');
const crypto = require('crypto');
const core = require('template-core');

class MeInvoice extends BaseProvider {
    constructor(opts) {
        super(opts);
        this.opts = Object.assign({
            baseURL: '',
            apiURL: '',
            priceAfterDiscount: false,
            timeout: 3 * 60 * 1000, //3 minutes
        }, opts);
        this._logger = opts.logger;
        this._login_req = null;
        this._access_token = null;
        this._expires = 0;
        this._api = axios.create({
            baseURL: this.opts.baseURL,
            timeout: this.opts.timeout,
            validateStatus: function (status) {
                //status 4xx là lỗi, không thành công
                //2xx là thành công, theo tài liệu thì chỉ có 200.
                return (status >= 200 && status < 300) || (status >= 400 && status < 500);
            },
        })
        // let self = this;
        // this._api.interceptors.request.use(function(config){
        //     config.headers['Authorization'] = 'Bearer ' + self._access_token;
        //     return config;
        // });
    }
    static get_config() {
        return {
            id: 'meinvoice',
            name: 'Misa Meinvoice',
            config_template: {
                priceAfterDiscount: false,
                baseURL: "https://app.meinvoice.vn/api/v2/",
                invoiceVATCode: false,
                username: "",
                password: "",
                taxcode: "",
                templates: {
                    "gttt": {
                        no: "",
                        type: 1,
                        id: '',
                        inherit: false,
                        series: ""
                    },
                    "mtt": {

                    }
                },
            }
        }
    }

    get_session_id() {
        return this._session_id;
    }

    async might_login() {
        try {
            if (this._expires > moment().unix()) {
                return;
            }
            if (this._login_req) {
                await this._login_req;
                return;
            }

            this._login_req = this._api.post('/oauth', `grant_type=password&username=${this.opts.username}&password=${this.opts.password}`, {
                headers: {
                    'taxcode': this.opts.taxcode,
                    'Content-Type': 'text/plain'
                }
            });
            let res = await this._login_req;
            if (!res.data.access_token) {
                //check this
                throw new Error("Login failed: " + res.data.error + "-" + res.data.error_description);
            }
            this._access_token = res.data.access_token;
            this._expires = moment().unix() + res.data.expires_in - 30;
            this._login_req = null;

            this._org_id = res.data.OrganizationUnitID;
            this._company_id = res.data.CompanyID;
            this._user_id = res.data.UserID;

            return;
        } catch (e) {
            this._login_req = null;
            this._expires = 0;
            throw e;
        }
    }

    async _get(url, params = {}) {
        try {
            await this.might_login();
            this._logger.debug({ url, params }, "request " + this.id);
            let res = await this._api.get(url, { 
                params, 
                headers: {
                    Authorization: 'Bearer ' + this._access_token,
                    TaxCode: this.opts.taxcode,
                    "Content-Type": "application/json"
                } 
            });
            this._logger.info(Object.assign({}, res.data), this.id + "response");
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
        await this.might_login();
        try {
            //Save request/response to database?
            this._logger.debug(Object.assign({}, context.logs, params), "request " + this.id, url);
            let res = await this._api.post(url, params, {
                headers: {
                    Authorization: 'Bearer ' + this._access_token,
                    TaxCode: this.opts.taxcode
                }
            });
            this._logger.info(Object.assign({}, context.logs, res.data), this.id + "response");
            return res.data;
        } catch (res) {
            if (!res.response || !res.response.data) {
                let error = new Error('Meinvoice does not response: ' + res.code);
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

    async getTemplate(type, code=false){
        let url = "/v3common/template";
        if (code){
            url += "/code";
        }
        let result = await this._post(url, {
          "TypeInvoice": type,
          "TaxCode": this.opts.taxcode,
          "UserName": this.opts.username,
          "Password": this.opts.password
        })
        if (result.data){
            return JSON.parse(result.data);
        }
        return result;
    }

    async getInvoice(ref, code=false){
        let url = "/v3sainvoice/v3sainvoice";
        if (code){
            url += "/code";
        }
        let result = await this._get(url, {
          refID: ref
        })
        if (result.data){
            return JSON.parse(result.data);
        }
        return result;
    }

    /**
     * 
     * @param {*} order 
     */
    async createInvoice(order, opts={}) {
        let url = "/v3sainvoice"
        //opts.type == 2 là hóa đơn máy tính tiền.
        if (this.opts.invoiceVATCode || opts.type == 'mtt') {
            url += '/Code';
        }
        
        const refId = order.invoice_ref;
        //InventoryItemType: Loại hàng hóa Product = 1 Promotion = 2 Description = 3 Discount = 4 
        //SortOrderView 	số thứ tự hiển thị(lưu ý: đối với hàng hóa InventoryItemType:3,4 thì SortOrderView:null 	int 	Yes
        let vat;
        let multipleVAT = false;
        let template = this.opts.templates[opts.type || 'gttt'];

        let details = order.lines.map((l, idx) => {
            if (this.opts.priceAfterDiscount){
                l.price = l.price - l.discount;
                l.discount = 0;
            }
            let price = core.utils.round((l.price * l.quantity / l.qty_base) / (1 + l.product_vat/100), 3); //tinh gia chua VAT
            //dùng l.price đế dùng tỉ lệ ck gốc. để cho tỉ lệ ck ở misa và đơn hàng bằng nhau.
            let discount_rate = l.price > 0 ? (l.discount / l.price) : 0;
            let amount = l.qty_base * price;
            if (!vat){
                vat = l.product_vat;
            }else{
                if (vat != l.product_vat){
                    multipleVAT = true;
                }
            }
            let discount_amount = core.utils.round(amount * discount_rate, 3);
            return {
                "RefDetailID": crypto.randomUUID(),
                "RefID": refId,
                "Description": l.product_name,
                "UnitName": l.unit_display_name, //phai lay don vi tinh co ban
                "Quantity": l.qty_base,
                "UnitPrice": price,
                "AmountOC": amount,
                "Amount": amount,
                "DiscountRate": core.utils.round(discount_rate * 100, 3),
                "DiscountAmountOC": discount_amount,
                "DiscountAmount": discount_amount,
                "VATRate": l.product_vat,
                "VATAmountOC": core.utils.round((amount - discount_amount) * l.product_vat / 100, 3),
                "VATAmount": core.utils.round((amount - discount_amount) * l.product_vat / 100, 3),
                "SortOrder": idx+1,
                "IsPromotion": price <= 0,
                "InventoryItemType": 0,
                "SortOrderView": idx+1
            }
        });
        
        //Neu co chiet khau tong don thi them 1 dong vao trong details.
        if (order.discount){
            let vorder = details.length + 1;
            details.push({
                "RefDetailID": crypto.randomUUID(),
                "RefID": refId,
                "Description": "Chiết khấu",
                "UnitName": "", //phai lay don vi tinh co ban
                "Quantity": 1,
                "UnitPrice": order.discount,
                "AmountOC": order.discount,
                "Amount": order.discount,
                "DiscountRate": 0,
                "DiscountAmountOC": 0,
                "DiscountAmount": 0,
                "VATRate": 0,
                "VATAmountOC": 0,
                "VATAmount": 0,
                "SortOrder": vorder,
                "IsPromotion": true,
                "InventoryItemType": 3, //Theo UI của meinvoice thì 3 là chiết khấu, còn 4 là ghi chú.
                "SortOrderView": null
            })
        }

        let sum0 =  details.filter(d => d.InventoryItemType == 0).reduce((prev, item) => prev + item.AmountOC, 0);
        let sum4 =  details.filter(d => d.InventoryItemType == 4).reduce((prev, item) => prev + item.AmountOC, 0);
        let sumvat0 =  details.filter(d => d.InventoryItemType == 0).reduce((prev, item) => prev + item.VATAmountOC, 0);
        let sumvat4 =  details.filter(d => d.InventoryItemType == 4).reduce((prev, item) => prev + item.VATAmountOC, 0);
        let totaldiscount = details.reduce((prev, item) => prev + item.DiscountAmountOC, 0);

        let TotalSaleAmountOC = sum0 - sum4;
        let totalVatOC = sumvat0 - sumvat4;

        //Loại chiết khấu: 0: Không có chiết khấu 1: Chiết khấu theo dòng hàng 2: Chiết khấu theo tổng giá trị hóa đơn
        let TypeDiscount = totaldiscount > 0 ? 1 : 0;

        let payload = [{
            "RefID": refId,
            "CompanyID": this._company_id,
            "OrganizationUnitID": this._org_id,
            "SourceType": 0,
            "InvTemplateNo": template.no,
            "InvoiceType": template.type,
            "UserID": this._user_id,
            "InvoiceTemplateID": template.id,
            IsInheritFromOldTemplate: template.inherit,
            "InvDate": moment().toISOString(true),
            "InvNo": "<Chưa cấp số>",
            "SendInvoiceStatus": 0,
            "SendNumber": 0,
            "CurrencyCode": "VND",
            "CurrencyID": "VND",
            "ExchangeRate": 1.0,
            TypeDiscount,
            "DiscountRate": 0.0,
            "IsMoreVATRate": multipleVAT, //Đánh dấu HĐ nhiều thuế suất hay 1 thuế suất: 1 thuế suất: false nhiều thuế suất: true
            "VATRate": vat, //lấy VAT của sp đầu tiên
            "InvSeries": template.series,
            "PublishStatus": 0,
            "ContactName": order.billing_name,
            "ReceiverName": order.billing_name,
            "IsInvoiceReceipted": false,
            "PaymentMethod": "TM/CK",
            TotalSaleAmountOC,
            "TotalSaleAmount": TotalSaleAmountOC,
            "TotalAmountWithoutVAT": TotalSaleAmountOC - totaldiscount,
            "TotalAmountWithoutVATOC": TotalSaleAmountOC - totaldiscount,
            "TotalVATAmountOC": totalVatOC,
            "TotalVATAmount": totalVatOC,
            "TotalAmountOC": TotalSaleAmountOC - totaldiscount + totalVatOC,
            "TotalAmount": TotalSaleAmountOC - totaldiscount + totalVatOC,
            "TotalDiscountAmount": totaldiscount,
            "TotalDiscountAmountOC": totaldiscount,
            "EInvoiceStatus": 1,
            "IsInvoiceDiscount": false,
            "SortOrder": 0,
            "IsInvoiceDeleted": false,
            "EditVersion": 0,
            "InvoiceDetails": details
        }];
        payload[0].AccountObjectCode = order.customer_code;
        payload[0].AccountObjectName = order.billing_name;
        payload[0].AccountObjectAddress = order.customer_address;
        
        if (opts.include_account_object){
            payload[0].AccountObjectTaxCode = order.customer_tax_code;
        }
        let result = await this._post(url, payload);
        return JSON.parse(result.data);
    }

    async test(data) {
        await this.might_login();
        return {
            message: 'Ok'
        }
    }
}

module.exports = MeInvoice;
const moment = require('moment');
const bent = require('bent');

function to_urlencoded(object){
    let pair = []
    for(k in object){
        pair.push(k+'='+object[k])
    }
    return pair.join('&');
}

class KiotVietClient{
    constructor(db){
        this.db = db;
    }

    async init(){
        const Setting = this.db.getModel('res.setting');
        this.opts = await Setting.read_to_object('kiotviet.api');
        this.retailer = this.opts['kiotviet.api.retailer'];
    }

    _need_login(){
        return !this.token || this.token_expired <= moment().unix();
    }

    async login(){
        if (this._need_login()){
            const post = bent(this.opts['kiotviet.api.login_url'], 'POST', 'json', 200);
            const response = await post('', 
            to_urlencoded({
                scopes: 'PublicApi.Access', grant_type: 'client_credentials',
                client_id: this.opts['kiotviet.api.client_id'],
                client_secret: this.opts['kiotviet.api.client_secret']
            }), 
            {
                'Content-Type': 'application/x-www-form-urlencoded',
            });
            this.token = response;
            this.token_expired = moment().unix() + this.token.epxires_in - 10;
            this._get = bent(this.opts['kiotviet.api.host'], 'GET', 'json', {
                'Authorization': this.token.token_type + ' ' + this.token.access_token,
                'Retailer': this.opts['kiotviet.api.retailer'],
                'Accept-encoding': 'gzip',
            });
            this._post = bent(this.opts['kiotviet.api.host'], 'POST', 'json', {
                'Authorization': this.token.token_type + ' ' + this.token.access_token,
                'Retailer': this.opts['kiotviet.api.retailer'],
                'Accept-encoding': 'gzip',
            });
        }
        return this.token;
    }
    async get(url, qs){
        await this.login();
        return this._get(url, qs)
    }
    async post(url, body){
        await this.login();
        return this._post(url, body);
    }
    async products(qs){
        return this.get('/products', qs)
    }
    async product(id){
        return this.get('/products/'+id);
    }
    async order_suppliers(qs){
        return this.get('/ordersuppliers', qs);
    }
    async order_supplier(id){
        return this.get('/ordersuppliers/'+id);
    }
    async customers(qs){
        return this.get('/customers', qs);
    }
}

module.exports = KiotVietClient;
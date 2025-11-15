const {
    BaseProvider
} = require('template-core/services/providers');
const axios = require('axios');
const moment = require('moment');
const crypto = require('crypto');
const core = require('template-core');

class FPT_SMS extends BaseProvider{
    constructor(opts){
        super(opts);
        this.opts = Object.assign({
            baseURL: '',
            apiURL: '',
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
        this._session_id = crypto.randomBytes(8).toString('hex');
    }
    static get_config(){
        return {
            id: 'fpt-sms',
            name: 'FPT SMS',
            config_template: {
                baseURL: "http://sandbox.sms.fpt.net/",
                clientId: "",
                clientSecret: "",
                brandName: "",
            }
        }
    }

    get_session_id(){
        return this._session_id;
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

            this._login_req = this._api.post('/oauth2/token', {
                grant_type: "client_credentials",
                client_id: this.opts.clientId,
                client_secret: this.opts.clientSecret,
                scope: "send_brandname_otp send_brandname",
                session_id: this.get_session_id()
            });
            let res = await this._login_req;
            if (!res.data.access_token){
                throw new Error("Login failed: "+res.data.error + "-" + res.data.error_description);
            }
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

    async _get(url, params={}){
        try {
            await this.might_login();
            this._logger.debug({url, params}, "request " + this.id);
            let res = await this._api.get(url, {params});
            this._logger.info(Object.assign({}, res.data), this.id + "response");
            return res.data;    
        } catch (res) {
            if (!res.response){
                throw new Error(this.id + 'does not response: ' + res.code);
            }
            let err = new Error("Unknown error");
            err.response = res.response.data;
            throw err;
        }
    }
    async _post(url, params, context={}){
        await this.might_login();
        try {
            //Save request/response to database?
            this._logger.debug(Object.assign({}, context.logs, params), "request " + this.id, url);
            
            params.access_token = this._access_token;
            params.session_id = this.get_session_id();

            let res = await this._api.post(url, params);
            this._logger.info(Object.assign({}, context.logs, res.data), this.id + "response");
            return res.data;    
        } catch (res) {
            if (!res.response || !res.response.data){
                let error = new Error('FPT does not response: ' + res.code);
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

    async send_sms(args){
        if (this.opts.dryrun){
            this._logger.info(args, "should send sms");
            //Lưu db để test
            core.currentApp.db.log('sys', 'Send SMS', 'fpt-zns.send-otp', args);
            return args;
        }
        let rs = await this._post("/api/push-brandname-otp", {
            BrandName: this.opts.brandName,
            Phone: args.phone,
            Message: Buffer.from(args.message).toString('base64'),
            RequestId: (new Date()).getTime()
        });
        return rs;
    }

    async test(data){
        await this.might_login();
        if (data && data.phone){
            let ra = await this.send_sms(data);
            if (ra.error){
                throw new Error(ra.error_description);
            }
        }
        return {
            message: 'Ok'
        }
    }
}

module.exports = FPT_SMS;
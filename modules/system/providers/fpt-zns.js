const {
    BaseProvider
} = require('template-core/services/providers');
const axios = require('axios');

class FPT_ZNS extends BaseProvider {
    constructor(opts) {
        super(opts);
        this.opts = Object.assign({
            baseURL: '',
            failover: 1,
            timeout: 3 * 60 * 1000, //3 minutes
        }, opts);
        this._logger = opts.logger;
        this._api = axios.create({
            baseURL: this.opts.baseURL,
            timeout: this.opts.timeout,
            validateStatus: function (status) {
                //status 4xx là lỗi, không thành công
                //2xx là thành công, theo tài liệu thì chỉ có 200.
                return (status >= 200 && status < 300) || (status >= 400 && status < 500);
            },
        });
    }
    static get_config() {
        return {
            id: 'fpt-zns',
            name: 'FPT ZNS',
            config_template: {
                baseURL: "https://api-fns.fpt.work/",
                appId: "",
                secret: "",
                template_id: "",
                templates: {},
                dryrun: false,
            }
        }
    }

    async _post(url, params, context = {}) {
        try {
            this._logger.debug(Object.assign({}, context.logs, params), "request " + this.id, url);
            let res = await this._api.post(url, params, {
                headers: {
                    "app-id": this.opts.appId,
                    "secret-key": this.opts.secret,
                    "Content-Type": 'application/json',
                }
            });
            this._logger.info(Object.assign({}, context.logs, res.data), this.id + "response");
            return res.data;
        } catch (res) {
            let data = res.response ? res.response.data : { stack: res.stack, message: res.message };
            this._logger.error(data, this.id + " error");
            let err = new Error(message);
            err.response = data;
            err.request_body = params;
            throw err;
        }
    }

    async send_sms(args) {
        if (this.opts.dryrun) {
            this._logger.info(args, "should send sms");
            return args;
        }
        const template_id = args.template_id || this.opts.template_id; 
        let data = args.template_data;
        if (this.opts.templates && this.opts.templates[template_id]){
            let d = {};
            for(let key of Object.keys(this.opts.templates[template_id])){
                d[key] = args.template_data[this.opts.templates[template_id][key]];
            }
            data = d;
        }
        let rs = await this._post("/api/send-message",{ 
            "phone": args.phone, 
            "template_id": template_id,
            "template_data": data,
            failover: this.opts.failover,
            sms_msg: args.message,
        });
        return rs;
    }

    async test(data) {
        if (data && data.phone) {
            let ra = await this.send_sms(data);
            if (ra.error) {
                throw new Error(ra.error_description);
            }
        }
        return {
            message: 'Ok'
        }
    }
}

module.exports = FPT_ZNS;
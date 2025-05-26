const {
    BaseProvider
} = require('template-core/services/providers');
const axios = require('axios');

class Mattermost extends BaseProvider{
    constructor(opts){
        super(opts);
        this.opts = Object.assign({
            baseURL: '',
        }, opts);
        this._logger = opts.logger;
        this._api = axios.create({
            baseURL: this.opts.baseURL,
        })
        
    }
    static get_config(){
        return {
            id: 'mattermost',
            name: 'Mattermost',
            config_template: {
                baseURL: "https://chat.ipcoms.com.vn/api/v4",
                token: '',
            }
        }
    }
    async send_text(to, body){
        try {
            this._logger.debug({to, body}, "request " + this.id);
            const {data} = await this._api.post('/posts', {
                "channel_id": to,
                "message": body
            }, {
                headers: {
                    'Authorization': 'Bearer ' + this.opts.token,
                    'Content-Type': 'application/json'
                }
            })
            this._logger.info({data}, this.id + "response");
            return data;    
        } catch (res) {
            throw res;
        }
    }

    async test(data){
        return {
            message: 'Ok'
        }
    }
}

module.exports = Mattermost;
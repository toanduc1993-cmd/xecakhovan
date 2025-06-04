const {
    BaseProvider
} = require('template-core/services/providers');
const axios = require('axios');

class Mattermost extends BaseProvider {
    constructor(opts) {
        super(opts);
        this.opts = Object.assign({
            baseURL: '',
        }, opts);
        this._logger = opts.logger;
        this._api = axios.create({
            baseURL: this.opts.baseURL,
        })

    }
    static get_config() {
        return {
            id: 'mattermost',
            name: 'Mattermost',
            config_template: {
                baseURL: "https://chat.ipcoms.com.vn/api/v4",
                bot_id: '',
                token: '',
                integration_url: '',
                webhook_token: '',
            }
        }
    }

    webhook_token(){
        return this.opts.webhook_token;
    }

    integration_url(){
        return this.opts.integration_url;
    }

    async send_text(to, body) {
        return this.send({channel_id: to, message: body});
    }

    async send(message){
        try {
            this._logger.debug({ message }, "request " + this.id);
            const { data } = await this._api.post('/posts', message, {
                headers: {
                    'Authorization': 'Bearer ' + this.opts.token,
                    'Content-Type': 'application/json'
                }
            })
            this._logger.info({ data }, this.id + "response");
            return data;
        } catch (res) {
            throw res;
        }
    }

    async send_direct(user_id, message){
        let c = await this.create_direct_message(user_id);
        message.channel_id = c.id;
        return this.send(message);
    }

    async create_direct_message(user_id) {
        try {
            this._logger.debug({ user_id }, "get direct channel " + this.id);
            const { data } = await this._api.post('/channels/direct', [
                this.opts.bot_id,
                user_id
            ], {
                headers: {
                    'Authorization': 'Bearer ' + this.opts.token,
                    'Content-Type': 'application/json'
                }
            })
            this._logger.info({ data }, this.id + "response");
            return data;
        } catch (res) {
            throw res;
        }
    }

    async test(data) {
        return {
            message: 'Ok'
        }
    }
}

module.exports = Mattermost;
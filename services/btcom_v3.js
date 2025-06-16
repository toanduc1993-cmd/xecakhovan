const axios = require('axios');
const core = require('template-core');

class BtcomV3 {
    constructor(config){
        this.config = config;
        this._client = axios.create({
            baseURL: `${this.config.url}/${this.config.token}/`,
            timeout: 60_1000,
        });
        this.logger = core.current_app.logger;
    }
    async _post(url, data){
        try {
            if (!this.config.token){
                return;
            }
            this.logger.debug({url, data}, "request v3");
            let res = await this._client.post(url, data);
            this.logger.info({data: res.data, message: res.message}, "v3 response");
            return res.data;
        } catch (error) {
            this.logger.error({stack: error.stack}, error.message);
            return {
                ok: false,
                data: error.response ? error.response.data : null,
                message: error.response ? error.response.data.message : error.message
            }
        }
    }
    async confirm_issue(order){
        return this._post('issue/confirm', order);
    }
    async confirm_received(order){
        return this._post('issue/confirm-received', order);
    }

    async create_receive(data){
        return this._post('receipt/create', data);
    }

    async modify_receive(data){
        return this._post('receipt/modify', data);
    }

    async create_issue(data){
        return this._post('issue/create', data);
    }
}

module.exports = BtcomV3;
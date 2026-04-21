const axios = require('axios');
const core = require('template-core');
const { wrap } = require('./circuit_breaker');

class BtcomV3 {
    constructor(config){
        this.config = config;
        this._client = axios.create({
            baseURL: `${this.config.url}/${this.config.token}/`,
            timeout: 60 * 1000,
        });
        this.logger = core.current_app.logger;
        this._breaker = wrap(this._rawPost.bind(this), {
            name: 'btcom.v3.post',
            timeout: 60_000,
            errorThresholdPercentage: 50,
            resetTimeout: 30_000,
            logger: this.logger,
        });
    }
    async _rawPost(url, data){
        this.logger.debug({url, data}, "request v3");
        const res = await this._client.post(url, data);
        this.logger.info({data: res.data, message: res.message}, "v3 response");
        return res.data;
    }
    async _post(url, data){
        try {
            if (!this.config.token){
                return;
            }
            return await this._breaker.fire(url, data);
        } catch (error) {
            // Breaker open → reject fast without stack trace noise
            if (error.code === 'EOPENBREAKER') {
                this.logger.warn({url, breaker: 'btcom.v3.post'}, 'call rejected — circuit open');
                return { ok: false, data: null, message: 'btcom-v3 circuit breaker open' };
            }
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
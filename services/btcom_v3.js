const got = require('got');

class BtcomV3 {
    constructor(config){
        this.config = config;
    }
    async confirm_issue(order){
        try {
            if (!this.config.token){
                return;
            }
            const resp = await got.post(`${this.config.url}/${this.config.token}/issue/confirm`, {
                json: order
            }).json();
            return resp;
        } catch (error) {
            return {
                ok: false,
                message: error.message
            }
        }
    }
    async confirm_received(order){
        try {
            if (!this.config.token){
                return;
            }
            const resp = await got.post(`${this.config.url}/${this.config.token}/issue/confirm-received`, {
                json: order
            }).json();
            return resp;
        } catch (error) {
            return {
                ok: false,
                message: error.message
            }
        }
    }

    async create_receive(data){
        try {
            if (!this.config.token){
                return;
            }
            const resp = await got.post(`${this.config.url}/${this.config.token}/receipt/create`, {
                json: data
            }).json();
            return resp;
        } catch (error) {
            return {
                ok: false,
                message: error.message
            }
        }
    }

    async modify_receive(data){
        try {
            if (!this.config.token){
                return;
            }
            const resp = await got.post(`${this.config.url}/${this.config.token}/receipt/modify`, {
                json: data
            }).json();
            return resp;
        } catch (error) {
            return {
                ok: false,
                message: error.message
            }
        }
    }

    async create_issue(data){
        try {
            if (!this.config.token){
                return;
            }
            const resp = await got.post(`${this.config.url}/${this.config.token}/issue/create`, {
                json: data
            }).json();
            return resp;
        } catch (error) {
            return {
                ok: false,
                message: error.message
            }
        }
    }
}

module.exports = BtcomV3;
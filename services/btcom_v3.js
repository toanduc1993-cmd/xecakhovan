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
            console.log(error.message);
        }
    }
}

module.exports = BtcomV3;
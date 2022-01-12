const got = require('got');

class BtcomV3 {
    constructor(config){
        this.config = config;
    }
    async confirm_issue(order){
        try {
            if (!token){
                return;
            }
            const resp = await got.post(`${this.config.url}/${token}/issue/confirm`, {
                json: order
            }).json();
            return resp;
        } catch (error) {
            console.log(error);
        }
    }
}

module.exports = BtcomV3;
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
            console.log(error);
        }
    }
}

let test = new BtcomV3({
    url: 'http://btcom.ipcoms.tk/api/lilog',
    token: 'qwertyuiooopplkjhgfdsazxcvbnm'
});

test.confirm_issue({
    code: '123123',
    notes: '',
    meta: {
        user: '',
    }
}).then(console.log).catch(console.log);

module.exports = BtcomV3;
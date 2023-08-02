const {
    BaseProvider
} = require('template-core/services/providers');

class FPT_SMS extends BaseProvider{
    constructor(opts){
        super(opts);
    }
    static get_config(){
        return {
            id: 'fpt-sms',
            name: 'FPT SMS',
            config_template: {
                baseURL: "",
                clientId: "",
                clientSecret: ""
            }
        }
    }
}

module.exports = FPT_SMS;
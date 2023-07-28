const BaseProvider = require('./base');

class General extends BaseProvider{
    config(){
        return {
            pick_disable: false,
            form: 'carrier-general'
        }
    }
}

module.exports = General;
const BaseProvider = require('./base');

class General extends BaseProvider{
    config(){
        return Object.assign({
            pick_disable: false,
            form: 'carrier-general'
        }, this.opts);
    }
}

module.exports = General;
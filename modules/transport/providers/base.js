class BaseProvider{
    constructor(config){
        this.opts = config;
    }

    config(){
        return Object.assign({
            pick_disable: true,
        }, this.opts);
    }
}

module.exports = BaseProvider;
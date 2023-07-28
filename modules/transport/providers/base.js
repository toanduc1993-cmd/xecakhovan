class BaseProvider{
    constructor(config){
        this.opts = config;
    }

    config(){
        return {
            pick_disable: true,
            pick_fields: []
        }
    }
}

module.exports = BaseProvider;
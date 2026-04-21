function create_instance(module, opts) {
    const Provider = require(module);
    return new Provider(opts);
}

let _providers = new Map();
function register(id, provider){
    _providers.set(id, provider);
}

function register_file(filepath){
    try{
        const _provider = require(filepath);
        if (_provider.get_config){
            const cfg = _provider.get_config();
            register(cfg.id, {
                path: filepath,
                name: cfg.name,
                config_template: cfg.config_template
            });
        }
    }catch(e){
        console.error(e.message);
    }
}



module.exports = {
    BaseProvider: require('./base_provider'),
    register,
    register_file,
    providers: function(){
        let pd = [];
        for(let p of _providers){
            pd.push({
                id: p[0],
                text: p[1].name,
                config_template: p[1].config_template
            })
        }
        return pd;
    },
    create: function(cls, opts){
        if (_providers.has(cls)){
            return create_instance(_providers.get(cls).path, opts)
        }else{
            throw new Error('Invalid provider id: ' + cls);
        }
    }
}
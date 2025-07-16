const core = require('template-core');
const {DATATYPES, Model} = core.models;
const crypto = require('crypto');

const auth = require('../auth');
const required = true;
let _provider_instances = {};
const Providers = require('template-core/services/providers');

class SysServiceProvider extends Model {
    constructor(db){
        super("sys_service_provider", {
            id: {pk: true, datatype: DATATYPES.STRING, label: "ID"},
            provider_class: {datatype: DATATYPES.STRING_LONG, required, label: 'Provider class'},
            name: {datatype: DATATYPES.STRING_LONG, required, label: 'Name'},
            config: {datatype: DATATYPES.TEXT, label: 'Config'},
        }, db);
        this.cipher_alg = "aes256";
        const hash = crypto.createHash('sha256');
        hash.update(db.app.config.security.secret);
        this.cipher_key = hash.digest(); //32 bytes
        this._query_search_fields = ['name', 'provider_class'];
    }

    permissions(){
        return {
            write: auth.MANAGER.id,
            read: auth.MANAGER.id,
            provider_classes: true,
            test: auth.MANAGER.id,
        }
    }

    cipher(raw){
        raw = raw.trim();
        let iv = crypto.randomBytes(16);
        let cipher = crypto.createCipheriv(this.cipher_alg, this.cipher_key, iv);
        let encr = cipher.update(raw, 'utf8', 'hex');
        encr += cipher.final('hex');
        return iv.toString('hex') + ":" + encr;
    }
    decipher(encrypted){
        try{
            let p = encrypted.split(":");
            let iv = Buffer.from(p[0], 'hex');
            let decipher = crypto.createDecipheriv(this.cipher_alg, this.cipher_key, iv);
            let text = decipher.update(p[1], 'hex', 'utf8');
            text += decipher.final('utf8');
            return text;
        }catch(e){
            this.db.log('system', e.message, 'api.service.provider.error', {encrypted});
            return null;
        }
    }
    provider_classes(){
        return Providers.providers();
    }
    async write(args, options){
        if (args.config){
            let raw = typeof args.config == 'string' ? args.config : JSON.stringify(args.config);
            args.config = this.cipher(raw);
        }
        let rs = await super.write(args, options);
        this._publish_change(rs);
        return rs;
    }
    async _search(domains, options, extra){
        let rs = await super._search(domains, options, extra);
        let can_write = true;
        if (this.user && !this._user_can(this.permissions().write)){
            can_write = false;
        }
        for(let r of rs){
            if (can_write){
                if (r.config){
                    r.config = JSON.parse(this.decipher(r.config));
                }
            }else{
                delete r.config;
                delete r.provider_class;
                delete r.created_at;
                delete r.updated_at;
            }
        }
        return rs;
    }

    async _get(id){
        let rs = await super._search([['id', '=', id]]);
        if (rs && rs[0]){
            rs = rs[0];
            rs.config = JSON.parse(this.decipher(rs.config));
            return rs;
        }
        throw new Error("Not found");
    }

    async get_provider(id, force){
        try {
            if (!_provider_instances[id] || force){
                let provider = await this._get(id);
                let config = typeof provider.config == 'string' ? JSON.parse(provider.config) : provider.config;
                config.logger = this.log;
                config.db = this.db;
                _provider_instances[id] = Providers.create(provider.provider_class, config);
                _provider_instances[id].id = id;
            }
            return _provider_instances[id]
        } catch (error) {
            this.db.app.logger.error({category: 'api.service.provider.error', stack: error.stack}, error.message);
            return null;
        }
    }
    on_registered(db){
        let self = this;
        db.on(`${this.name}:change`, function(data){
            self.get_provider(data.id, true);
        });
        db.on(`system.message`, function(data){
            if (data.reload_provider){
                db.app.logger.info('clearing provider cache');
                for(let id in _provider_instances){
                    delete _provider_instances[id];
                }
            }
        })
    }

    /**
     * Xoa cache provider de cap nhat code va/hoac config
     */
    clear_cache(){
        for(let id in _provider_instances){
            delete _provider_instances[id];
        }
    }
    async test(id, data){
        let provider = await this.get_provider(id, true);
        return provider.test(data);
    }
}

module.exports = SysServiceProvider;
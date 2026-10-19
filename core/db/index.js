const {Pool, Client, types} = require('pg');
const EventEmitter = require('events');
const Redis = require("ioredis");
const RedLock = require("redlock");
const Bull = require('bull');

const _queue = {};
class Db extends EventEmitter {
    constructor(app){
        super();
        this.models = [
            'res.unit.category', 'res.unit', 
            'res.party',
            'res.address.entity', 'res.address', 
            'res.sequence', 
            'res.setting', 'res.enum',
            'res.printable',
            'res.counter',
            'sys.log',
            'sys.usage',
        ];
        this.app = app;
        this.utils = require('./utils');
        this._subscribe_clients = {};
        this.setMaxListeners(200);
        // Parse NUMERIC as number when JS can represent it without precision loss.
        // Check: significant digit count ≤ 15 AND magnitude within safe integer range.
        // Beyond that, return string so consumers handle big/high-precision values explicitly
        // instead of silently losing precision.
        types.setTypeParser(types.builtins.NUMERIC, val => {
            if (val === null) return null;
            const n = Number(val);
            if (!Number.isFinite(n)) return val;
            const sig = val.replace(/^-/, '').replace(/^0+/, '').replace(/\.0+$/, '').replace('.', '');
            if (sig.length <= 15 && Math.abs(n) < Number.MAX_SAFE_INTEGER) return n;
            return val;
        });
    }

    _subcribe_handler(channel, data){
        try {
            let js = JSON.parse(data);
            this.emit(channel, js);
            if (channel == 'model:change'){
                this.emit(`${js.model}:change`, js);
                this.emit(`${js.model}:${js.meta.is_update?'update':'create'}`, js);
            }
        } catch (error) {
            this.app.logger.error({err: error.message}, 'db channel parse error');
            this.emit(channel, data);
        }
    }

    connect(opts){
        this.pool = new Pool(opts.pg);
        this._opts = opts;
        let self = this;
        if (opts.redis){
            this.redis = new Redis(opts.redis);
            this.sub = new Redis(opts.redis);
            this.subscribe('model:change');
            this.sub.on('message', (c, d) => { self._subcribe_handler(c, d) });

            //lock
            this.locker = new RedLock([this.redis], {
                driftFactor: 0.01, retryDelay: 200, retryCount: 5, retryJitter: 200
            });
        }else{
            this.models.push('session');
        }
        for(let i=0; i<this.models.length; i++){
            let name = this.models[i];
            let model = require('./models/' + name);
            this[name] = new model(this);
            this[name].name = name;
        }
    }

    register(name, _class){
        this.models.push(name);
        let instance = new _class(this);
        this[name] = instance;
        this[name].name = name;
        instance.on_registered(this);
    }

    register_instance(name, obj){
        this.models.push(name);
        obj.name = name;
        this[name] = obj;
    }

    subscribe (name){
        if (!this.sub) return;
        if (!this._subscribe_clients[name]){
            this._subscribe_clients[name] = 0;
        }
        this._subscribe_clients[name]++;
        return this.sub.subscribe(name);
    }
    unsubscribe (name){
        if (!this.sub) return;
        this._subscribe_clients[name]--;
        if (this._subscribe_clients[name]<=0){
            return this.sub.unsubscribe(name);
        }
        return true;
    }
    async search(table, domains, options){
        try {
            if (this.models.includes(table)){
                return this[table].search(domains, options);
            }
            throw new Error("Model not exists")
        } catch (err) {
            throw err;
        }
    }
    async count (table, domains, options){
        try {
            if (this.models.includes(table)){
                return this[table].count(domains, options);
            }
            throw new Error("Model not exists")
        } catch (err) {
            throw err;
        }
    }
    write(table, args, options){
        try {
            if (this.models.includes(table)){
                return this[table].write(args, options);
            }
            throw new Error("Model not exists")
        } catch (err) {
            throw err;
        }
    }
    searchRead(table, domains, options){
        try {
            if (this.models.includes(table)){
                return this[table].read(domains, options);
            }
            throw new Error("Model not exists")
        } catch (err) {
            throw err;
        }
    }
    remove(table, domains, options){
        try {
            if (this.models.includes(table)){
                return this[table].remove(domains, options);
            }
            throw new Error("Model not exists")
        } catch (err) {
            throw err;
        }
    }
    async get(table, id){
        try {
            if (this.models.includes(table)){
                let records = await this[table].read([['id', '=', id]], {});
                return records[0];
            }
            throw new Error("Model not exists")
        } catch (err) {
            throw err;
        }
    }
    getModel(model, context){
        if (this.models.includes(model)){
            if (context){
                let _class = this[model].constructor;
                let instance = new _class(this);
                instance.context = context;
                //instance.user = context.user || false;
                instance.name = model;
                return instance;
            }
            return this[model];
        }
        throw new Error(`Model ${model} not exists`)
    }
    hasModel(model){
        return this.models.includes(model);
    }
    async drop(){
        //get all models, for each model, call init
        let files = this.models;
        //drop all table backwards
        for(let i=files.length-1; i>=0; i--){
            let model = this[files[i]];
            await model._drop();
        }
    }
    /**
     * Thứ tự tạo bảng: bảng được tham chiếu (khoá ngoại từ field.relationship, hoặc _depends_on) tạo trước;
     * model không phụ thuộc nhau giữ thứ tự đăng ký. sys.log LUÔN đứng đầu — model nào seed dữ liệu
     * trong init()/sync() (vd res.unit.category) đều ghi sys_log ngay, DB trống sẽ lỗi
     * 'relation "sys_log" does not exist' nếu bảng log chưa có.
     *
     * Trước đây sort bằng Model.compare (so từng cặp, không bắc cầu, đẩy model CÓ _depends_on ra sau mọi
     * model không có): DB trống tạo kv_request_line trước kv_request -> 'relation "kv_request" does not exist'
     * (dựng production XECA Kho vận 19/10/2026). Vòng phụ thuộc (hiếm): cạnh ngược bị bỏ, giữ thứ tự đăng ký.
     */
    _ordered_models(){
        const names = this.models.slice();
        const known = new Set(names);
        const depsOf = name => {
            const model = this[name];
            const deps = new Set(model._depends_on || []);
            for (const field of Object.values(model.fields || {})){
                const rel = field && field.relationship;
                if (!rel || !rel.model) continue;
                const dep = typeof rel.model === 'string' ? rel.model : rel.model.name;
                if (dep && dep !== name) deps.add(dep);
            }
            return [...deps].filter(d => known.has(d));
        };
        let files = [];
        const state = {}; // 1 = đang thăm, 2 = xong
        const visit = name => {
            if (state[name]) return;
            state[name] = 1;
            for (const dep of depsOf(name)) visit(dep);
            state[name] = 2;
            files.push(name);
        };
        names.forEach(visit);
        if (files.includes('sys.log')){
            files = ['sys.log'].concat(files.filter(f => f !== 'sys.log'));
        }
        return files;
    }
    async initialize(){
        //get all models, for each model, call init
        let files = this._ordered_models();
        //drop all table backwards
        for(let i=files.length-1; i>=0; i--){
            let model = this[files[i]];
            await model._drop();
        }
    
        for(let i=0; i<files.length; i++){
            let model = this[files[i]];
            await model.init();
        }
    }
    /**
     * Model tự viết sync() (view, materialized view, seed dữ liệu) không đi qua nhánh dryrun
     * của base -> gọi vào là ghi thật. Bỏ qua để --dryrun đúng nghĩa không ghi gì.
     * Không log: chúng không đổi bảng/cột nên không phải thứ cần rà trước khi sync.
     * @returns {boolean} true nếu phải bỏ qua model này
     */
    dryrun_skip(model){
        const {Model} = require('./models/base');
        // sync() tự viết có thể ghi DB -> bỏ qua khi dry-run, trừ khi nó tự xử lý dry-run (đánh dấu dryrunSafe,
        // vd modules/xeca-khovan/lib/schema.js: gọi sync gốc rồi chỉ IN lệnh index/sequence còn thiếu).
        return this.dryrun === true && model.sync !== Model.prototype.sync && !model.sync.dryrunSafe;
    }

    async sync(){
        //get all models, for each model, call init
        //order by dependency
        let files = this._ordered_models();
        for(let i=0; i<files.length; i++){
            let model = this[files[i]];
            if (this.dryrun_skip(model)) continue;
            await model.sync();
        }
    }
    async increase(prefix, start, step, lifetime){
        let _lifetime = lifetime || 0;
        if (this.redis){
            let current = await this.redis.get(prefix);
            if (current < start) {
                if (_lifetime > 0) {
                    await this.redis.multi()
                        .set(prefix, start - step)
                        .expire(prefix, _lifetime * 24 * 3600)
                        .exec();
                } else {
                    await this.redis.set(prefix, start-step);
                }
            }
            let seq = await this.redis.incrby(prefix, step);
            return seq;
        }else{
            let counter = this.getModel('res.counter');
            let seq = await counter.next(prefix, start, step, _lifetime);
            return seq;
        }
    }
    log(username, action, category, info, objectid){
        let Log = this.getModel("sys.log");
        return Log.write({
            username,
            action,
            category,
            info,
            objectid
        });
    }
    disconnect(){
        if (this.redis){
            this.redis.disconnect();
            this.sub.disconnect();
        }
        return this.pool.end();
    }
    publish (channel, message){
        if (!this.redis) return;
        return this.redis.publish(channel, message);
    }

    lock(resource, ttl){
        return this.locker.lock(resource, ttl);
    }

    queue(job){
        if (!_queue[job]){
            _queue[job] = new Bull(job, Object.assign({redis: this._opts.redis}, this._opts.queue));
        }   
        return _queue[job];
    }
    createJob(job, data, options={}){
        let opts = Object.assign({
            backoff: { delay: 60_000, type: 'exponential' },
            removeOnComplete: 10,
        }, options);
        return this.queue(job).add(data, opts);
    }
    addJob(queue, data, options={}){
        let opts = Object.assign({
            backoff: { delay: 60_000, type: 'exponential' },
            removeOnComplete: 10,
        }, options);
        return queue.add(data, opts);
    }

    async call_model_method(model, method, args){
        try {
            if (method == "init" || method == "sync" || method.indexOf("_") == 0){
                throw new Error("method not supported");
            }
            if (args !== undefined && !Array.isArray(args)){
                throw new Error("Invalid call");
            }
            if (!args){
                args = []
            }
            const Model = this.getModel(model);
            let permission = Model.permissions();
            permission.search = permission.read;
            if (permission[method] === undefined){
                throw new Error("method not supported")
            }
            function check_perm(...actions){
                for(let i=0; i<actions.length; i++){
                    if (this.app.auth.user_can(this.user, actions[i])) {return true}
                }
                throw new Error("Access denied");
            }
            if (permission[method] !== true){
                check_perm(permission[method]);
            }
            if (typeof Model[method] != "function"){
                throw new Error(`Phương thức ${model}.${method} không tồn tại`);
            }
            function check_join(method, options={}){
                if (options.joins){
                    for(let join of options.joins){
                        const m = this.getModel(join.to);
                        const p = m.permissions();
                        if (p.read !== true && !this.app.auth.user_can(this.user, p.read)){
                            join.to = false;
                        }
                    }
                    options.joins = options.joins.filter(j => j.to);
                }
                return options;
            }
    
            for(let arg of args){
                for(let p in arg){
                    if (p.indexOf("_") == 0){
                        delete arg[p];
                    }
                }
            }
            args[1] = check_join(method, args[1]);
            return Model[method](...args);
        } catch (error) {
            throw error;
        }
    }
}

module.exports = Db;
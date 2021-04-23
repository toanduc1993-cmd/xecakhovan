const {Pool, Client} = require('pg');
const Redis = require("ioredis");
function Db(app){
    this.models = [
        'res.unit.category', 'res.unit', 
        'res.party',
        'res.address.entity', 'res.address', 
        'res.sequence', 
        'res.setting', 'res.enum',
        'res.printable',
        'res.counter',
        'sys.log',
    ];
    this.app = app;
    this.utils = require('./utils');
    this._subscribe_clients = {};
}

Db.prototype.connect = async function(opts){
    let self = this;
    return new Promise((r) => {
        self.pool = new Pool(opts.pg);
        if (opts.redis){
            self.redis = new Redis(opts.redis);
            self.sub = new Redis(opts.redis);
        }else{
            this.models.push('session');
        }
        for(let i=0; i<this.models.length; i++){
            let name = this.models[i];
            let model = require('./models/' + name);
            this[name] = new model(this);
            this[name].name = name;
        }
        r();
    });
}

Db.prototype.register = function(name, _class){
    this.models.push(name);
    this[name] = new _class(this);
    this[name].name = name;
}
Db.prototype.register_instance = function(name, obj){
    this.models.push(name);
    obj.name = name;
    this[name] = obj;
}

Db.prototype.disconnect = function(){
    if (this.redis){
        this.redis.disconnect();
        this.sub.disconnect();
    }
    return this.pool.end();
}

Db.prototype.on = function(name, listener){
    if (!this.sub) return;
    return this.sub.on(name, listener);
}

Db.prototype.off = function(name, listener){
    if (!this.sub) return;
    return this.sub.off(name, listener);
}

Db.prototype.subscribe = function(name){
    if (!this.sub) return;
    if (!this._subscribe_clients[name]){
        this._subscribe_clients[name] = 0;
    }
    this._subscribe_clients[name]++;
    console.log("subscribe", name);
    return this.sub.subscribe(name);
}
Db.prototype.unsubscribe = function(name){
    if (!this.sub) return;
    this._subscribe_clients[name]--;
    if (this._subscribe_clients[name]<=0){
        return this.sub.unsubscribe(name);
    }
    return true;
}
Db.prototype.publish = function(channel, message){
    if (!this.redis) return;
    return this.redis.publish(channel, message);
}
Db.prototype.search = async function(table, domains, options){
    try {
        if (this.models.includes(table)){
            return this[table].search(domains, options);
        }
        throw new Error("Model not exists")
    } catch (err) {
        throw err;
    }
}
Db.prototype.count = async function(table, domains, options){
    try {
        if (this.models.includes(table)){
            return this[table].count(domains, options);
        }
        throw new Error("Model not exists")
    } catch (err) {
        throw err;
    }
}
Db.prototype.write = async function(table, args, options){
    try {
        if (this.models.includes(table)){
            return this[table].write(args, options);
        }
        throw new Error("Model not exists")
    } catch (err) {
        throw err;
    }
}

Db.prototype.searchRead = async function(table, domains, options){
    try {
        if (this.models.includes(table)){
            return this[table].read(domains, options);
        }
        throw new Error("Model not exists")
    } catch (err) {
        throw err;
    }
}

Db.prototype.remove = async function(table, domains, options){
    try {
        if (this.models.includes(table)){
            return this[table].remove(domains, options);
        }
        throw new Error("Model not exists")
    } catch (err) {
        throw err;
    }
}

Db.prototype.get = async function(table, id){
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

Db.prototype.getModel = function(model, context){
    if (this.models.includes(model)){
        if (context){
            let _class = this[model].constructor;
            let instance = new _class(this);
            instance.context = context;
            instance.user = context.user || false;
            instance.name = model;
            return instance;
        }
        return this[model];
    }
    throw new Error(`Model ${model} not exists`)
}

Db.prototype.hasModel = function(model){
    return this.models.includes(model);
}

Db.prototype.drop = async function(){
    //get all models, for each model, call init
    let files = this.models;
    //drop all table backwards
    for(let i=files.length-1; i>=0; i--){
        let model = this[files[i]];
        await model._drop();
    }
}

Db.prototype.initialize = async function(){
    //get all models, for each model, call init
    let files = this.models;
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

Db.prototype.sync = async function(){
    //get all models, for each model, call init
    let files = this.models;
    for(let i=0; i<files.length; i++){
        let model = this[files[i]];
        await model.sync();
    }
}

Db.prototype.increase = async function(prefix, start, step, lifetime){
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

Db.prototype.log = async function(username, action, category, info, objectid){
    let Log = this.getModel("sys.log");
    return Log.write({
        username,
        action,
        category,
        info,
        objectid
    });
}

module.exports = Db;
const _ = require("lodash"),
    querystring = require('querystring');

//global routes, used for url builder
const _routes = {};
const _prefixes = {};
function build(url, obj) {
    const params = _.clone(obj);
    const built = url.replace(/(\/:\w+\??)(\(.*\))?/g, function (m, c) {
        c=c.replace(/[/:?]/g, '');
        delete params[c];
        return obj[c] ? '/' + obj[c] : "";
    });
    const qs = querystring.stringify(params);
    return qs.length ? built + "?" + qs : built;
}

const GET=1, POST=2;
function RouteBuilder(prefix){
    this.urls = [];
    this.routes = [];
    this.prefix = prefix;
    this.GET = 1;
    this.POST = 2;
    this.DELETE = 4;
    this.PUT = 8;
}

RouteBuilder.export = function(){
    return {
        routes: _routes,
        prefixes: _prefixes
    }
}

RouteBuilder.prototype.register = function(name, path, method, handler){
    _routes[name] = path;
    _prefixes[name] = this.prefix;
    this.urls.push({path: path, method: method, handler: handler, name: name});
}

RouteBuilder.prototype.post = function(name, path, handler){
    this.register(name, path, this.POST, handler);
}
RouteBuilder.prototype.get = function(name, path, handler){
    this.register(name, path, this.GET, handler);
}
RouteBuilder.prototype.delete = function(name, path, handler){
    this.register(name, path, this.DELETE, handler);
}
RouteBuilder.prototype.put = function(name, path, handler){
    this.register(name, path, this.PUT, handler);
}

RouteBuilder.prototype.use = function(other){
    for(let i=0; i<other.urls.length; i++){
        const url = other.urls[i];
        url.path = other.prefix + url.path;
        this.urls.push(url);
        _prefixes[url.name] = this.prefix + _prefixes[url.name];
    }
}
RouteBuilder.prototype.url = function(name, params){
    if (!_routes[name]) { return '#'; }
    if (params) return (_prefixes[name] + build(_routes[name], params));
    return (_prefixes[name] + _routes[name]);
}
RouteBuilder.prototype.build = function(router){
    for (let i = 0; i < this.urls.length; i++) {
        const url = this.urls[i];
        if (!url.handler){
            console.error("cannot register", url.name, url.path);
            continue;
        }

        if ((url.method & GET) === GET) {
            if (Array.isArray(url.handler)){
                router.get(url.path, ...url.handler);
            }else{
                router.get(url.path, url.handler);
            }
        }
        if ((url.method & POST) === POST) {
            if (Array.isArray(url.handler)){
                router.post(url.path, ...url.handler);
            }else{
                router.post(url.path, url.handler);
            }
        }
        if ((url.method & this.DELETE) === this.DELETE) {
            router.delete(url.path, url.handler);
        }
        if ((url.method & this.PUT) === this.PUT) {
            router.put(url.path, url.handler);
        }
    }
}

module.exports = RouteBuilder;
const _ = require("lodash"),
    querystring = require('querystring');

//global routes, used for url builder
var _routes = {};
var _prefixes = {};
function build(url, obj) { 
    var params = _.clone(obj);
    var url = url.replace(/(\/:\w+\??)(\(.*\))?/g, function (m, c) { 
        c=c.replace(/[/:?]/g, '');
        delete params[c];
        return obj[c] ? '/' + obj[c] : ""; 
    }); 
    var qs = querystring.stringify(params);
    if (qs.length){
        url += "?" + qs;
    }
    return url;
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
    for(var i=0; i<other.urls.length; i++){
        var url = other.urls[i];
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
    for (var i = 0; i < this.urls.length; i++) {
        var url = this.urls[i];
        if (!url.handler){
            console.error("cannot register", url.name, url.path);
            continue;
        }

        if ((url.method & GET) === GET) {
            if (url.handler.construtor === Array){
                router.get(url.path, ...url.handler);
            }else{
                router.get(url.path, url.handler);
            }
        }
        if ((url.method & POST) === POST) {
            if (url.handler.construtor === Array){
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
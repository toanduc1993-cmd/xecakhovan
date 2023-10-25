const { existsSync } = require('fs');
const path = require('path');
const {RouteBuilder} = require('template-core');

var root = {
    async url(req, res, next){
        res.setHeader('content-type', 'text/javascript');
        let db = JSON.stringify(RouteBuilder.export());
        let script = `(function(e,t){typeof exports=="object"&&typeof module<"u"?module.exports=t():typeof define=="function"&&define.amd?define(t):(e=typeof globalThis<"u"?globalThis:e||self,e.Route=t())})(this,function(){"use strict";const e=${db};function t(i,r){var s=Object.assign({},r),i=i.replace(/(\\/:\\w+\\??)(\\(.*\\))?/g,function(l,n){return n=n.replace(/[/:?]/g,""),delete s[n],r[n]?"/"+r[n]:""}),f=new URLSearchParams(s).toString();return f.length&&(i+="?"+f),i}function o(u,r){return e.routes[u]?r?e.prefixes[u]+t(e.routes[u],r):e.prefixes[u]+e.routes[u]:"#"}return{url:o}});`
        res.send(script)
    },
    async static(req, res, next) {
        try {
            let module = req.params.module;
            if (module == 'common'){
                module = 'assets';
            }
            let entry = path.resolve(__dirname, `../${module}/public/${req.params.file}`);
            if (existsSync(entry)){
                res.sendFile(entry);
            }else{
                next();
            }
        } catch (error) {
            next(error);
        }
    },
}

module.exports = root;
const path = require('path');
const core = require('template-core'),
    RouteBuilder = core.RouteBuilder;
//const models = require('./models');
var root = {
    id: 'assets',
    prefix: "/assets",
    name: 'Static assets',
    permissions: {},
    router: core.Router(),
    models: []
};

var rt = new RouteBuilder(root.prefix);
root.install = async function (db) {}

const controller = require('./controller');
rt.get('assets', '/:module/:file(*)', controller.static);
rt.get('assets-url', '/route.js', controller.url);

rt.build(root.router);

const package = require('../../package.json');
const crypto = require('crypto');
const version = crypto.createHash('md5').update(package.version).digest("hex").substring(0, 8);
controller.version = version;

root.init = function(app){
    // const cache_dir = path.resolve(__dirname, '../../assets/cache/js/' + version);
    // if (!fs.existsSync(cache_dir)){
    //     fs.rmdirSync(path.resolve(__dirname, '../../assets/cache/js'), {recursive: true, force: true});
    //     fs.mkdirSync(cache_dir, {recursive: true});
    // }
}


module.exports = root;
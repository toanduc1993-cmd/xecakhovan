var path = require('path');
const config = {
    env: "development", //production
    port: 3406,
    log: {
        path: "console",
        rotate: false,
        level: 'debug', //One of 'fatal', 'error', 'warn', 'info', 'debug', 'trace' or 'silent'.
    },
    app_name: "Liberico Logistic",
    node: "localnode",
    media_dir: path.resolve('./media'),
    database: {
        pg: {
            user: "postgres",
            host: "localhost",
            database: "webtemplate",
            password: "TangoMike1801",
            // password: "pg",      
            
        },
        redis: {host: '127.0.0.1', port: 6379}
    },
    pages: {
        views: path.resolve("./views/metronic"),
        folders: ["frontend"]
    },
    security: {
        secret: 'Un8VRSXQpbK123TQ3GfaM',
        iterations: 92,
        permissionsize: 128,
    },
    session: {
        store: "redis", //redis,pg
        options: {prefix: 'sess:'}
    },
    i18n: {
        locales: ['en', 'vi'],
        directory: __dirname + "/../locales",
        queryParameter: 'hl',
        defaultLocale: 'en'
    },
    btcom_v3: {
        url: 'http://btcom.ipcoms.ml/api/lilog',
        token: 'qwertyuiooopplkjhgfdsazxcvbnm'
    },
    views: 'metronic',
    theme: 'metronic',
    modules: ['system', 'portal', 'product', 'warehouse', 'transport', 'api', 'telegram',
        'sale',
        'purchase',
        'oem',
        'integ-mro',
        'accounting/liabilities',
        'report',
        'nofrontend'] //frontend module must alway be loaded last
}
module.exports = config;

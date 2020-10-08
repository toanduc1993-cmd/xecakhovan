var path = require('path');
const config = {
    env: "development", //production
    port: 3403,
    log: {
        path: "console",
        rotate: false,
        level: 'debug', //One of 'fatal', 'error', 'warn', 'info', 'debug', 'trace' or 'silent'.
    },
    app_name: "Web 2020.01",
    node: "localnode",
    media_dir: path.resolve('./media'),
    database: {
        pg: {
            user: 'pg',
            host: 'localhost',
            //host: '/var/run/postgresql', //for ident authentication
            database: 'webtemplate',
            password: 'pg'
        },
        redis: {host: '127.0.0.1', port: 6379} //use for locking
    },
    pages: {
        views: path.resolve("./views/metronic"),
        folders: ["frontend"]
    },
    security: {
        sessiondb: {host: '127.0.0.1', port: 6379},
        secret: 'Un8VRSXQpbK123TQ3GfaM',
        iterations: 92,
        permissionsize: 128,
        prefix: 'sess:'
    },
    session: {
        store: "redis", //pg
        options: {prefix: 'sess:'} //tableName
    },
    i18n: {
        locales: ['en', 'vi'],
        directory: __dirname + "/../locales",
        queryParameter: 'hl',
        defaultLocale: 'en'
    },
    views: 'metronic',
    theme: 'metronic',
    modules: ['system', 'portal', 'vehicle', 'website/admin', 'website/frontend'] //frontend module must alway be loaded last
}
module.exports = config;

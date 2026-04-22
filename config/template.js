const path = require('path');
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
        secret: 'a-very-secure-secret',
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
    report_cache: {
        // disabled: true,               // uncomment to kill-switch report cache globally
        timezone: 'Asia/Ho_Chi_Minh',
        tiers: {
            live:       { ttl: 1800,    soft_ttl: 300   },
            closing:    { ttl: 7200,    soft_ttl: 900   },
            ytd:        { ttl: 43200,   soft_ttl: 1800  },
            prior_year: { ttl: 259200,  soft_ttl: 3600  },
            archival:   { ttl: 2592000, soft_ttl: 21600 }
        },
        overrides: {},
        skip_models: [],
        single_flight_ttl_ms: 10000
    },
    modules: ['system', 'portal', 'vehicle', 'website/admin', 'website/frontend'] //frontend module must alway be loaded last
}
module.exports = config;

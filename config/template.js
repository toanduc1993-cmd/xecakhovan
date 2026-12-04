const path = require('path');
const config = {
    env: "development", //production
    // true = trang lỗi in vết lỗi (stack) khi env "development" — CHỈ dùng trên máy lập trình. Mặc định tắt (YCBS-03 đợt 3, lỗi lab số 9).
    show_error_stack: false,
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
        // Tăng số này để xoay khoá ký SSO. KHÔNG xoay bằng cách đổi `secret` —
        // làm vậy là văng toàn bộ session web và mọi API JWT đang lưu hành.
        sso_key_version: 1,
        iterations: 92,
        permissionsize: 128,
        prefix: 'sess:'
    },
    // Module SSO (ADR-0005). issuer PHẢI kèm path /sso/oidc — router module được
    // mount tại prefix nên Koa bên trong chỉ thấy path đã bị Express cắt.
    sso: {
        issuer: 'http://localhost:3403/sso/oidc',
    },
    session: {
        name: 'xk.sid', // cookie riêng của XECA Kho vận — không trùng 'connect.sid' của Lilog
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
    // XECA Kho vận (ADR XK-0001): chỉ nạp các module kho + vận + dùng chung. Module khác tắt
    // bằng cách KHÔNG liệt kê ở đây (không xoá thư mục để dễ merge upstream Lilog).
    modules: ['assets', 'system', 'portal', 'product', 'warehouse', 'transport', 'api', 'telegram', 'xeca-khovan', 'nofrontend'], //frontend module must alway be loaded last
}
module.exports = config;

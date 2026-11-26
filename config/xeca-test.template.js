/**
 * XECA Kho vận chạy Ở MÁY trên DB test — cặp với Lilog giả lập (config/lilog-sim.js) để test tích hợp hai chiều
 * hoàn toàn cục bộ. Hướng dẫn: docs/xeca/HUONG_DAN_TEST_INTEG_XECA.md
 *
 *   cp config/xeca-test.template.js config/xeca-test.js   # không commit; sửa mật khẩu DB
 *   SA_CONFIG=xeca-test scripts/xk/setup-db.sh            # lần đầu: dựng bảng + migration kv_*
 *   SA_CONFIG=xeca-test node app.js                        # http://localhost:3413
 *
 * KHÁC config/dev.js (trỏ DB dùng chung xeca_kv trên db.lab.liberico.com.vn): file này chỉ trỏ DB local *_test.
 */
const base = require('./template');

module.exports = Object.assign({}, base, {
    port: 3413,
    node: 'xeca-test',
    database: {
        pg: {
            host: '127.0.0.1',
            port: 5442,                       // docker xk-pg (scripts/xk/docker-compose.dev.yml)
            user: 'xk',
            password: 'ĐỔI_MẬT_KHẨU',
            database: 'xeca_khovan_test',
        },
        redis: {host: '127.0.0.1', port: 6392},   // docker xk-redis
    },
    sso: {issuer: 'http://localhost:3413/sso/oidc'},
});

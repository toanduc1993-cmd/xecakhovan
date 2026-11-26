/**
 * Chế độ GIẢ LẬP LILOG BTCOM — chạy gói @liberico-ai/integ-xeca trên mã nguồn xeca-khovan, để team XECA
 * test tích hợp ở máy mà không cần mã nguồn Lilog (SPEC-integ-xeca-tach-goi §4.8).
 * Hướng dẫn đầy đủ: docs/xeca/HUONG_DAN_TEST_INTEG_XECA.md
 *
 *   cp config/lilog-sim.template.js config/lilog-sim.js   # config/lilog-sim.js không commit
 *   # sửa mật khẩu DB bên dưới, rồi:
 *   scripts/lilog-sim.sh check
 *
 * Ràng buộc (scripts/lilog-sim.sh kiểm, không đạt thì không chạy):
 *   - DB phải ở máy local và tên kết thúc bằng `_test` — KHÔNG trỏ vào DB dùng chung db.lab.liberico.com.vn;
 *   - Redis RIÊNG, khác Redis của tiến trình XECA: pub/sub không tách theo số DB, dùng chung sẽ nhận nhầm sự kiện;
 *   - cookie phiên khác tên với XECA (`xk.sid`) — cookie tách theo host, không theo cổng.
 */
const base = require('./template');

module.exports = Object.assign({}, base, {
    port: 3417,                               // 3413 = XECA; 3407 thường là Lilog dev thật — tránh cả hai
    node: 'lilog-sim',
    app_name: 'Lilog giả lập (integ-xeca)',
    database: {
        pg: {
            host: '127.0.0.1',
            port: 5442,                       // docker xk-pg
            user: 'xk',
            password: 'ĐỔI_MẬT_KHẨU',         // mật khẩu của xk-pg
            database: 'lilog_sim_test',       // bắt buộc *_test
        },
        redis: {host: '127.0.0.1', port: 6393},   // docker xk-redis-sim — KHÔNG dùng 6392 của XECA
    },
    session: Object.assign({}, base.session, {
        name: 'lilog-sim.sid',
        options: {prefix: 'lilogsim:'},
    }),
    security: Object.assign({}, base.security, {
        secret: 'lilog-sim-local-only',
        prefix: 'lilogsim:',
    }),
    sso: {issuer: 'http://localhost:3417/sso/oidc'},
    // Giống Lilog BTCOM ở phần gói cần: kho, vận chuyển, tuyến (điểm nhận chặng 2). KHÔNG có 'xeca-khovan'.
    // Gói nạp từ node_modules/@liberico-ai/integ-xeca (scripts/lilog-sim.sh link).
    modules: ['assets', 'system', 'portal', 'product', 'warehouse', 'transport', 'route', 'api',
        '@liberico-ai/integ-xeca', 'nofrontend'],
});

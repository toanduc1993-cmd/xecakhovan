// Mẫu config production cho GKE (SPEC-trien-khai-gcp §3). KHÔNG commit bản thật.
// Chép ra ngoài repo, điền giá trị, rồi tạo Secret:
//   kubectl -n xeca-khovan create secret generic xeca-khovan-config --from-file=runtime.js=<đường dẫn>
// Image đặt SA_CONFIG=runtime → config/index.js nạp /app/config/runtime.js (mount từ Secret).
const path = require('path');
const base = require('./template');

module.exports = Object.assign({}, base, {
    env: 'production', // cookie phiên `secure`
    port: 3403,
    proxy_mode: 1, // sau GCE load balancer: tin X-Forwarded-* của 1 lớp proxy
    log: {path: 'console', rotate: false, level: 'info'}, // stdout → Cloud Logging
    app_name: 'XECA Kho vận',
    node: 'gke',
    media_dir: path.resolve('./media'),
    database: {
        pg: {
            host: '10.103.182.3', // IP nội bộ Cloud SQL database-xeca-prd-1
            port: 5432,
            database: 'xeca_khovan',
            user: 'xeca_khovan',
            password: '<MẬT KHẨU USER xeca_khovan>',
            max: 20, // mỗi pod; 2 pod = 40 kết nối
        },
        redis: {
            host: 'redis.xeca-khovan.svc.cluster.local',
            port: 6379,
            password: '<MẬT KHẨU REDIS — trùng Secret redis>',
        },
    },
    security: Object.assign({}, base.security, {
        // Chuỗi ngẫu nhiên dài (vd `openssl rand -hex 32`). GIỮ CỐ ĐỊNH: dùng mã hoá cấu hình
        // Service Provider và ký phiên/JWT — đổi là mất toàn bộ cấu hình provider.
        secret: '<SECRET NGẪU NHIÊN>',
    }),
    sso: {issuer: 'https://khovan.xeca.vn/sso/oidc'},
});

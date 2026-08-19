/**
 * Sinh khoá cho module SSO — TẤT CẢ derive từ `config.security.secret` bằng HKDF-SHA256.
 * Xem ADR-0005 mục "Khoá ký derive từ config.security.secret".
 *
 * Vì sao derive chứ không dùng thẳng `security.secret`:
 *   secret đó đang gánh 2 việc rồi — secret của express-session (core/index.js) và khoá ký
 *   HS256 cho API JWT (modules/api/authentication.js). Dùng lại nguyên bytes cho khoá ký OIDC
 *   là key reuse giữa các thuật toán khác nhau. HKDF với `info` riêng cho từng mục đích là
 *   cách tách miền chuẩn (RFC 5869).
 *
 * Vì sao EdDSA chứ không RS256:
 *   khoá riêng Ed25519 đúng bằng 32 byte entropy nên derive tất định được. Khoá RSA thì KHÔNG —
 *   Node và jose không có API sinh RSA từ seed. Đây là ràng buộc kỹ thuật, không phải lựa chọn.
 *
 * Xoay khoá: tăng `config.security.sso_key_version`. TUYỆT ĐỐI không xoay bằng cách đổi
 *   `security.secret` — làm vậy là văng toàn bộ session web và mọi API JWT đang lưu hành.
 */
const crypto = require('crypto');

// PKCS#8 header cố định của Ed25519 (RFC 8410): SEQUENCE + version + AlgorithmIdentifier
// (OID 1.3.101.112) + OCTET STRING(0x22) bọc OCTET STRING(0x20) chứa 32 byte seed.
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SALT = Buffer.from('lilog-sso-jwks-salt');

/**
 * HKDF không sinh thêm entropy — khoá ký mạnh đúng bằng entropy của `security.secret`.
 * Nhưng cái quyết định là ENTROPY chứ không phải độ dài: 21 ký tự base62 sinh ngẫu nhiên
 * đã là ~125 bit, vượt xa tầm brute-force. Một passphrase 30 ký tự do người nghĩ ra thì
 * chỉ ~40-60 bit — dài hơn mà yếu hơn nhiều.
 *
 * Nên: chặn cứng ở 16 byte (~95 bit nếu base62, đủ cho mọi mục đích thực tế) và chặn
 * thẳng các giá trị mẫu/quá phổ biến; từ 16 đến 32 byte thì cảnh báo lúc boot chứ không
 * chặn — secret hiện hành của hệ thống đã đang ký API JWT (HS256) và session cookie, nếu
 * nó đủ cho hai việc đó thì đủ cho khoá ký SSO.
 */
const MIN_SECRET_BYTES = 16;
const RECOMMENDED_SECRET_BYTES = 32;

// Giá trị mẫu trong repo/tài liệu và các secret "cho có". Dài bao nhiêu cũng vô nghĩa
// vì chúng nằm trong mọi wordlist.
const WEAK_SECRETS = new Set([
    'a-very-secure-secret',   // config/template.js
    'secret', 'changeme', 'change-me', 'password', 'test', 'dev',
    'your-secret-key', 'supersecret', 'topsecret',
]);

const INFO = {
    SIGNING: (v) => `sso:sig:ed25519:v${v}`,
    COOKIE: (v) => `sso:cookie:v${v}`,
    CLIENT_SECRET_KEK: (v) => `sso:client-secret-kek:v${v}`,
};

function assertSecret(secret) {
    if (typeof secret !== 'string' || !secret.length) {
        throw new Error('SSO: config.security.secret trống — không derive được khoá ký');
    }
    if (WEAK_SECRETS.has(secret.toLowerCase())) {
        throw new Error(
            'SSO: config.security.secret đang dùng giá trị mẫu/phổ biến. ' +
            'Giá trị này nằm trong mọi wordlist — khoá ký SSO, session cookie và API JWT đều đoán được. ' +
            'Thay bằng chuỗi ngẫu nhiên: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64url\'))"');
    }
    const bytes = Buffer.byteLength(secret, 'utf8');
    if (bytes < MIN_SECRET_BYTES) {
        throw new Error(
            `SSO: config.security.secret chỉ dài ${bytes} byte, tối thiểu ${MIN_SECRET_BYTES} byte. ` +
            'HKDF không sinh thêm entropy — khoá ký SSO mạnh đúng bằng entropy của secret này.');
    }
}

/**
 * Đánh giá secret để log cảnh báo lúc boot. KHÔNG chặn — chỉ nói cho người vận hành biết.
 * Trả về chuỗi cảnh báo, hoặc null nếu không có gì để nói.
 *
 * Cố tình không "đo entropy" bằng heuristic phức tạp: mọi ước lượng entropy trên một chuỗi
 * đơn lẻ đều đoán mò. Chỉ báo hai thứ quan sát được: quá ngắn so với khuyến nghị, và
 * nghèo loại ký tự (dấu hiệu chuỗi do người gõ ra).
 */
function secretWarning(secret) {
    const bytes = Buffer.byteLength(secret, 'utf8');
    const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((re) => re.test(secret)).length;

    if (classes <= 2 && bytes < RECOMMENDED_SECRET_BYTES) {
        return `config.security.secret dài ${bytes} byte và chỉ có ${classes} loại ký tự — nhiều khả năng là chuỗi do người đặt, `
            + 'entropy thực có thể thấp hơn độ dài rất nhiều. Nên thay bằng chuỗi ngẫu nhiên 32 byte.';
    }
    if (bytes < RECOMMENDED_SECRET_BYTES) {
        return `config.security.secret dài ${bytes} byte (khuyến nghị >= ${RECOMMENDED_SECRET_BYTES}). `
            + 'Chấp nhận được NẾU chuỗi này do máy sinh ngẫu nhiên; nếu do người đặt thì phải thay.';
    }
    return null;
}

function assertVersion(version) {
    if (!Number.isInteger(version) || version < 1) {
        throw new Error(`SSO: config.security.sso_key_version phải là số nguyên >= 1, nhận "${version}"`);
    }
}

/** HKDF-SHA256. `info` tách miền — cùng secret, khác info thì khác khoá hoàn toàn. */
function derive(secret, info, length = 32) {
    return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret, 'utf8'), SALT, Buffer.from(info), length));
}

/** Ed25519 private key từ 32 byte seed derive được. */
function signingKey(secret, version) {
    const seed = derive(secret, INFO.SIGNING(version));
    const der = Buffer.concat([ED25519_PKCS8_PREFIX, seed]);
    return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}

/** JWK thumbprint theo RFC 7638 — kid ổn định, RP cache được. */
function thumbprint(jwk) {
    const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x });
    return crypto.createHash('sha256').update(canonical).digest('base64url');
}

function privateJwk(secret, version) {
    const jwk = signingKey(secret, version).export({ format: 'jwk' });
    return Object.assign({}, jwk, { kid: thumbprint(jwk), use: 'sig' });
}

/**
 * JWKS nạp vào oidc-provider: khoá version hiện tại đứng ĐẦU (dùng để ký), khoá version
 * trước giữ lại để RP còn cache JWKS cũ vẫn verify được token đã phát.
 * Gỡ khoá cũ sau >= 1 chu kỳ TTL của IdToken bằng cách... không làm gì: lần tăng version
 * kế tiếp sẽ đẩy nó ra khỏi mảng.
 */
function jwks(secret, version) {
    assertSecret(secret);
    assertVersion(version);
    const keys = [privateJwk(secret, version)];
    if (version > 1) { keys.push(privateJwk(secret, version - 1)); }
    return keys;
}

/** Khoá ký cookie của provider — cũng giữ version trước để cookie đang lưu hành không vỡ. */
function cookieKeys(secret, version) {
    assertSecret(secret);
    assertVersion(version);
    const keys = [derive(secret, INFO.COOKIE(version), 32).toString('base64')];
    if (version > 1) { keys.push(derive(secret, INFO.COOKIE(version - 1), 32).toString('base64')); }
    return keys;
}

/** KEK bọc client_secret trong DB (xem lib/secretbox.js). */
function clientSecretKek(secret, version) {
    assertSecret(secret);
    assertVersion(version);
    return derive(secret, INFO.CLIENT_SECRET_KEK(version), 32);
}

/** Đọc cấu hình từ app, kèm mặc định. Gọi ở mọi nơi cần khoá để chỉ có 1 chỗ biết tên config. */
function fromConfig(config) {
    const secret = config && config.security && config.security.secret;
    const version = (config && config.security && config.security.sso_key_version) || 1;
    assertSecret(secret);
    assertVersion(version);
    return { secret, version };
}

module.exports = {
    INFO, MIN_SECRET_BYTES, RECOMMENDED_SECRET_BYTES, WEAK_SECRETS,
    assertSecret, secretWarning, assertVersion, derive, signingKey, thumbprint, privateJwk,
    jwks, cookieKeys, clientSecretKek, fromConfig,
};

/**
 * Bọc/mở client_secret lưu trong DB bằng AES-256-GCM.
 *
 * KEK derive từ `config.security.secret` (lib/keys.clientSecretKek) — không có secret mới
 * nào phải phân phối. GCM cho luôn tính toàn vẹn: sửa 1 bit trong DB thì open() ném lỗi
 * chứ không trả về plaintext rác.
 *
 * Định dạng: `v<keyVersion>.<iv_b64url>.<tag_b64url>.<ciphertext_b64url>`
 * keyVersion nằm trong chuỗi để sau khi tăng sso_key_version còn biết hàng cũ bọc bằng KEK nào.
 */
const crypto = require('crypto');
const keys = require('./keys');

const IV_BYTES = 12;   // khuyến nghị của GCM
const TAG_BYTES = 16;

function seal(secret, version, plaintext) {
    if (typeof plaintext !== 'string' || !plaintext.length) {
        throw new Error('SSO secretbox: plaintext trống');
    }
    const kek = keys.clientSecretKek(secret, version);
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv);
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v${version}.${iv.toString('base64url')}.${tag.toString('base64url')}.${ct.toString('base64url')}`;
}

function open(secret, token) {
    if (typeof token !== 'string') { throw new Error('SSO secretbox: token không phải chuỗi'); }
    const parts = token.split('.');
    if (parts.length !== 4 || parts[0][0] !== 'v') {
        throw new Error('SSO secretbox: định dạng token sai');
    }
    const version = Number(parts[0].slice(1));
    keys.assertVersion(version);
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ct = Buffer.from(parts[3], 'base64url');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
        throw new Error('SSO secretbox: iv/tag sai độ dài');
    }
    const kek = keys.clientSecretKek(secret, version);
    const decipher = crypto.createDecipheriv('aes-256-gcm', kek, iv);
    decipher.setAuthTag(tag);
    // final() ném nếu tag không khớp — dữ liệu bị sửa hoặc sai KEK.
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

/** Sinh client_secret mới. 32 byte ngẫu nhiên, base64url. */
function generate() {
    return crypto.randomBytes(32).toString('base64url');
}

module.exports = { seal, open, generate, IV_BYTES, TAG_BYTES };

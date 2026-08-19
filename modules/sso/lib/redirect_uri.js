/**
 * Kiểm tra redirect_uri của client SSO.
 *
 * Redirect URI là điểm yếu kinh điển của OAuth: nới lỏng ở đây là mở đường cho attacker
 * lái authorization code sang máy chủ của họ. Nguyên tắc: KHỚP TUYỆT ĐỐI, không wildcard,
 * không so sánh theo prefix.
 */
const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function validate(uri, { allowInsecureLocalhost = true } = {}) {
    if (typeof uri !== 'string' || !uri.trim()) {
        throw new Error('redirect_uri trống');
    }
    if (uri !== uri.trim()) {
        throw new Error(`redirect_uri "${uri}" có khoảng trắng thừa ở đầu/cuối`);
    }
    if (uri.includes('*')) {
        throw new Error(`redirect_uri "${uri}" chứa wildcard — không được phép, phải khai báo từng URI đầy đủ`);
    }

    let parsed;
    try {
        parsed = new URL(uri);
    } catch (e) {
        throw new Error(`redirect_uri "${uri}" không phải URL hợp lệ: ${e.message}`);
    }

    if (parsed.hash) {
        throw new Error(`redirect_uri "${uri}" không được có fragment (#...)`);
    }

    // App native (AppAuth) dùng custom scheme hoặc https. Web thì bắt buộc https,
    // trừ localhost khi dev — vòng đời code quá ngắn để MITM trên loopback là mối lo thực tế.
    if (parsed.protocol === 'http:') {
        const isLocal = ALLOWED_LOCAL_HOSTS.has(parsed.hostname) || ALLOWED_LOCAL_HOSTS.has(`[${parsed.hostname}]`);
        if (!allowInsecureLocalhost || !isLocal) {
            throw new Error(`redirect_uri "${uri}" dùng http — chỉ chấp nhận https, hoặc http://localhost cho môi trường dev`);
        }
    } else if (parsed.protocol !== 'https:' && !parsed.protocol.includes('.')) {
        // Custom scheme của app native phải có dấu chấm (reverse-DNS) theo RFC 8252 §7.1,
        // ví dụ com.lilog.app:/oauth — chặn scheme chung chung dễ bị app khác cướp.
        throw new Error(`redirect_uri "${uri}" dùng scheme "${parsed.protocol.replace(':', '')}" không hợp lệ. ` +
            'Web dùng https, app native dùng custom scheme reverse-DNS (vd com.lilog.app:/oauth).');
    }

    return uri;
}

function validateAll(uris, opts) {
    if (!Array.isArray(uris) || !uris.length) {
        throw new Error('Client phải có ít nhất 1 redirect_uri');
    }
    const seen = new Set();
    for (const uri of uris) {
        validate(uri, opts);
        if (seen.has(uri)) { throw new Error(`redirect_uri "${uri}" bị khai báo trùng`); }
        seen.add(uri);
    }
    return uris;
}

module.exports = { validate, validateAll, ALLOWED_LOCAL_HOSTS };

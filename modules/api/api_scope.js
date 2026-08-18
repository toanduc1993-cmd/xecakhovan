/**
 * api_scope — thu hẹp bề mặt API theo LOẠI TÀI KHOẢN (`account.account_type`).
 *
 * Module `api` chỉ giữ CƠ CHẾ; DANH SÁCH cho phép do module sở hữu loại tài khoản đó tự đăng ký
 * (vd `modules/btnet` đăng ký scope 'member' cho App BTNET Member trong `root.loaded()`).
 * Nhờ vậy `api` không biết gì về btnet/app di động — thêm platform mới không phải sửa file này.
 *
 * VÌ SAO CẦN, khi đã có phân quyền theo role?
 * Phân quyền là allow-list theo *permission id*, phụ thuộc cấu hình role trong DB: gán nhầm role,
 * hoặc một model mới khai `permissions()` lỏng, là tài khoản với tay được sang model khác.
 * Lớp này deny-by-default, cố định trong code, chạy TRƯỚC khi chạm model.
 *
 * FAIL-CLOSED: mọi account_type khác 'system' đều là tài khoản BỊ GIỚI HẠN. Không có scope đăng ký
 * cho loại đó → từ chối tất cả. Quên đăng ký thì API tắt, chứ không mở toang.
 */
const { ACCOUNT_TYPE } = require('../system/models/user');
const { fail } = require('template-core/lib/response');

/**
 * account_type → { exact: Map(model → true|false|Set), patterns: [{prefix, value}] }.
 * Xem `registerScope` cho cú pháp surface và thứ tự ưu tiên.
 */
const SCOPES = new Map();

const DENY_CODE = 'API_SCOPE_DENIED';
const DENY_MESSAGE = 'Tài khoản không được phép gọi API này';

// Method hạ tầng — chặn kể cả khi model khai wildcard `true`. api.execute2 cũng chặn lần nữa.
const NEVER_ALLOWED = new Set(['init', 'sync']);

/** Chuẩn hoá giá trị một entry: true | false | string[] → true | false | Set. */
function normalizeEntry(key, value) {
    if (value === true || value === false) return value;
    if (Array.isArray(value) && value.length) return new Set(value);
    throw new Error(`registerScope: '${key}' phải là true, false, hoặc mảng method không rỗng`);
}

/**
 * Đăng ký bề mặt API cho một loại tài khoản.
 *
 * @param {string} accountType giá trị `account.account_type` (vd 'member')
 * @param {Object} surface — key là tên model chính xác (`bt.member.order`) hoặc **pattern tiền tố**
 *   (`bt.member.*`, khớp mọi model con: `bt.member.order`, `bt.member.order.line`; KHÔNG khớp
 *   chính `bt.member`). Value:
 *     - `string[]` — chỉ các method này
 *     - `true`     — mọi method công khai (vẫn chặn `init`/`sync`/`_*`)
 *     - `false`    — CẤM, dùng để khoét lỗ trong pattern (vd `'bt.member.admin': false`)
 *
 * THỨ TỰ ƯU TIÊN (quyết định rõ ràng, không phụ thuộc thứ tự khai trong object):
 *   1. Khớp chính xác tên model → dùng luôn, KHÔNG rơi xuống pattern.
 *   2. Pattern khớp dài nhất thắng (`bt.member.admin.*` thắng `bt.member.*`).
 *   3. Không khớp gì → CẤM (deny-by-default).
 */
function registerScope(accountType, surface) {
    if (!accountType || accountType === ACCOUNT_TYPE.SYSTEM) {
        throw new Error('registerScope: accountType không hợp lệ (không giới hạn được tài khoản hệ thống)');
    }
    if (!surface || typeof surface !== 'object') {
        throw new Error('registerScope: surface phải là object { model: true | false | string[] }');
    }
    // Map/Set: tra cứu không đụng prototype chain ('constructor'/'toString' không lọt lưới).
    const exact = new Map();
    const patterns = [];
    for (const [key, value] of Object.entries(surface)) {
        if (key === '*' || key.startsWith('*')) {
            throw new Error(`registerScope: pattern '${key}' quá rộng — phải có tiền tố cụ thể`);
        }
        if (key.endsWith('.*')) {
            const prefix = key.slice(0, -1); // 'bt.member.*' → 'bt.member.'
            if (prefix.length < 2) throw new Error(`registerScope: pattern '${key}' quá rộng`);
            patterns.push({ prefix, value: normalizeEntry(key, value) });
        } else if (key.indexOf('*') >= 0) {
            throw new Error(`registerScope: '${key}' — chỉ hỗ trợ pattern dạng tiền tố 'a.b.*'`);
        } else {
            exact.set(key, normalizeEntry(key, value));
        }
    }
    // Dài nhất trước → khớp đầu tiên là khớp cụ thể nhất.
    patterns.sort((a, b) => b.prefix.length - a.prefix.length);
    const scope = { exact, patterns };
    SCOPES.set(accountType, scope);
    return scope;
}

/** Tra entry áp dụng cho `model`: exact trước, rồi pattern dài nhất. null = không khớp gì. */
function resolveEntry(scope, model) {
    if (scope.exact.has(model)) return scope.exact.get(model);
    for (const p of scope.patterns) {
        if (model.startsWith(p.prefix)) return p.value;
    }
    return null;
}

/** Tài khoản bị giới hạn = đã xác thực và account_type khác 'system'. */
function isScopedRequest(req) {
    if (!req.user) return false;
    const type = req.user.account_type;
    // Tài khoản cũ chưa phân loại (undefined/null) coi như hệ thống — không đổi hành vi hiện có.
    if (!type || type === ACCOUNT_TYPE.SYSTEM) return false;
    return true;
}

function logDenied(req, detail) {
    const logger = req.core && req.core.logger;
    if (logger && typeof logger.warn === 'function') {
        logger.warn({
            user_id: req.user && req.user.id,
            account_type: req.user && req.user.account_type,
            request_id: req.id,
            ...detail,
        }, 'api scope denied');
    }
}

/**
 * Trả lời từ chối. `legacy` = true cho /api/v1 (v1Adapter không bọc middleware này nên phải tự
 * phát đúng shape cũ `{ok:false, message}`).
 */
function deny(req, res, detail, legacy) {
    logDenied(req, detail);
    res.status(403);
    return res.json(legacy
        ? { ok: false, message: DENY_MESSAGE }
        : fail(DENY_CODE, DENY_MESSAGE, { request_id: req.id }));
}

/**
 * Chặn thẳng route không thuộc bề mặt của tài khoản bị giới hạn (/execute dạng body, /upload,
 * toàn bộ v1). Đặt NGAY SAU passport.authenticate: từ chối trước idempotency để request không
 * được phép không sinh cache.
 */
function denyScoped({ route, legacy = false } = {}) {
    return function (req, res, next) {
        if (!isScopedRequest(req)) return next();
        return deny(req, res, { route }, legacy);
    };
}

/** Guard cho /:model/:method — chỉ cho đúng (model, method) trong scope đã đăng ký. */
function scopeGuard({ legacy = false } = {}) {
    return function (req, res, next) {
        if (!isScopedRequest(req)) return next();
        const scope = SCOPES.get(req.user.account_type);
        // Fail-closed: loại tài khoản bị giới hạn nhưng chưa module nào đăng ký bề mặt.
        if (!scope) return deny(req, res, { reason: 'no_scope_registered' }, legacy);

        // Cùng phép chuẩn hoá với api.execute2: 'bt-member-order' → 'bt.member.order'.
        const model = String((req.params && req.params.model) || '').replace(/-/g, '.');
        const method = String((req.params && req.params.method) || '');
        const entry = resolveEntry(scope, model);
        // null = không khớp exact lẫn pattern; false = bị khoét lỗ CẤM trong pattern.
        if (entry === null || entry === false) return deny(req, res, { model, method }, legacy);
        if (NEVER_ALLOWED.has(method) || method.indexOf('_') === 0) {
            return deny(req, res, { model, method, reason: 'internal_method' }, legacy);
        }
        if (entry !== true && !entry.has(method)) return deny(req, res, { model, method }, legacy);
        return next();
    };
}

/** Chỉ dùng cho test — xoá toàn bộ scope đã đăng ký. */
function _resetScopes() {
    SCOPES.clear();
}

module.exports = { registerScope, scopeGuard, denyScoped, isScopedRequest, resolveEntry, DENY_CODE, SCOPES, _resetScopes };

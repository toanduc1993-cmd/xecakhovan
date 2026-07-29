/**
 * v1 response adapter — maintains legacy response shape while routing through v2 handlers.
 *
 * v2 envelope: { data, error: null|{code,message,...}, meta }
 * v1 shapes per endpoint:
 *   - search:       { data, meta: {page, pages, perpage, total} }
 *   - read:         { data }  (record, not array)
 *   - write:        { ok: true, message: "Thành công!", result } | { ok: false, message }
 *   - execute:      { ok: true, message: "Thành công!", result } | { ok: false, message } (always status 200)
 *   - execute2:     same as execute
 *   - delete:       { ok: true, message: "N record deleted." } | { ok: false, message }
 *   - auth-login:   success {token, exp, refreshToken} | error {} (status 401)
 *   - auth-refresh: success {token, exp, refreshToken} | error {message: "Unauthenticated"} (status 401)
 *
 * Usage: chain before handler → `[v1Adapter('execute'), passport.authenticate(...), common.execute]`
 *
 * MIDDLEWARE ORDER: when combined with idempotency, `idempotency` must be registered BEFORE
 *   `v1Adapter` so v1Adapter wraps res.json AFTER idempotency. At invocation time (LIFO unwrap)
 *   v1Adapter transforms envelope → legacy FIRST, then idempotency caches the legacy body.
 *   Reversing this order would cache v2 envelopes against v1 clients.
 *
 * DEPRECATION: scheduled for removal 2 sprint after v2 launch. Track consumer migration in
 *   doc/adr/ADR-v2-response-envelope.md (pending).
 */
function v1Adapter(kind) {
    return function (_req, res, next) {
        const origJson = res.json.bind(res);
        res.json = function (body) {
            if (!body || typeof body !== 'object' || !('data' in body) || !('error' in body)) {
                return origJson(body);
            }
            if (body.error) {
                // execute/execute2 historically returned 200 on ApiError — restore that.
                if ((kind === 'execute' || kind === 'execute2') && res.statusCode === 500) {
                    res.status(200);
                }
                switch (kind) {
                    case 'auth-login':
                        return origJson({});
                    case 'auth-refresh':
                        return origJson({ message: 'Unauthenticated' });
                    default: {
                        // 64B-BE — error.details (object, model đính qua err.details) trải lên
                        // top-level để App máy-đọc (vd error_code + open_visit khi open() bị chặn).
                        // ok/message đặt SAU nên không thể bị details ghi đè — App cũ không đổi.
                        const details = body.error.details;
                        const extra = (details && typeof details === 'object' && !Array.isArray(details)) ? details : {};
                        return origJson(Object.assign({}, extra, { ok: false, message: body.error.message }));
                    }
                }
            }
            switch (kind) {
                case 'search':
                    return origJson({ data: body.data, meta: body.meta || {} });
                case 'read':
                    return origJson({ data: body.data });
                case 'write':
                case 'execute':
                case 'execute2':
                    return origJson({ ok: true, message: 'Thành công!', result: body.data });
                case 'delete': {
                    const n = body.data && body.data.deleted;
                    return origJson({ ok: true, message: `${n} record deleted.` });
                }
                case 'auth-login':
                case 'auth-refresh':
                    return origJson(body.data || {});
                default:
                    return origJson(body);
            }
        };
        next();
    };
}

module.exports = { v1Adapter };

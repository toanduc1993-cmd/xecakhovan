/**
 * Màn hình xen giữa (interaction) của oidc-provider: đăng nhập và đồng ý cấp quyền.
 *
 * Nguyên tắc: KHÔNG dựng hệ đăng nhập thứ hai. Form login ở đây đi qua đúng
 * passport.authenticate('local') mà /system/login đang dùng, nên mọi quy tắc hiện có
 * (chính sách mật khẩu, đếm số lần sai, khoá tài khoản, nâng cấp hash argon2) tự động áp
 * dụng. Viết lại phần verify mật khẩu ở đây là cách chắc chắn nhất để bỏ sót một trong số đó.
 *
 * Session bridging: đăng nhập thành công thì req.logIn() dựng luôn express-session. Đó CHÍNH
 * LÀ phiên SSO — lần sau RP khác đẩy user sang, req.user đã có nên không phải nhập lại
 * mật khẩu. Ngược lại, đăng xuất khỏi web lilog là mất phiên SSO.
 */
const passport = require('passport');
const providerLib = require('./lib/provider');
const { createAccountService } = require('./lib/account');

let accounts = null;

function init(app) {
    accounts = createAccountService(app);
}

const NOT_READY = 'Dịch vụ đăng nhập chưa sẵn sàng, vui lòng thử lại sau ít phút.';

function requireProvider(req, res) {
    const provider = providerLib.get();
    if (!provider) {
        res.status(503).render('error', { message: NOT_READY, error: false });
        return null;
    }
    return provider;
}

/**
 * Bản dành cho POST đăng nhập: form login KHÔNG submit thường.
 * views/metronic/login.pug nạp login-general.js, script này chặn nút bấm, ajaxSubmit và chờ
 * JSON {ok, url} / {ok:false, message} — đúng giao kèo mà modules/system/home.processLogin
 * đang dùng với ?noredirect=true. Trả redirect hoặc HTML ở đây thì jQuery đi theo redirect,
 * nhận HTML, thấy response.ok là undefined và hiện một thanh đỏ RỖNG.
 */
function requireProviderJson(req, res) {
    const provider = providerLib.get();
    if (!provider) {
        res.status(503).json({ ok: false, message: NOT_READY });
        return null;
    }
    return provider;
}

const NO_SUBJECT = 'Tài khoản chưa có định danh SSO. Vui lòng báo quản trị hệ thống.';

/**
 * accountId của phiên OIDC. Trả null nếu tài khoản không có sso_sub.
 *
 * Đưa thẳng undefined cho oidc-provider thì nó ném "accountId must be a non-empty string"
 * và RP chỉ nhận được server_error — log không nói được là tài khoản nào, RP nào. Chặn tại
 * đây để lỗi có ngữ cảnh, và để người dùng thấy câu tiếng Việt thay vì trang lỗi của provider.
 */
function subjectOf(req, user) {
    const sub = user && user.sso_sub;
    if (typeof sub === 'string' && sub) { return sub }
    req.core.logger.error({ username: user && user.username, user_id: user && user.id },
        'SSO: tài khoản không có sso_sub — không mở được phiên OIDC');
    return null;
}

/**
 * Client_id không có trong provider — đây là LỖI CẤU HÌNH, không phải chuyện phân quyền.
 *
 * Tách hẳn khỏi renderDenied/denyJson vì gộp chung đã trả giá một lần: người dùng thấy
 * "Không có quyền truy cập" trong khi bảng sso_client có đủ client, quản trị đi soi
 * allowed_account_types và quyền của tài khoản, còn nguyên nhân thật nằm ở chỗ tiến trình
 * đang phục vụ request chưa nạp client (xem lib/provider.CHANNEL). Thông báo phải chỉ đúng
 * hướng ngay từ dòng đầu.
 *
 * client_id đưa ra ngoài được: chính RP đã gửi nó lên trong URL, không phải bí mật.
 */
function unknownClient(req, res, clientId, { json = false } = {}) {
    req.core.logger.error({ client_id: clientId || null },
        'SSO: client_id không có trong provider — cấu hình chưa được nạp hoặc client bị bỏ qua lúc nạp');
    if (json) {
        return res.json({
            ok: false,
            message: `Ứng dụng "${clientId || '(không rõ)'}" chưa được nạp vào dịch vụ SSO. Đây là lỗi `
                + 'cấu hình phía hệ thống, không phải lỗi tài khoản của bạn — vui lòng báo quản trị hệ thống.',
        });
    }
    return res.status(400).render('sso:client-unknown', { client_id: clientId || '(không rõ)' });
}

/** Từ chối trong luồng AJAX. Lý do đầy đủ chỉ vào log, không ra trình duyệt. */
function denyJson(req, res, client, reason) {
    req.core.logger.warn({
        username: req.user && req.user.username,
        client_id: client && client.clientId,
        reason,
    }, 'SSO: từ chối đăng nhập vào ứng dụng');
    res.json({
        ok: false,
        message: `Tài khoản của bạn không được phép đăng nhập vào ${(client && client.clientName) || 'ứng dụng này'}.`,
    });
}

/** Người dùng hợp lệ nhưng không được vào app này. Lý do chỉ ghi log, không hiện ra ngoài. */
function renderDenied(req, res, client, reason) {
    req.core.logger.warn({
        username: req.user && req.user.username,
        client_id: client && client.clientId,
        reason,
    }, 'SSO: từ chối đăng nhập vào ứng dụng');
    res.status(403).render('sso:denied', {
        client_name: (client && client.clientName) || 'ứng dụng này',
    });
}

/** GET /sso/interaction/:uid — oidc-provider điều hướng người dùng tới đây. */
async function show(req, res, next) {
    const provider = requireProvider(req, res);
    if (!provider) { return }
    try {
        const details = await provider.interactionDetails(req, res);
        const { prompt, params, uid } = details;
        const client = await provider.Client.find(params.client_id);
        if (!client) { return unknownClient(req, res, params.client_id) }

        if (prompt.name === 'login') {
            // Đã có phiên web lilog → đây chính là trải nghiệm SSO: không hỏi lại mật khẩu.
            if (req.user) {
                const check = await accounts.checkClientAccess(req.user, clientMeta(client));
                if (!check.ok) { return renderDenied(req, res, client, check.reason) }
                const sub = subjectOf(req, req.user);
                if (!sub) { return res.status(500).render('error', { message: NO_SUBJECT, error: false }) }
                return provider.interactionFinished(req, res, {
                    login: { accountId: sub },
                }, { mergeWithLastSubmission: false });
            }
            return res.render('login', {
                title: req.core.config.app_name,
                form_action: `/sso/interaction/${uid}/login`,
                login_title: `Đăng nhập vào ${client.clientName}`,
            });
        }

        if (prompt.name === 'consent') {
            return finishConsent(req, res, provider, details, client);
        }

        // Prompt lạ (create, select_account, ...) — không bật tính năng nào sinh ra chúng.
        throw new Error(`SSO: prompt "${prompt.name}" chưa được hỗ trợ`);
    } catch (e) {
        next(e);
    }
}

/**
 * POST /sso/interaction/:uid/login — luôn trả JSON, xem requireProviderJson().
 */
function login(req, res, next) {
    const provider = requireProviderJson(req, res);
    if (!provider) { return }

    passport.authenticate('local', function (err, user) {
        if (err) { return next(err) }
        // Không phân biệt "sai mật khẩu" với "không có tài khoản" — nói rõ là cho phép dò
        // username. Thông báo giống hệt /system/login.
        if (!user) { return res.json({ ok: false, message: 'Sai tên đăng nhập hoặc mật khẩu' }) }

        req.logIn(user, async function (loginErr) {
            if (loginErr) { return next(loginErr) }
            try {
                const details = await provider.interactionDetails(req, res);
                const client = await provider.Client.find(details.params.client_id);
                if (!client) { return unknownClient(req, res, details.params.client_id, { json: true }) }

                // Kiểm tra quyền SAU khi xác thực nhưng TRƯỚC khi kết thúc interaction.
                // Đảo thứ tự (kiểm quyền trước khi biết mật khẩu đúng) sẽ để lộ tài khoản nào
                // có tồn tại; kiểm sau khi đã phát code thì quá muộn.
                const check = await accounts.checkClientAccess(user, clientMeta(client));
                if (!check.ok) { return denyJson(req, res, client, check.reason) }

                // `user` ở đây là dòng do LocalStrategy trả về (User.findForAuth), KHÔNG phải
                // bản deserializeUser đầy đủ — nên sso_sub phải nằm trong danh sách cột của
                // findForAuth. Kiểm tra ở đây để lỗi cấu hình đó không đi tiếp thành 500.
                const sub = subjectOf(req, user);
                if (!sub) { return res.json({ ok: false, message: NO_SUBJECT }) }

                // interactionResult (KHÔNG phải interactionFinished): nó lưu kết quả rồi TRẢ VỀ
                // url thay vì tự phát 303. Trình duyệt sẽ tự đi tiếp bằng location.href.
                const returnTo = await provider.interactionResult(req, res, {
                    login: { accountId: sub },
                }, { mergeWithLastSubmission: false });

                res.json({ ok: true, url: returnTo });
            } catch (e) {
                next(e);
            }
        });
    })(req, res, next);
}

/** POST /sso/interaction/:uid/confirm — người dùng bấm "Cho phép" ở màn consent. */
async function confirm(req, res, next) {
    const provider = requireProvider(req, res);
    if (!provider) { return }
    try {
        const details = await provider.interactionDetails(req, res);
        const client = await provider.Client.find(details.params.client_id);
        // finishConsent đọc client.clientName ngay dòng đầu — không chặn ở đây thì cấu hình
        // thiếu client biến thành TypeError và RP nhận server_error.
        if (!client) { return unknownClient(req, res, details.params.client_id) }
        return finishConsent(req, res, provider, details, client, { explicit: true });
    } catch (e) {
        next(e);
    }
}

/** GET /sso/interaction/:uid/abort — người dùng từ chối. */
async function abort(req, res, next) {
    const provider = requireProvider(req, res);
    if (!provider) { return }
    try {
        await provider.interactionFinished(req, res, {
            error: 'access_denied',
            error_description: 'Người dùng từ chối cấp quyền',
        }, { mergeWithLastSubmission: false });
    } catch (e) {
        next(e);
    }
}

/**
 * Dựng/mở rộng Grant rồi kết thúc interaction.
 * App nội bộ (first_party) được cấp thẳng: bắt nhân viên bấm "cho phép" để hệ thống của
 * chính công ty đọc hồ sơ của họ là nghi thức vô nghĩa, và làm người dùng quen bấm Đồng ý
 * cho mọi thứ — đúng thói quen mà màn consent sinh ra để chống.
 */
async function finishConsent(req, res, provider, details, client, { explicit = false } = {}) {
    const meta = clientMeta(client);
    if (!meta.first_party && !explicit) {
        return res.render('sso:consent', {
            uid: details.uid,
            client_name: client.clientName,
            scopes: (details.params.scope || '').split(' ').filter(Boolean),
        });
    }

    const { grantId } = details;
    let grant;
    if (grantId) {
        grant = await provider.Grant.find(grantId);
    } else {
        grant = new provider.Grant({ accountId: details.session.accountId, clientId: client.clientId });
    }

    const missing = details.prompt.details;
    if (missing.missingOIDCScope) { grant.addOIDCScope(missing.missingOIDCScope.join(' ')) }
    if (missing.missingOIDCClaims) { grant.addOIDCClaims(missing.missingOIDCClaims) }
    if (missing.missingResourceScopes) {
        for (const [indicator, scopes] of Object.entries(missing.missingResourceScopes)) {
            grant.addResourceScope(indicator, scopes.join(' '));
        }
    }

    const newGrantId = await grant.save();
    return provider.interactionFinished(req, res, {
        consent: { grantId: newGrantId },
    }, { mergeWithLastSubmission: true });
}

/**
 * oidc-provider đổi tên metadata sang camelCase trên instance Client, còn thuộc tính riêng
 * của lilog thì giữ nguyên snake_case. Gom về một hình dạng để checkClientAccess() không phải
 * biết chuyện đó.
 */
function clientMeta(client) {
    return {
        client_id: client.clientId,
        active: true,   // client tắt thì không được nạp vào provider ngay từ đầu
        allowed_account_types: client.allowed_account_types,
        required_permission: client.required_permission,
        first_party: client.first_party !== false,
    };
}

module.exports = { init, show, login, confirm, abort, clientMeta };

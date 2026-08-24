/**
 * Quản trị ứng dụng RP trên web lilog.
 *
 * client_secret chỉ hiện ĐÚNG MỘT LẦN, ngay sau khi tạo/xoay. Trong DB chỉ có bản mã hoá,
 * và không có màn nào đọc lại được — muốn xem lại thì phải xoay, và xoay thì RP phải cập nhật.
 * Đó là chủ đích: secret đọc lại được ở màn quản trị là secret nằm trong ảnh chụp màn hình,
 * trong log của trình duyệt, và trong tay bất kỳ ai mượn được phiên quản trị.
 */
const p = require('./auth');
const secretbox = require('./lib/secretbox');
const keys = require('./lib/keys');
const providerLib = require('./lib/provider');
const { validate: validateRedirectUri } = require('./lib/redirect_uri');
const { ACCOUNT_TYPES, AUTH_METHODS, APPLICATION_TYPES } = require('./models/sso.client');

const ctrl = {};

function model(req) { return req.core.db.getModel('sso.client') }

/** Tách textarea nhiều dòng thành mảng, bỏ dòng trống. */
function lines(value) {
    return String(value || '').split('\n').map((s) => s.trim()).filter(Boolean);
}

/**
 * Nạp lại provider sau khi danh sách client đổi — client được nạp tĩnh lúc khởi tạo.
 *
 * Hai bước, không được bỏ bước nào:
 *  1. reload() tại chỗ — để chính người vừa bấm Lưu thấy ngay lỗi nếu cấu hình mới hỏng.
 *  2. broadcast() — tiến trình khác (pm2 cluster) KHÔNG hề biết có thay đổi. Thiếu bước này
 *     thì client mới chỉ tồn tại ở đúng worker phục vụ request quản trị, các worker còn lại
 *     trả "client_id không tồn tại" cho tới lần restart gần nhất.
 */
async function reloadProvider(req) {
    try {
        await providerLib.reload(req.core);
    } catch (e) {
        // Ghi được vào DB nhưng provider chưa nhận: nói thẳng cho người quản trị, đừng để họ
        // tưởng đã xong rồi ngồi debug phía RP.
        req.core.logger.error({ err: e.message }, 'SSO: nạp lại provider sau khi sửa client thất bại');
        throw new Error('Đã lưu vào CSDL nhưng nạp lại dịch vụ SSO thất bại: ' + e.message);
    }
    await providerLib.broadcast(req.core);
}

/**
 * Lỗi nghiệp vụ (URI sai, client_id trùng...) là chuyện thường ngày của người quản trị,
 * không phải sự cố hệ thống. Trả về đúng màn đang thao tác kèm thông báo, giữ nguyên số
 * liệu vừa nhập — thay vì ném ra trang lỗi kèm stack trace.
 */
function friendly(e) {
    if (e && (e.code === '23505' || /duplicate key|unique constraint/i.test(e.message || ''))) {
        return 'Client ID này đã tồn tại — mỗi ứng dụng phải có một Client ID riêng.';
    }
    return (e && e.message) || 'Đã có lỗi xảy ra';
}

async function renderList(req, res, error) {
    const Client = model(req);
    const rows = await Client.search([], { limit: 200, order: ['client_name'] });
    for (const row of rows) {
        row.redirect_uris = await Client.get_redirect_uris(row.id);
    }
    res.render('sso:clients', {
        clients: rows,
        provider_ready: providerLib.isReady(),
        issuer: (req.core.config.sso && req.core.config.sso.issuer) || null,
        error: error || null,
    });
}

function renderForm(req, res, { client, isEdit, redirectUris, postLogout, error }) {
    res.render('sso:client-form', {
        client,
        is_edit: !!isEdit,
        redirect_uris: (redirectUris || []).join('\n'),
        post_logout: (postLogout || []).join('\n'),
        account_types: ACCOUNT_TYPES,
        auth_methods: AUTH_METHODS,
        application_types: APPLICATION_TYPES,
        permissions: req.core.auth.permissions,
        error: error || null,
    });
}

/** Dựng lại đối tượng client từ dữ liệu vừa gửi lên, để form hiện lại đúng thứ người dùng đã nhập. */
function fromBody(body, id) {
    return {
        id: id || null,
        client_id: (body.client_id || '').trim(),
        client_name: (body.client_name || '').trim(),
        application_type: body.application_type || 'web',
        token_endpoint_auth_method: body.token_endpoint_auth_method || 'client_secret_basic',
        allowed_account_types: [].concat(body.allowed_account_types || []).filter(Boolean),
        required_permission: (body.required_permission || '').trim() || null,
        first_party: body.first_party === 'on' || body.first_party === 'true',
        backchannel_logout_uri: (body.backchannel_logout_uri || '').trim() || null,
        active: body.active === 'on' || body.active === 'true',
    };
}

ctrl.list = async function (req, res, next) {
    try {
        req.required(p.VIEW_CLIENT, p.MANAGE_CLIENT);
        await renderList(req, res, null);
    } catch (e) { next(e) }
};

ctrl.form = async function (req, res, next) {
    try {
        req.required(p.MANAGE_CLIENT);
        const Client = model(req);
        let client = null;
        let redirectUris = [];
        if (req.params.id) {
            client = await Client.findById(Number(req.params.id));
            if (!client) { return next(Object.assign(new Error('Không tìm thấy ứng dụng'), { status: 404 })) }
            redirectUris = await Client.get_redirect_uris(client.id);
        }
        renderForm(req, res, {
            client,
            isEdit: !!client,
            redirectUris,
            postLogout: (client && Array.isArray(client.post_logout_redirect_uris))
                ? client.post_logout_redirect_uris : [],
            error: null,
        });
    } catch (e) { next(e) }
};

ctrl.save = async function (req, res, next) {
    const body = req.body || {};
    const isNew = !req.params.id;
    try {
        req.required(p.MANAGE_CLIENT);
    } catch (e) { return next(e) }

    const redirectUris = lines(body.redirect_uris);
    const postLogout = lines(body.post_logout_redirect_uris);
    // Ghi xong rồi mới lỗi (vd nạp lại provider hỏng) thì đừng trả về form: người dùng bấm
    // Lưu lần nữa sẽ đâm vào lỗi trùng client_id. Về danh sách kèm thông báo mới là đúng.
    let persisted = false;

    try {
        const Client = model(req);

        if (!redirectUris.length) { throw new Error('Phải khai báo ít nhất 1 redirect URI') }
        redirectUris.forEach((u) => validateRedirectUri(u));
        postLogout.forEach((u) => validateRedirectUri(u));

        const authMethod = body.token_endpoint_auth_method || 'client_secret_basic';
        const args = {
            client_name: (body.client_name || '').trim(),
            application_type: body.application_type || 'web',
            token_endpoint_auth_method: authMethod,
            allowed_account_types: [].concat(body.allowed_account_types || []).filter(Boolean),
            required_permission: (body.required_permission || '').trim() || null,
            first_party: body.first_party === 'on' || body.first_party === 'true',
            post_logout_redirect_uris: postLogout,
            backchannel_logout_uri: (body.backchannel_logout_uri || '').trim() || null,
            active: body.active === 'on' || body.active === 'true',
        };

        let plainSecret = null;
        if (isNew) {
            args.client_id = (body.client_id || '').trim();
            if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(args.client_id)) {
                throw new Error('Client ID chỉ gồm chữ, số, dấu . _ - và dài 3–50 ký tự');
            }
            if (authMethod !== 'none') {
                const { secret, version } = keys.fromConfig(req.core.config);
                plainSecret = secretbox.generate();
                args.client_secret_enc = secretbox.seal(secret, version, plainSecret);
            }
        } else {
            args.id = Number(req.params.id);
            // Đổi từ confidential sang public thì phải bỏ secret, nếu không lib/clients.js
            // sẽ từ chối nạp client vì cấu hình mâu thuẫn.
            if (authMethod === 'none') { args.client_secret_enc = null }
        }

        const saved = await Client.write(args, {});
        await Client.set_redirect_uris(saved.id, redirectUris);
        persisted = true;

        try {
            await reloadProvider(req);
        } catch (e) {
            // Secret sinh ra chỉ hiện đúng một lần — nuốt nó ở đây là ép người quản trị
            // phải xoay lại ngay. Vẫn hiện secret, kèm cảnh báo provider chưa nhận cấu hình.
            if (plainSecret) {
                return res.render('sso:client-secret', { client: saved, secret: plainSecret, warning: e.message });
            }
            throw e;
        }

        if (plainSecret) {
            return res.render('sso:client-secret', { client: saved, secret: plainSecret, warning: null });
        }
        res.redirect(req._url('sso-client-list'));
    } catch (e) {
        // Quay lại chính form vừa nhập kèm thông báo — không ném ra trang lỗi hệ thống.
        req.core.logger.warn({ err: e.message, client_id: body.client_id }, 'SSO: lưu ứng dụng thất bại');
        if (persisted) { return renderList(req, res, friendly(e)).catch(next) }
        try {
            renderForm(req, res, {
                client: fromBody(body, isNew ? null : Number(req.params.id)),
                isEdit: !isNew,
                redirectUris,
                postLogout,
                error: friendly(e),
            });
        } catch (renderErr) { next(renderErr) }
    }
};

ctrl.rotate_secret = async function (req, res, next) {
    try {
        req.required(p.MANAGE_CLIENT);
        const Client = model(req);
        const client = await Client.findById(Number(req.params.id));
        if (!client) { return next(Object.assign(new Error('Không tìm thấy ứng dụng'), { status: 404 })) }
        if (client.token_endpoint_auth_method === 'none') {
            return renderList(req, res, 'Public client không dùng client secret — bảo vệ bằng PKCE.');
        }

        const { secret, version } = keys.fromConfig(req.core.config);
        const plainSecret = secretbox.generate();
        await Client.write({ id: client.id, client_secret_enc: secretbox.seal(secret, version, plainSecret) }, {});
        await reloadProvider(req);

        // Xoay secret là làm RP hiện tại đăng nhập thất bại cho tới khi nó được cập nhật.
        req.core.logger.warn({ client_id: client.client_id, by: req.user.username },
            'SSO: đã xoay client secret — RP phải cập nhật cấu hình');
        res.render('sso:client-secret', { client, secret: plainSecret, warning: null });
    } catch (e) {
        req.core.logger.warn({ err: e.message }, 'SSO: xoay client secret thất bại');
        renderList(req, res, friendly(e)).catch(next);
    }
};

ctrl.remove = async function (req, res, next) {
    try {
        req.required(p.MANAGE_CLIENT);
        const Client = model(req);
        const id = Number(req.params.id);
        const client = await Client.findById(id);
        if (!client) { return next(Object.assign(new Error('Không tìm thấy ứng dụng'), { status: 404 })) }
        // redirect_uri xoá theo CASCADE (khai ở migration).
        await Client.remove([['id', '=', id]], {});
        await reloadProvider(req);
        req.core.logger.warn({ client_id: client.client_id, by: req.user.username }, 'SSO: đã xoá ứng dụng');
        res.redirect(req._url('sso-client-list'));
    } catch (e) {
        req.core.logger.warn({ err: e.message }, 'SSO: xoá ứng dụng thất bại');
        renderList(req, res, friendly(e)).catch(next);
    }
};

module.exports = ctrl;

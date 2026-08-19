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

/** Nạp lại provider sau khi danh sách client đổi — client được nạp tĩnh lúc khởi tạo. */
async function reloadProvider(req) {
    try {
        await providerLib.reload(req.core);
    } catch (e) {
        // Ghi được vào DB nhưng provider chưa nhận: nói thẳng cho người quản trị, đừng để họ
        // tưởng đã xong rồi ngồi debug phía RP.
        req.core.logger.error({ err: e.message }, 'SSO: nạp lại provider sau khi sửa client thất bại');
        throw new Error('Đã lưu vào CSDL nhưng nạp lại dịch vụ SSO thất bại: ' + e.message);
    }
}

ctrl.list = async function (req, res, next) {
    try {
        req.required(p.VIEW_CLIENT, p.MANAGE_CLIENT);
        const Client = model(req);
        const rows = await Client.search([], { limit: 200, order: ['client_name'] });
        for (const row of rows) {
            row.redirect_uris = await Client.get_redirect_uris(row.id);
        }
        res.render('sso:clients', {
            clients: rows,
            provider_ready: providerLib.isReady(),
            issuer: (req.core.config.sso && req.core.config.sso.issuer) || null,
        });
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
        res.render('sso:client-form', {
            client,
            redirect_uris: redirectUris.join('\n'),
            post_logout: (client && Array.isArray(client.post_logout_redirect_uris)
                ? client.post_logout_redirect_uris : []).join('\n'),
            account_types: ACCOUNT_TYPES,
            auth_methods: AUTH_METHODS,
            application_types: APPLICATION_TYPES,
            permissions: req.core.auth.permissions,
            error: null,
        });
    } catch (e) { next(e) }
};

ctrl.save = async function (req, res, next) {
    try {
        req.required(p.MANAGE_CLIENT);
        const Client = model(req);
        const body = req.body || {};
        const isNew = !req.params.id;

        const redirectUris = lines(body.redirect_uris);
        if (!redirectUris.length) { throw new Error('Phải khai báo ít nhất 1 redirect URI') }
        redirectUris.forEach((u) => validateRedirectUri(u));

        const postLogout = lines(body.post_logout_redirect_uris);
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
        await reloadProvider(req);

        if (plainSecret) {
            return res.render('sso:client-secret', {
                client: saved,
                secret: plainSecret,
            });
        }
        res.redirect(req._url('sso-client-list'));
    } catch (e) { next(e) }
};

ctrl.rotate_secret = async function (req, res, next) {
    try {
        req.required(p.MANAGE_CLIENT);
        const Client = model(req);
        const client = await Client.findById(Number(req.params.id));
        if (!client) { return next(Object.assign(new Error('Không tìm thấy ứng dụng'), { status: 404 })) }
        if (client.token_endpoint_auth_method === 'none') {
            throw new Error('Public client không dùng client secret — bảo vệ bằng PKCE.');
        }

        const { secret, version } = keys.fromConfig(req.core.config);
        const plainSecret = secretbox.generate();
        await Client.write({ id: client.id, client_secret_enc: secretbox.seal(secret, version, plainSecret) }, {});
        await reloadProvider(req);

        // Xoay secret là làm RP hiện tại đăng nhập thất bại cho tới khi nó được cập nhật.
        req.core.logger.warn({ client_id: client.client_id, by: req.user.username },
            'SSO: đã xoay client secret — RP phải cập nhật cấu hình');
        res.render('sso:client-secret', { client, secret: plainSecret });
    } catch (e) { next(e) }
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
    } catch (e) { next(e) }
};

module.exports = ctrl;

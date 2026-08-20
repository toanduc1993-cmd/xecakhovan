/**
 * Cấu hình oidc-provider. Mọi lựa chọn ở đây đều là quyết định bảo mật — đọc kèm ADR-0005.
 */
const { RedisAdapter } = require('./adapter');
const keys = require('./keys');
const clients = require('./clients');
const { createAccountService, SCOPES } = require('./account');
const pages = require('./pages');

// Ed25519 phát sinh HAI tên thuật toán trong JWA: 'EdDSA' (tên cũ, mọi thư viện RP đều
// hiểu) và 'Ed25519' (tên mới theo RFC 8037bis). Bật cả hai để RP cũ/mới đều nói chuyện
// được; client mặc định ký bằng 'EdDSA' vì đó là tên có độ phủ rộng nhất.
const SIGNING_ALGS = ['EdDSA', 'Ed25519'];
const DEFAULT_ID_TOKEN_ALG = 'EdDSA';

const TTL = {
    // Access token ngắn để thu hồi quyền có hiệu lực nhanh mà không cần introspection mỗi request.
    AccessToken: 15 * 60,
    // Authorization code chỉ sống đủ để RP đổi lấy token — RFC khuyến nghị <= 10 phút, 60s là đủ.
    AuthorizationCode: 60,
    IdToken: 15 * 60,
    RefreshToken: 14 * 24 * 60 * 60,
    // Khớp maxAge cookie của express-session (core/index.js) — SSO session không được sống
    // dai hơn session web, nếu không "đăng xuất khỏi lilog" mà app con vẫn vào được.
    Session: 8 * 60 * 60,
    Interaction: 15 * 60,
    Grant: 14 * 24 * 60 * 60,
};

/** Tên hiển thị của client trong ngữ cảnh Koa, an toàn khi không có client nào. */
function clientLabel(ctx) {
    const client = ctx.oidc && ctx.oidc.client;
    if (!client) { return null }
    return client.clientName || client.clientId || null;
}

async function build(app) {
    const { secret, version } = keys.fromConfig(app.config);
    const accounts = createAccountService(app);

    return {
        adapter: RedisAdapter,
        clients: await clients.loadAll(app),

        jwks: { keys: keys.jwks(secret, version) },
        cookies: {
            keys: keys.cookieKeys(secret, version),
            long: { sameSite: 'lax' },
            short: { sameSite: 'lax' },
        },

        findAccount: accounts.findAccount,

        scopes: ['openid', 'offline_access'],
        // Khai báo claim theo scope — đây cũng chính là danh sách trắng: claim không có ở
        // đây thì không có đường nào rời khỏi hệ thống.
        claims: {
            profile: ['name', 'preferred_username', 'updated_at'],
            email: ['email', 'email_verified'],
            lilog: ['account_type', 'is_external', 'roles'],
        },

        // Thuộc tính riêng của lilog trên client. Không khai ở đây thì oidc-provider LOẠI BỎ
        // chúng và mọi kiểm soát truy cập ở checkClientAccess() im lặng biến mất.
        extraClientMetadata: {
            properties: clients.EXTRA_PROPERTIES,
            validator(ctx, key, value, metadata) {
                if (key === 'first_party' && value === undefined) {
                    metadata.first_party = true;
                }
            },
        },

        responseTypes: ['code'],
        // PKCE cho MỌI client, kể cả confidential: nó chặn được cả trường hợp authorization
        // code bị lộ qua log/referrer/redirect chain chứ không riêng app public.
        pkce: { required: () => true, methods: ['S256'] },
        clientAuthMethods: ['client_secret_basic', 'none'],
        enabledJWA: {
            idTokenSigningAlgValues: SIGNING_ALGS,
            userinfoSigningAlgValues: SIGNING_ALGS,
            introspectionSigningAlgValues: SIGNING_ALGS,
        },
        clientDefaults: {
            id_token_signed_response_alg: DEFAULT_ID_TOKEN_ALG,
            grant_types: clients.GRANT_TYPES,
            response_types: clients.RESPONSE_TYPES,
        },

        ttl: TTL,
        // Refresh token dùng một lần: mỗi lần refresh cấp token mới và huỷ token cũ. Nếu
        // token cũ bị dùng lại (token đã bị đánh cắp) oidc-provider thu hồi cả cây grant.
        rotateRefreshToken: true,

        interactions: {
            url(ctx, interaction) {
                return `/sso/interaction/${interaction.uid}`;
            },
        },

        features: {
            // BẮT BUỘC tắt. Khi bật, oidc-provider dựng màn login riêng cho phép đăng nhập
            // bằng username BẤT KỲ không cần mật khẩu — tiện cho demo, thảm hoạ cho production.
            devInteractions: { enabled: false },
            revocation: { enabled: true },
            introspection: { enabled: true },
            backchannelLogout: { enabled: true },
            rpInitiatedLogout: {
                enabled: true,
                /**
                 * Trang xác nhận đăng xuất. Bản mặc định của thư viện là HTML trần với font
                 * Google — lạc hẳn khỏi giao diện hệ thống, và chính thư viện cũng cảnh báo
                 * (shouldChange) rằng phải thay.
                 *
                 * LƯU Ý: hook này chỉ chạy khi CÒN phiên OIDC. Không có phiên thì
                 * lib/actions/end_session.js tự submit form và bỏ qua trang này — đó là hành
                 * vi đúng (không có gì để hỏi), không phải lỗi cấu hình.
                 */
                async logoutSource(ctx, form) {
                    ctx.type = 'html';
                    ctx.body = pages.render('logout', Object.assign(pages.baseLocals(app.config), {
                        client_name: clientLabel(ctx),
                        // Nhúng nguyên văn: form này mang token xsrf do provider sinh.
                        form_html: form,
                    }));
                },
                /** Chỉ chạy khi RP không khai post_logout_redirect_uri. */
                async postLogoutSuccessSource(ctx) {
                    ctx.type = 'html';
                    ctx.body = pages.render('logout-done', Object.assign(pages.baseLocals(app.config), {
                        client_name: clientLabel(ctx),
                    }));
                },
            },
            // Tắt hẳn các luồng không dùng để không phải bảo trì bề mặt tấn công thừa.
            deviceFlow: { enabled: false },
            clientCredentials: { enabled: false },
            registration: { enabled: false },
        },

        // Không để stack trace hay chi tiết nội bộ ra trình duyệt người dùng cuối.
        async renderError(ctx, out, err) {
            app.logger.error({ err: err && err.message, error: out.error, description: out.error_description },
                'SSO: lỗi trả về cho RP');
            ctx.type = 'html';
            ctx.body = pages.render('oidc-error', Object.assign(pages.baseLocals(app.config), {
                code: out.error,
                // Mô tả lỗi hay lộ chi tiết cấu hình (redirect_uri nào không khớp, client nào
                // không tồn tại). Người dùng cuối không cần, kẻ dò thì cần. Chỉ hiện ngoài production.
                detail: app.config.env === 'production' ? null : (out.error_description || null),
            }));
        },
    };
}

module.exports = { build, TTL, SIGNING_ALGS, DEFAULT_ID_TOKEN_ALG, SCOPES };

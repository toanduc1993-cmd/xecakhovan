/**
 * Cấu hình oidc-provider. Mọi lựa chọn ở đây đều là quyết định bảo mật — đọc kèm ADR-0005.
 */
const { RedisAdapter } = require('./adapter');
const keys = require('./keys');
const clients = require('./clients');
const { createAccountService, SCOPES } = require('./account');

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
            rpInitiatedLogout: { enabled: true },
            backchannelLogout: { enabled: true },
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
            ctx.body = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Lỗi đăng nhập</title></head>`
                + `<body style="font-family:sans-serif;max-width:40rem;margin:4rem auto">`
                + `<h1>Không hoàn tất được đăng nhập</h1>`
                + `<p>Mã lỗi: <code>${ctx.app.env === 'production' ? out.error : `${out.error} — ${out.error_description || ''}`}</code></p>`
                + `<p>Vui lòng liên hệ quản trị hệ thống kèm mã lỗi trên.</p></body></html>`;
        },
    };
}

module.exports = { build, TTL, SIGNING_ALGS, DEFAULT_ID_TOKEN_ALG, SCOPES };

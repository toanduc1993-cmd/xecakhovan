/**
 * Luồng OIDC đầu-cuối chạy trên provider THẬT (oidc-provider) + Express + Redis giả.
 *
 * Test này tồn tại vì phần lớn lỗi bảo mật của một OP không nằm ở đơn vị nào cả — chúng nằm
 * ở chỗ ghép: PKCE có thật sự bắt buộc không, code có dùng lại được không, discovery có
 * quảng cáo đúng issuer không, devInteractions đã tắt chưa.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');

const providerLib = require('../lib/provider');
const interaction = require('../interaction');
const secretbox = require('../lib/secretbox');
const { fakeApp, TEST_SECRET } = require('./helpers');

const PORT = 34099;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ISSUER = `${ORIGIN}/sso/oidc`;
const REDIRECT_URI = 'https://rp.example.test/callback';
const CLIENT_ID = 'rp-test';
const CLIENT_SECRET = 'rp-test-secret-value';
const CORRECT_PASSWORD = 'dung-mat-khau';

const USER = {
    id: 7,
    sso_sub: '11111111-2222-3333-4444-555555555555',
    username: 'nvkd01',
    name: 'Nguyễn Văn A',
    email: 'a@lilog.vn',
    password: '$argon2id$hash',
    active: true,
    admin: false,
    is_external: false,
    account_type: 'system',
    party_id: 42,
    updated_at: '2026-08-01T10:00:00.000Z',
};

let server;
let app;
let currentUser = USER;   // đổi được giữa các test để mô phỏng người đăng nhập khác

// ── tiện ích ─────────────────────────────────────────────────────────────────────────────
function pkce() {
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    return { verifier, challenge };
}

/** Cookie jar tối thiểu — provider dùng cookie để nối authorize ↔ interaction. */
function jar() {
    const store = new Map();
    return {
        header() { return [...store.entries()].map(([k, v]) => `${k}=${v}`).join('; ') },
        absorb(res) {
            for (const line of res.headers.getSetCookie()) {
                const [pair] = line.split(';');
                const idx = pair.indexOf('=');
                const name = pair.slice(0, idx);
                const value = pair.slice(idx + 1);
                if (value === '' ) { store.delete(name) } else { store.set(name, value) }
            }
        },
    };
}

/** Đi theo chuỗi redirect nội bộ cho tới khi ra khỏi ORIGIN (tức là về redirect_uri của RP). */
async function follow(url, cookies, maxHops = 10) {
    let current = url;
    for (let i = 0; i < maxHops; i += 1) {
        const res = await fetch(current, { redirect: 'manual', headers: { cookie: cookies.header() } });
        cookies.absorb(res);
        if (res.status < 300 || res.status >= 400) { return { res, url: current } }
        const location = new URL(res.headers.get('location'), ORIGIN).href;
        if (!location.startsWith(ORIGIN)) { return { res, url: location, external: true } }
        current = location;
    }
    throw new Error('quá nhiều redirect');
}

function authUrl({ challenge, scope = 'openid profile email lilog', extra = {} }) {
    const params = new URLSearchParams(Object.assign({
        client_id: CLIENT_ID,
        response_type: 'code',
        redirect_uri: REDIRECT_URI,
        scope,
        state: 'state-123',
        nonce: 'nonce-123',
    }, extra));
    if (challenge) {
        params.set('code_challenge', challenge);
        params.set('code_challenge_method', 'S256');
    }
    return `${ISSUER}/auth?${params.toString()}`;
}

async function exchangeCode(code, verifier) {
    const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: verifier,
    });
    const basic = Buffer.from(`${encodeURIComponent(CLIENT_ID)}:${encodeURIComponent(CLIENT_SECRET)}`).toString('base64');
    const res = await fetch(`${ISSUER}/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${basic}` },
        body,
    });
    return { status: res.status, body: await res.json() };
}

/** Chạy trọn một lần đăng nhập, trả về authorization code KÈM cookie jar (có phiên OIDC). */
async function loginWithJar(challenge) {
    const cookies = jar();
    const out = await follow(authUrl({ challenge }), cookies);
    assert.ok(out.external, 'phải kết thúc bằng redirect về RP');
    return { params: new URL(out.url).searchParams, cookies };
}

/** Chạy trọn một lần đăng nhập, trả về authorization code. */
async function getCode(challenge) {
    return (await loginWithJar(challenge)).params;
}

// Danh sách client mà provider nạp vào lúc dựng. Để ở module scope vì có test cần bỏ client
// ra rồi dựng lại provider — mô phỏng tiến trình chưa nạp client (sự cố live).
const CLIENT_ROW = {
    id: 1,
    client_id: CLIENT_ID,
    client_name: 'RP thử nghiệm',
    client_secret_enc: secretbox.seal(TEST_SECRET, 1, CLIENT_SECRET),
    application_type: 'web',
    token_endpoint_auth_method: 'client_secret_basic',
    allowed_account_types: ['system'],
    required_permission: null,
    first_party: true,
    post_logout_redirect_uris: [],
    backchannel_logout_uri: null,
    active: true,
    _redirect_uris: [REDIRECT_URI],
};
const clients = [CLIENT_ROW];

// ── dựng server ──────────────────────────────────────────────────────────────────────────
before(async () => {
    app = fakeApp({
        secret: TEST_SECRET,
        users: [USER],
        roles: { 7: [{ role_id_name: 'NVKD' }] },
        clients,
    });
    app.config.sso.issuer = ISSUER;

    interaction.init(app);

    // Passport + session THẬT: luồng POST đăng nhập đi qua passport.authenticate('local')
    // và req.logIn, không thể giả bằng cách gắn req.user.
    const session = require('express-session');
    const passport = require('passport');
    const LocalStrategy = require('passport-local').Strategy;
    passport.use(new LocalStrategy((username, password, done) => {
        if (username === USER.username && password === CORRECT_PASSWORD) { return done(null, USER) }
        return done(null, false);
    }));
    passport.serializeUser((u, done) => done(null, u.id));
    passport.deserializeUser((id, done) => done(null, id === USER.id ? USER : null));

    const server_app = express();
    // Dùng đúng View của core: nó là thứ phân giải tên dạng 'module:view' (sso:denied).
    // Express gốc không hiểu cú pháp đó nên nếu test tự cấu hình sẽ bỏ lọt lỗi view.
    const path = require('node:path');
    const CoreView = require('../../../core/lib/view');
    server_app.set('view', CoreView);
    server_app.set('views', [
        path.join(process.cwd(), 'views', 'metronic'),
        path.join(process.cwd(), 'modules', ':module', 'views'),
    ]);
    server_app.set('view engine', 'pug');
    server_app.use(express.urlencoded({ extended: true }));

    server_app.use(session({ secret: 'test-session-secret', resave: false, saveUninitialized: false }));
    server_app.use(passport.initialize());
    server_app.use(passport.session());

    const router = express.Router();
    router.use('/oidc', providerLib.middleware());
    router.use((req, res, next) => {
        // currentUser mô phỏng "đã có phiên web lilog". Đặt null để buộc hiện màn đăng nhập.
        if (!req.user && currentUser) { req.user = currentUser }
        req.core = app;
        res.locals.app = { theme: 'metronic', name: 'test' };
        next();
    });
    router.get('/interaction/:uid', interaction.show);
    router.post('/interaction/:uid/login', interaction.login);
    server_app.use('/sso', router);

    server = server_app.listen(PORT);
    await new Promise((r) => server.once('listening', r));
    await providerLib.start(app);
});

after(() => { if (server) server.close(); });

// ── test ─────────────────────────────────────────────────────────────────────────────────
describe('SSO discovery', () => {
    it('should quảng cáo đúng issuer kèm path của mount point', async () => {
        const disc = await (await fetch(`${ISSUER}/.well-known/openid-configuration`)).json();
        assert.equal(disc.issuer, ISSUER,
            'issuer lệch là RP validate claim `iss` thất bại — lỗi im lặng khó truy nhất của setup này');
    });

    it('should chỉ hỗ trợ response_type=code', async () => {
        const disc = await (await fetch(`${ISSUER}/.well-known/openid-configuration`)).json();
        assert.deepEqual(disc.response_types_supported, ['code']);
    });

    it('should chỉ chấp nhận PKCE S256', async () => {
        const disc = await (await fetch(`${ISSUER}/.well-known/openid-configuration`)).json();
        assert.deepEqual(disc.code_challenge_methods_supported, ['S256']);
    });

    it('should KHÔNG lộ khoá riêng trong JWKS', async () => {
        const jwks = await (await fetch(`${ISSUER}/jwks`)).json();
        assert.ok(jwks.keys.length > 0);
        for (const k of jwks.keys) {
            assert.equal(k.d, undefined, 'trường "d" là khoá riêng — lộ ra là ai cũng ký được IdToken');
        }
    });
});

describe('SSO devInteractions', () => {
    it('should tắt — bật là ai cũng đăng nhập được bằng username bất kỳ, không cần mật khẩu', async () => {
        const res = await fetch(`${ISSUER}/interaction/bat-ky`, { redirect: 'manual' });
        assert.equal(res.status, 404);
    });
});

describe('SSO authorization_code + PKCE', () => {
    it('should cấp code rồi đổi được thành token', async () => {
        const { verifier, challenge } = pkce();
        const params = await getCode(challenge);
        const code = params.get('code');
        assert.ok(code, 'phải có authorization code');
        assert.equal(params.get('state'), 'state-123');

        const { status, body } = await exchangeCode(code, verifier);
        assert.equal(status, 200, JSON.stringify(body));
        assert.ok(body.access_token);
        assert.ok(body.id_token);
        assert.equal(body.token_type, 'Bearer');
    });

    it('should reject khi thiếu code_challenge — PKCE là bắt buộc với MỌI client', async () => {
        const cookies = jar();
        const out = await follow(authUrl({ challenge: null }), cookies);
        const target = new URL(out.url);
        const err = target.searchParams.get('error') || '';
        assert.match(err, /invalid_request/,
            'không bắt buộc PKCE thì code bị lộ qua log/referrer là đủ để chiếm phiên');
    });

    it('should reject khi code_verifier sai', async () => {
        const { challenge } = pkce();
        const params = await getCode(challenge);
        const { status, body } = await exchangeCode(params.get('code'), crypto.randomBytes(32).toString('base64url'));
        assert.notEqual(status, 200);
        assert.equal(body.error, 'invalid_grant');
    });

    it('should reject khi dùng lại authorization code lần thứ hai', async () => {
        const { verifier, challenge } = pkce();
        const params = await getCode(challenge);
        const code = params.get('code');

        const first = await exchangeCode(code, verifier);
        assert.equal(first.status, 200);

        const second = await exchangeCode(code, verifier);
        assert.notEqual(second.status, 200, 'code dùng lại được là replay attack');
        assert.equal(second.body.error, 'invalid_grant');
    });

    it('should reject redirect_uri không khớp tuyệt đối', async () => {
        const { challenge } = pkce();
        const cookies = jar();
        const url = authUrl({ challenge, extra: { redirect_uri: `${REDIRECT_URI}/them` } });
        const res = await fetch(url, { redirect: 'manual', headers: { cookie: cookies.header() } });
        // Sai redirect_uri thì KHÔNG được redirect về đó — phải báo lỗi tại chỗ.
        assert.ok(res.status !== 302 || !String(res.headers.get('location')).startsWith(REDIRECT_URI));
    });
});

describe('SSO IdToken', () => {
    it('should ký bằng Ed25519 và verify được bằng khoá công khai ở JWKS', async () => {
        const { verifier, challenge } = pkce();
        const params = await getCode(challenge);
        const { body } = await exchangeCode(params.get('code'), verifier);

        const [h, pl, sig] = body.id_token.split('.');
        const header = JSON.parse(Buffer.from(h, 'base64url'));
        assert.match(header.alg, /^(EdDSA|Ed25519)$/);

        const jwks = await (await fetch(`${ISSUER}/jwks`)).json();
        const jwk = jwks.keys.find((k) => k.kid === header.kid);
        assert.ok(jwk, 'kid trong IdToken phải có mặt ở JWKS');

        const pub = crypto.createPublicKey({ key: jwk, format: 'jwk' });
        const ok = crypto.verify(null, Buffer.from(`${h}.${pl}`), pub, Buffer.from(sig, 'base64url'));
        assert.equal(ok, true, 'chữ ký IdToken không verify được');
    });

    it('should đặt sub = account.sso_sub chứ KHÔNG phải account.id', async () => {
        const { verifier, challenge } = pkce();
        const params = await getCode(challenge);
        const { body } = await exchangeCode(params.get('code'), verifier);
        const payload = JSON.parse(Buffer.from(body.id_token.split('.')[1], 'base64url'));

        assert.equal(payload.sub, USER.sso_sub);
        assert.notEqual(String(payload.sub), String(USER.id),
            'dùng serial id làm sub là để lộ quy mô hệ thống và cho phép dò tài khoản');
        assert.equal(payload.iss, ISSUER);
        assert.equal(payload.aud, CLIENT_ID);
        assert.equal(payload.nonce, 'nonce-123');
    });
});

describe('SSO userinfo', () => {
    it('should trả claim theo scope và KHÔNG rò mật khẩu', async () => {
        const { verifier, challenge } = pkce();
        const params = await getCode(challenge);
        const { body } = await exchangeCode(params.get('code'), verifier);

        const res = await fetch(`${ISSUER}/me`, { headers: { authorization: `Bearer ${body.access_token}` } });
        assert.equal(res.status, 200);
        const info = await res.json();

        assert.equal(info.sub, USER.sso_sub);
        assert.equal(info.preferred_username, 'nvkd01');
        assert.equal(info.email_verified, false);
        assert.deepEqual(info.roles, ['NVKD']);
        for (const leak of ['password', 'party_id', 'admin', 'id']) {
            assert.equal(info[leak], undefined, `userinfo rò "${leak}"`);
        }
    });
});

describe('SSO kiểm soát truy cập theo client', () => {
    it('should từ chối tài khoản member vào client chỉ cho phép system', async () => {
        const member = Object.assign({}, USER, { id: 8, account_type: 'member', sso_sub: 'sub-member', username: 'member01' });
        currentUser = member;
        try {
            const { challenge } = pkce();
            const cookies = jar();
            const out = await follow(authUrl({ challenge }), cookies);
            assert.equal(out.res.status, 403, 'phải chặn tại màn interaction, không cấp code');
            assert.ok(!out.external, 'không được redirect kèm code về RP');
            const html = await out.res.text();
            assert.match(html, /Không có quyền truy cập/, 'trang từ chối phải render được, không phải 500');
            assert.ok(!/account_type|allowed_account_types|sys_manage/.test(html),
                'lý do từ chối chỉ được ghi log, không hiện ra trình duyệt');
        } finally {
            currentUser = USER;
        }
    });
});


describe('SSO màn đăng nhập trả JSON cho login-general.js (regression)', () => {
    /**
     * views/metronic/login.pug nạp public/themes/metronic/app/custom/login/login-general.js.
     * Script đó chặn nút submit, ajaxSubmit, rồi:
     *     if (response.ok) location.href = response.url;
     *     else showErrorMsg(form, 'danger', response.message);
     * Nghĩa là endpoint PHẢI trả JSON. Trả 3xx thì jQuery đi theo redirect, nhận HTML,
     * response.ok là undefined và người dùng thấy một thanh đỏ RỖNG — cả khi sai mật khẩu
     * lẫn khi đăng nhập đúng.
     */
    async function startLogin() {
        const { verifier, challenge } = pkce();
        const cookies = jar();
        const out = await follow(authUrl({ challenge }), cookies);
        assert.equal(out.res.status, 200, 'phải dừng ở màn đăng nhập');
        const uid = new URL(out.url).pathname.split('/').filter(Boolean).pop();
        return { uid, cookies, verifier };
    }

    function postLogin(uid, cookies, username, password) {
        return fetch(`${ORIGIN}/sso/interaction/${uid}/login`, {
            method: 'POST',
            redirect: 'manual',
            headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookies.header() },
            body: new URLSearchParams({ username, password }),
        });
    }

    it('should trả JSON {ok:false, message} khi sai mật khẩu — KHÔNG phải redirect', async () => {
        currentUser = null;
        try {
            const { uid, cookies } = await startLogin();
            const res = await postLogin(uid, cookies, USER.username, 'sai-mat-khau');

            assert.ok(res.status < 300, `trả ${res.status} (redirect) là hỏng: ajaxSubmit sẽ nhận HTML`);
            assert.match(res.headers.get('content-type') || '', /application\/json/);

            const body = await res.json();
            assert.equal(body.ok, false);
            assert.ok(body.message && body.message.length > 0,
                'message rỗng chính là thanh đỏ rỗng người dùng nhìn thấy');
        } finally { currentUser = USER; }
    });

    it('should KHÔNG phân biệt sai mật khẩu với không có tài khoản', async () => {
        currentUser = null;
        try {
            const a = await startLogin();
            const wrongPass = await (await postLogin(a.uid, a.cookies, USER.username, 'sai')).json();
            const b = await startLogin();
            const noUser = await (await postLogin(b.uid, b.cookies, 'khong-ton-tai', 'sai')).json();
            assert.equal(wrongPass.message, noUser.message,
                'thông báo khác nhau là cho phép dò username nào có thật');
        } finally { currentUser = USER; }
    });

    it('should trả JSON {ok:true, url} khi đăng nhập đúng, url dẫn tiếp vào luồng OIDC', async () => {
        currentUser = null;
        try {
            const { uid, cookies } = await startLogin();
            const res = await postLogin(uid, cookies, USER.username, CORRECT_PASSWORD);

            assert.ok(res.status < 300, `trả ${res.status} (redirect) là hỏng`);
            const body = await res.json();
            assert.equal(body.ok, true, JSON.stringify(body));
            assert.ok(body.url, 'thiếu url thì trình duyệt không biết đi tiếp đâu');
            assert.ok(body.url.includes(`/sso/oidc/auth/${uid}`),
                `url phải quay lại authorization endpoint, nhận được: ${body.url}`);
        } finally { currentUser = USER; }
    });

    it('should trả JSON dễ hiểu khi tài khoản thiếu sso_sub, không đẩy server_error sang RP', async () => {
        // Reproduce bug: User.findForAuth() không select sso_sub → object passport trả về
        // thiếu cột đó → accountId = undefined → oidc-provider ném "accountId must be a
        // non-empty string" và RP chỉ nhận được {"error":"server_error"}.
        const original = USER.sso_sub;
        currentUser = null;
        delete USER.sso_sub;
        try {
            const { uid, cookies } = await startLogin();
            const res = await postLogin(uid, cookies, USER.username, CORRECT_PASSWORD);

            assert.ok(res.status < 500, `trả ${res.status} là để lỗi cấu hình rơi thành 500`);
            assert.match(res.headers.get('content-type') || '', /application\/json/);
            const body = await res.json();
            assert.equal(body.ok, false);
            assert.match(body.message, /định danh SSO/);
        } finally {
            USER.sso_sub = original;
            currentUser = USER;
        }
    });

    it('should trả JSON khi tài khoản không được phép vào client, không rò lý do', async () => {
        const member = Object.assign({}, USER, { account_type: 'member' });
        currentUser = null;
        const original = USER.account_type;
        USER.account_type = 'member';   // strategy trả về chính object USER
        try {
            const { uid, cookies } = await startLogin();
            const res = await postLogin(uid, cookies, USER.username, CORRECT_PASSWORD);
            const body = await res.json();
            assert.equal(body.ok, false);
            assert.ok(!/account_type|allowed_account_types|permission/.test(body.message),
                'lý do từ chối chỉ được ghi log, không trả ra trình duyệt');
        } finally {
            USER.account_type = original;
            currentUser = USER;
            void member;
        }
    });
});


describe('SSO client không có trong provider đang phục vụ (regression sự cố live)', () => {
    /**
     * Ngày 2026-08 trên live: client `btcom2026-lab` có đủ trong bảng sso_client, đang bật,
     * đủ redirect_uri — nhưng người dùng đăng nhập lại nhận trang "Không có quyền truy cập",
     * log ghi `client_id "btcom2026-lab" không tồn tại`. Tiến trình phục vụ request đó chưa
     * nạp client (nạp tĩnh lúc boot, reload chỉ chạy trong tiến trình quản trị).
     *
     * Cách chữa gốc nằm ở lib/provider (pub/sub, xem test_client_reload.js). Test này khoá
     * phần còn lại: khi chuyện đó vẫn xảy ra — client bị bỏ qua lúc nạp vì cấu hình sai,
     * Redis chết, quản trị vừa xoá client giữa chừng — thì màn hình phải chỉ ĐÚNG hướng.
     */
    async function interactionUrl() {
        const { challenge } = pkce();
        const cookies = jar();
        const out = await follow(authUrl({ challenge }), cookies);
        assert.equal(out.res.status, 200, 'phải dừng ở màn đăng nhập');
        return { url: out.url, uid: new URL(out.url).pathname.split('/').filter(Boolean).pop(), cookies };
    }

    /** Bỏ client khỏi provider (giữ nguyên DB) rồi trả lại như cũ. */
    async function withoutClient(fn) {
        clients.length = 0;
        await providerLib.reload(app);
        try {
            return await fn();
        } finally {
            clients.push(CLIENT_ROW);
            await providerLib.reload(app);
        }
    }

    it('should nói là lỗi cấu hình, KHÔNG đổ cho quyền của tài khoản', async () => {
        currentUser = null;
        try {
            const { url, cookies } = await interactionUrl();
            const html = await withoutClient(async () => {
                const res = await fetch(url, { redirect: 'manual', headers: { cookie: cookies.header() } });
                assert.equal(res.status, 400, 'lỗi cấu hình client là 400, không phải 403');
                return res.text();
            });
            assert.match(html, /chưa được nạp vào dịch vụ SSO/);
            assert.match(html, new RegExp(CLIENT_ID), 'phải nêu client_id để quản trị lần ra ngay');
            assert.ok(!/Không có quyền truy cập/.test(html),
                'chính câu này đã đẩy quản trị đi soi phân quyền suốt buổi trong khi DB có đủ client');
        } finally {
            currentUser = USER;
        }
    });

    it('should trả JSON đúng hướng ở POST đăng nhập, không phải "không được phép đăng nhập"', async () => {
        currentUser = null;
        try {
            const { uid, cookies } = await interactionUrl();
            const body = await withoutClient(async () => {
                const res = await fetch(`${ORIGIN}/sso/interaction/${uid}/login`, {
                    method: 'POST',
                    redirect: 'manual',
                    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookies.header() },
                    body: new URLSearchParams({ username: USER.username, password: CORRECT_PASSWORD }),
                });
                return res.json();
            });
            assert.equal(body.ok, false);
            assert.match(body.message, /chưa được nạp vào dịch vụ SSO/);
            assert.ok(!/không được phép đăng nhập/.test(body.message),
                'mật khẩu đúng, tài khoản đủ quyền — nói "không được phép" là chỉ sai hướng');
        } finally {
            currentUser = USER;
        }
    });
});


describe('SSO trang đăng xuất dùng giao diện hệ thống', () => {
    /**
     * logoutSource CHỈ chạy khi còn phiên OIDC — lib/actions/end_session.js kiểm
     * ctx.oidc.session.accountId, không có thì tự submit form và bỏ qua trang xác nhận.
     * Nên test phải đăng nhập xong rồi mới gọi /session/end với đúng cookie đó.
     */
    it('should hiện trang xác nhận theo giao diện hệ thống khi còn phiên OIDC', async () => {
        const { challenge } = pkce();
        const { cookies } = await loginWithJar(challenge);

        const res = await fetch(`${ISSUER}/session/end`, {
            redirect: 'manual',
            headers: { cookie: cookies.header() },
        });
        assert.equal(res.status, 200);
        const html = await res.text();

        assert.match(html, /Đăng xuất khỏi/, 'phải là trang của lilog');
        assert.ok(!html.includes('Do you want to sign-out from'),
            'vẫn đang dùng trang mặc định của thư viện');
        assert.match(html, /style\.bundle\.css/, 'phải nạp theme của hệ thống');
        assert.ok(html.includes('op.logoutForm'),
            'thiếu form của provider thì hai nút không submit được');
        assert.match(html, /name="xsrf"/, 'token xsrf phải được nhúng nguyên văn');
    });

    it('should tự submit (bỏ qua trang xác nhận) khi KHÔNG còn phiên OIDC', async () => {
        // Không gửi cookie -> không có phiên. Đây là hành vi đúng của thư viện, ghi lại để
        // lần sau không ai tưởng logoutSource hỏng.
        const res = await fetch(`${ISSUER}/session/end`, { redirect: 'manual' });
        assert.equal(res.status, 200);
        const html = await res.text();
        assert.ok(!/Đăng xuất khỏi/.test(html), 'không có gì để hỏi thì không hiện trang xác nhận');
        assert.match(html, /name="logout" value="yes"/, 'phải là form tự submit');
    });

    it('should hiện trang "đã đăng xuất" theo giao diện hệ thống sau khi xác nhận', async () => {
        const { challenge } = pkce();
        const { cookies } = await loginWithJar(challenge);

        const confirmPage = await fetch(`${ISSUER}/session/end`, { headers: { cookie: cookies.header() } });
        cookies.absorb(confirmPage);
        const html = await confirmPage.text();
        const xsrf = /name="xsrf" value="([^"]+)"/.exec(html)[1];

        const res = await fetch(`${ISSUER}/session/end/confirm`, {
            method: 'POST',
            redirect: 'manual',
            headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookies.header() },
            body: new URLSearchParams({ xsrf, logout: 'yes' }),
        });
        // confirm LUÔN trả 303: hoặc về post_logout_redirect_uri của RP, hoặc về route
        // end_session_success — nơi postLogoutSuccessSource mới thật sự render.
        assert.equal(res.status, 303);
        cookies.absorb(res);
        const successUrl = new URL(res.headers.get('location'), ORIGIN).href;
        const doneRes = await fetch(successUrl, { headers: { cookie: cookies.header() } });
        assert.equal(doneRes.status, 200);
        const done = await doneRes.text();
        assert.match(done, /Đã đăng xuất/);
        assert.ok(!done.includes('Sign-out Success'), 'vẫn đang dùng trang mặc định của thư viện');
    });

    it('should không lộ chi tiết cấu hình ở trang lỗi của provider', async () => {
        // client_id không tồn tại -> renderError. Trang phải là của lilog, không phải bản
        // mặc định in nguyên object lỗi ra màn hình.
        const res = await fetch(`${ISSUER}/auth?client_id=khong-ton-tai&response_type=code&scope=openid`, {
            redirect: 'manual',
        });
        const html = await res.text();
        assert.match(html, /Không hoàn tất được đăng nhập/, 'phải là trang lỗi của lilog');
        assert.ok(!/oops! something went wrong/.test(html), 'vẫn đang dùng trang mặc định của thư viện');
    });
});


describe('SSO issuer https bắt buộc đi kèm proxy_mode (regression)', () => {
    /**
     * `issuer` lấy nguyên văn từ config nên luôn đúng, nhưng MỌI endpoint khác được dựng từ
     * request (helpers/oidc_context.js: new URL(path, ctx.href)). ctx.protocol của Koa chỉ trả
     * 'https' khi app.proxy bật VÀ có X-Forwarded-Proto. Thiếu proxy_mode thì discovery quảng
     * cáo token_endpoint http:// — RP sẽ gửi client_secret qua kết nối không mã hoá.
     */
    const { assertProxyConsistency } = providerLib;

    it('should ném khi issuer https mà proxy tắt', () => {
        assert.throws(
            () => assertProxyConsistency({}, 'https://lilog.example.com/sso/oidc', false),
            /proxy_mode/);
    });

    it('should cho qua khi issuer https và proxy bật', () => {
        assert.doesNotThrow(() => assertProxyConsistency({}, 'https://lilog.example.com/sso/oidc', true));
    });

    it('should không đụng tới môi trường dev chạy http', () => {
        assert.doesNotThrow(() => assertProxyConsistency({}, 'http://localhost:3407/sso/oidc', false));
    });

    it('should quảng cáo endpoint cùng scheme với issuer', async () => {
        const disc = await (await fetch(`${ISSUER}/.well-known/openid-configuration`)).json();
        const scheme = new URL(disc.issuer).protocol;
        for (const key of ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'end_session_endpoint']) {
            assert.equal(new URL(disc[key]).protocol, scheme,
                `${key} lệch scheme với issuer — RP sẽ gửi bí mật qua kết nối không mã hoá`);
        }
    });
});

# SPEC — Module SSO (lilog làm OpenID Provider)

> Kèm **ADR-0005** (`docs/adr/0005-sso-oidc-provider.md`). Spec này chưa được duyệt
> → **chưa code, chưa cài dependency.**

## 1. Mục tiêu

App khác đăng nhập bằng tài khoản lilog (`account`), qua OpenID Connect
`authorization_code` + PKCE. lilog = OP. App = RP.

**Ngoài phạm vi giai đoạn này:** lilog làm RP (login bằng Google/Azure), SAML,
federation với AD khách hàng, dynamic client registration.

## 2. Thư viện

| Gói | Bản | Ghi chú |
|---|---|---|
| `oidc-provider` | `9.11.3` | ESM-only. Tên npm là `oidc-provider`, **không phải** `node-oidc-provider` (đó là tên repo GitHub). |

Kéo theo: `koa@^3.2.1`, `jose@^6.2.8`, `debug@^4.4.3`.
Yêu cầu Node ≥ 22 LTS — hiện `v22.16.0`, đạt.

**Chờ Arch Lead duyệt trước khi `npm install`.**

## 3. Cấu trúc thư mục

```
modules/sso/
├── index.js              ← root module: prefix /sso, models, permissions, router
├── auth.js               ← permission definitions
├── admin.js              ← route quản trị client (CRUD)
├── interaction.js        ← route login/consent cho oidc-provider
├── lib/
│   ├── provider.js       ← bootstrap Provider (dynamic import)
│   ├── configuration.js  ← config object của oidc-provider
│   ├── adapter.js        ← storage adapter (Redis)
│   ├── account.js        ← findAccount + claims mapping
│   ├── clients.js        ← load client từ DB, mã hoá/giải mã secret
│   └── keys.js           ← nạp JWKS từ env
├── models/
│   └── sso.client.js
├── views/
│   ├── consent.ejs
│   └── login.ejs         ← reuse layout của /system/login
└── test/
    ├── test_adapter.js
    ├── test_account.js
    ├── test_client_access.js
    └── test_flow.js
```

## 4. Thiết kế

### 4.1 Bootstrap & mount

`modules/sso/index.js` không thể `require('oidc-provider')` (ESM). Bootstrap trong
hook `init(app)` — bất đồng bộ, router gắn sau khi provider sẵn sàng:

```js
// lib/provider.js
let provider = null;

async function build(app) {
    const { default: Provider } = await import('oidc-provider');
    const configuration = await require('./configuration')(app);
    provider = new Provider(app.config.sso.issuer, configuration);
    provider.proxy = true;              // đứng sau reverse proxy
    return provider;
}
```

- `issuer` = `https://<host>/sso/oidc` — **phải kèm path**, vì router module được
  mount tại prefix (`core/module.js:75`) nên Koa chỉ thấy phần path đã bị Express cắt.
- Trong lúc provider chưa build xong, `/sso/oidc/*` trả `503`. Không để request
  lọt vào `undefined`.
- `app.set('trust proxy', ...)` phải bật ở `core/index.js` nếu chưa có.

### 4.2 Storage adapter

Dùng **Redis** (`ioredis` đã có sẵn trong stack, TTL native khớp với vòng đời
artifact của OIDC). Không dùng adapter in-memory mặc định — mất hết khi restart
và không chạy được nhiều instance.

Key namespace: `sso:<ModelName>:<id>`. Các model cần lưu: `Session`,
`AccessToken`, `AuthorizationCode`, `RefreshToken`, `Interaction`, `Grant`,
`ClientCredentials`, `ReplayDetection`, `PushedAuthorizationRequest`.

`Client` **không** qua adapter — nạp tĩnh từ bảng `sso_client` lúc boot
(`clients` trong configuration), reload qua route admin khi CRUD.

Adapter phải implement đủ: `upsert`, `find`, `findByUserCode`, `findByUid`,
`consume`, `destroy`, `revokeByGrantId`. Thiếu `revokeByGrantId` là không revoke
được token khi thu hồi quyền.

### 4.3 `findAccount` & claims

```js
// lib/account.js
async function findAccount(ctx, sub) {
    const User = app.db.getModel('user');
    const user = await User.first([['sso_sub', '=', sub], ['active', '=', true]]);
    if (!user) return undefined;
    return {
        accountId: sub,
        async claims(use, scope) { /* xem bảng dưới */ }
    };
}
```

| scope | claims trả về |
|---|---|
| `openid` | `sub` (= `account.sso_sub`) |
| `profile` | `name`, `preferred_username` (= `username`), `updated_at` |
| `email` | `email`, `email_verified` (luôn `false` — lilog chưa verify email) |
| `lilog` (custom) | `account_type`, `is_external`, `roles[]` |

**Không** đưa `password`, `login_failure_count`, `party_id` vào claims.
`email_verified: true` chỉ được set khi lilog thực sự có luồng verify email —
hiện chưa có, khai `false` để RP không tin nhầm.

### 4.4 Interaction (login/consent)

`oidc-provider` redirect tới `/sso/interaction/:uid`. Handler:

```
GET /sso/interaction/:uid
  → provider.interactionDetails(req, res)
  → prompt.name === 'login':
        req.user tồn tại?  → interactionFinished({login: {accountId: req.user.sso_sub}})
        chưa               → render login.ejs (POST về /sso/interaction/:uid/login)
  → prompt.name === 'consent':
        client là first-party? → auto-grant, interactionFinished
        không                  → render consent.ejs
```

- Form login POST đi qua **đúng `passport.authenticate('local')` hiện có** —
  không viết lại logic verify mật khẩu, không bỏ qua
  `User.login_failed` / `login_failure_count`.
- Áp `loginRateLimit` giống `modules/system/index.js:7-13`.
- Sau khi login thành công phải kiểm tra quyền truy cập client (§4.5) **trước khi**
  `interactionFinished`. Sai thứ tự → user login xong mới báo cấm, lộ thông tin
  "tài khoản này có tồn tại".

### 4.5 Kiểm soát truy cập per-client

Bảng `sso_client` giữ:

| cột | kiểu | ý nghĩa |
|---|---|---|
| `id` | serial PK | |
| `client_id` | varchar unique | |
| `client_secret_enc` | text | AES-256-GCM, KEK derive từ `security.secret` (§4.8). NULL với public client. |
| `client_name` | varchar | hiển thị ở màn consent |
| `application_type` | varchar | `web` / `native` |
| `token_endpoint_auth_method` | varchar | `client_secret_basic` / `none` |
| `allowed_account_types` | jsonb | tập con của `system` / `member` / `sso`; trống = mọi loại |
| `required_permission` | varchar | id permission user phải có; NULL = không yêu cầu |
| `post_logout_redirect_uris` | text[] | |
| `backchannel_logout_uri` | text | |
| `active` | boolean | |

Bảng `sso_client_redirect_uri` (`client_id` FK, `uri`) — redirect URI **phải
khớp tuyệt đối**, cấm wildcard, cấm `http://` trừ `http://localhost` cho dev.

Kiểm tra khi login: `active` → `allowed_account_types` chứa `user.account_type`
→ `core.auth.grant(user, required_permission)`.

### 4.6 Logout

- **RP-initiated** (`/sso/oidc/session/end`): huỷ OIDC session **và**
  `req.session.destroy()` của express-session. Thiếu vế sau thì user "logout"
  xong quay lại lilog vẫn đang đăng nhập.
- **Logout tại web lilog** (`/system/logout`): phải gọi back-channel logout tới
  các RP có `backchannel_logout_uri`. Việc này chạy **sau commit / sau khi session
  đã huỷ**, qua queue (`bull` đã có sẵn), có retry — không chặn response logout.

### 4.7 Cấu hình bảo mật

```js
// lib/configuration.js — các mốc bắt buộc
{
  responseTypes: ['code'],                    // KHÔNG implicit, KHÔNG hybrid
  pkce: { required: () => true, methods: ['S256'] },
  clientAuthMethods: ['client_secret_basic', 'none'],
  ttl: {
    AccessToken: 15 * 60,
    AuthorizationCode: 60,
    IdToken: 15 * 60,
    RefreshToken: 14 * 24 * 60 * 60,
    Session: 8 * 60 * 60,                     // khớp cookie maxAge hiện tại
  },
  rotateRefreshToken: true,
  cookies: { keys: [ keys.cookieKey() ] },      // derive tu security.secret
  jwks: { keys: keys.jwks() },                  // Ed25519, derive tu security.secret
  enabledJWA: { idTokenSigningAlgValues: ['Ed25519'] },
  features: {
    devInteractions: { enabled: false },       // BẮT BUỘC tắt
    revocation: { enabled: true },
    introspection: { enabled: true },
    rpInitiatedLogout: { enabled: true },
    backchannelLogout: { enabled: true },
  },
}
```

`devInteractions` bật là ai cũng login được bằng username bất kỳ — phải tắt và
có test khẳng định nó tắt.

### 4.8 Khoá — derive từ `config.security.secret`

**Không thêm secret mới, không thêm biến env.** Xem ADR-0005 mục "Khoá ký derive
từ `config.security.secret`" cho lý do đầy đủ.

Cấu hình mới, đặt trong `config/*.js`:

```js
security: {
    secret: '...',              // đã có
    sso_key_version: 1,         // MỚI — tăng để xoay khoá SSO
},
sso: {                          // MỚI
    issuer: 'https://<host>/sso/oidc',
}
```

`lib/keys.js` derive mọi thứ bằng HKDF-SHA256 từ `security.secret`, tách miền
bằng `info`:

| hàm | `info` | dùng cho |
|---|---|---|
| `jwks()` | `sso:sig:ed25519:v<N>` | khoá ký IdToken / JWT access token |
| `cookieKey()` | `sso:cookie:v<N>` | `cookies.keys` của provider |
| `clientSecretKek()` | `sso:client-secret-kek:v<N>` | AES-256-GCM cho `client_secret_enc` |

**Thuật toán ký: `Ed25519` (EdDSA).** RSA không derive tất định được — đây là lý do
kỹ thuật, không phải lựa chọn thẩm mỹ. Đã kiểm chứng derive Ed25519 trên Node
v22.16.0 (tất định, ký/xác thực đạt); `oidc-provider` v9 hỗ trợ `Ed25519`/`EdDSA`.

```js
// lib/keys.js — bản rút gọn
const crypto = require('crypto');
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SALT = Buffer.from('lilog-sso-jwks-salt');

function derive(secret, info, len = 32) {
    return Buffer.from(crypto.hkdfSync('sha256',
        Buffer.from(secret, 'utf8'), SALT, Buffer.from(info), len));
}

function signingKey(secret, version) {
    const der = Buffer.concat([ED25519_PKCS8_PREFIX, derive(secret, `sso:sig:ed25519:v${version}`)]);
    return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}
```

**Xoay khoá:** tăng `sso_key_version`. `jwks()` trả về khoá của `v(N)` **và**
`v(N-1)` (khoá cũ chỉ để verify, khoá mới đứng đầu để ký), gỡ `v(N-1)` sau ≥ 1
chu kỳ TTL IdToken để RP đã cache JWKS không gãy. **Không xoay bằng cách đổi
`security.secret`** — làm vậy là văng toàn bộ session web + API JWT cùng lúc.

**Kiểm tra lúc boot** (`keys.assertSecret` + `keys.secretWarning`): chặn nếu secret
trùng giá trị mẫu hoặc < 16 byte; cảnh báo nếu < 32 byte. Tiêu chí là entropy chứ
không phải độ dài — xem ADR-0005. Secret hiện hành (21 ký tự, cả dev lẫn prod)
qua được ở mức cảnh báo, **với giả định là chuỗi do máy sinh ngẫu nhiên**.

## 5. Migration

Một migration `node-pg-migrate`, idempotent (`IF NOT EXISTS`):

```sql
ALTER TABLE account ADD COLUMN IF NOT EXISTS sso_sub UUID NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS account_sso_sub_uidx ON account(sso_sub);
CREATE TABLE IF NOT EXISTS sso_client (...);
CREATE TABLE IF NOT EXISTS sso_client_redirect_uri (...);
CREATE INDEX IF NOT EXISTS sso_client_redirect_uri_client_idx ON sso_client_redirect_uri(client_id);
CREATE INDEX IF NOT EXISTS sso_client_created_at_idx ON sso_client(created_at);
```

`DEFAULT gen_random_uuid()` điền sẵn cho hàng cũ ngay trong DDL → **không có
migration vá dữ liệu**.

## 6. Test (`node --test`)

| File | Nội dung |
|---|---|
| `test_adapter.js` | upsert/find/consume/destroy/`revokeByGrantId`; TTL hết hạn thì `find` trả `undefined` |
| `test_account.js` | claims đúng theo scope; **không rò `password`/`party_id`**; user `active=false` → `findAccount` trả `undefined` |
| `test_client_access.js` | account_type sai → từ chối; thiếu `required_permission` → từ chối; client `active=false` → từ chối; redirect_uri lệch 1 ký tự → từ chối |
| `test_flow.js` | full authorization_code + PKCE; code dùng lại lần 2 → lỗi; PKCE verifier sai → lỗi; `devInteractions` phải `disabled` |
| `test_keys.js` | derive tất định (cùng secret + version → cùng khoá); đổi `sso_key_version` → khoá khác; đổi `security.secret` → khoá khác; 3 `info` khác nhau sinh 3 khoá khác nhau; secret giá trị mẫu hoặc < 16 byte → boot fail; secret 21 ký tự → pass kèm cảnh báo |

Ngưỡng theo `npm run test:coverage`: lines 80 / branches 70 / functions 80.
Thêm `modules/sso/` vào script `lint`.

## 7. Giai đoạn

| GĐ | Nội dung | Xong khi |
|---|---|---|
| 0 | Duyệt ADR-0005 + spec này; thêm `sso_key_version` + `sso.issuer` vào config; xác nhận secret production do máy sinh ngẫu nhiên | Arch Lead approve |
| 1 | `npm i oidc-provider`; module skeleton; bootstrap; mount | `/sso/oidc/.well-known/openid-configuration` trả 200 đúng issuer |
| 2 | Redis adapter + `findAccount` | test_adapter, test_account pass |
| 3 | Interaction login/consent, bridge express-session | login được từ 1 RP thật (dùng `openid-client` làm RP test) |
| 4 | Model + CRUD `sso_client`, mã hoá secret, permission | quản trị client trên web |
| 5 | Logout (RP-initiated + back-channel qua `bull`) | logout 1 chỗ, out mọi nơi |
| 6 | Test đủ ngưỡng, staging smoke, UAT | QA sign-off |

## 8. Rủi ro

| Rủi ro | Xử lý |
|---|---|
| ESM/CJS: bootstrap async, router mount chậm hơn request đầu | Trả 503 khi provider chưa sẵn sàng; healthcheck chờ provider ready |
| `issuer` sai path → RP validate `iss` thất bại | Test khẳng định `.well-known` trả đúng `config.sso.issuer` |
| Nhiều instance app: session/artifact phải chia sẻ | Adapter Redis, không in-memory. Xác nhận `config.session.store = redis` trên production |
| Rò claim nhạy cảm | test_account chốt danh sách claim trắng |
| Client secret trong DB | AES-GCM + KEK derive từ `security.secret`, không log, không trả về sau khi tạo (chỉ hiện 1 lần) |
| `security.secret` entropy thấp → khoá ký yếu | Chặn boot nếu trùng giá trị mẫu / < 16 byte; cảnh báo nếu < 32 byte. Xoay secret là việc riêng — blast radius = toàn bộ session web + API JWT |
| RP tương lai chỉ nhận RS256 | Sinh RSA 1 lần, lưu DB mã hoá bằng KEK cùng gốc. Ngoài phạm vi MVP |

# ADR-0005 — SSO: lilog làm OpenID Provider bằng `oidc-provider`

- **Trạng thái:** Proposed
- **Ngày:** 2026-08-19
- **Bối cảnh dự án:** `docs/plans/PLAN-sso-oidc.md`
- **Người duyệt:** Arch Lead (chờ)

## Bối cảnh

Các app khác (BTNET Member, app nội bộ, app đối tác sau này) cần cho người dùng
đăng nhập bằng **tài khoản có sẵn trên lilog** (bảng `account`, model `user`).

Hiện tại lilog chỉ có:
- Web session: `express-session` + `passport-local` (`core/auth.js` → `LocalStrategy`),
  store Redis hoặc `connect-pg-simple` (`core/index.js:128-160`).
- API: `passport-jwt` / `passport-http` / `passport-auth-token` (`modules/api/`).

Mỗi app mới muốn dùng account lilog thì hiện phải gọi `/api/v*/login` và tự giữ JWT.
Cách này: mật khẩu người dùng đi qua app bên thứ ba, không có consent, không revoke
tập trung, không single-logout, không phân biệt được app nào đang giữ token nào.

## Quyết định

lilog đóng vai **OpenID Provider (OP)**, dùng thư viện **`oidc-provider`** (panva),
phiên bản `9.11.3`. Các app khác là **Relying Party (RP)**, dùng
`authorization_code` + **PKCE bắt buộc**.

Đặt tại **`modules/sso/`** — tên module theo năng lực nghiệp vụ (SSO), OIDC là giao
thức nằm bên trong, để sau này thêm SAML/social-login không phải đẻ module mới.

### Vì sao `oidc-provider` chứ không tự code

Thư viện gánh đúng phần dễ sai và tốn kém nhất khi tự làm: discovery, JWKS,
authorization code + PKCE, refresh rotation, introspection, revocation, DPoP,
back-channel logout, chống replay. Đây là thư viện được OpenID Foundation
certified, cùng tác giả với `jose` và `openid-client`.

Phần lilog vẫn phải viết (~30%): storage adapter, `findAccount`, màn hình
interaction (login/consent), quản lý client. Đây là phần *tích hợp*, không phải
phần *giao thức*.

### Vì sao không dựng Keycloak/Zitadel riêng

Đã cân nhắc. Loại vì: (a) danh tính người dùng đã nằm trong `account` của lilog,
dựng IdP riêng thì phải đồng bộ user hai chiều — thêm một nguồn sự thật; (b) thêm
một service phải vận hành, backup, vá bảo mật; (c) phân quyền lilog
(`core/auth.js` bitmask permission) không map thẳng sang model của Keycloak.

Cân nhắc lại nếu sau này có nhu cầu federation với AD/Azure của khách hàng
enterprise — lúc đó lilog vừa là OP (cho app con) vừa là RP (với AD), và một
IdP chuyên dụng đứng giữa sẽ hợp lý hơn.

## Hệ quả kỹ thuật

1. **`oidc-provider` ≥ v8 là ESM-only**, repo là CommonJS → bootstrap qua
   `await import('oidc-provider')` trong hàm async lúc khởi động module.
   Bản CJS cuối là v7 — **không** pin vào đó (đã EOL).
2. **Yêu cầu Node ≥ 22 LTS.** Môi trường hiện tại `v22.16.0` — đạt.
3. `Provider extends Koa` → mount vào Express 4 bằng `provider.callback()`.
   Router module đã được mount tại prefix (`core/module.js:75`), nên
   `root.router.use('/oidc', provider.callback())` cho đường dẫn thật `/sso/oidc/*`.
   **`issuer` phải khai báo đầy đủ kèm path**: `https://<host>/sso/oidc`.
4. Thêm `koa@3`, `jose@6`, `debug` vào cây phụ thuộc (transitive của `oidc-provider`).
5. **Client nạp tĩnh vào instance provider** (`config.clients`, không qua storage
   adapter) — provider validate metadata ngay lúc boot thay vì lúc có request thật.
   Cái giá: danh sách client là **trạng thái trong bộ nhớ của từng tiến trình**, nên
   sửa client trên web quản trị phải dựng lại provider. Chạy nhiều tiến trình
   (pm2 cluster) thì dựng lại tại chỗ là chưa đủ — đã gặp trên live 2026-08: client
   có trong DB nhưng worker khác trả `client_id không tồn tại`. Vì vậy
   `modules/sso/admin.js` **phát tín hiệu qua Redis pub/sub**
   (kênh `sso:clients-changed`, envelope chuẩn `sso_client.changed`) và mọi tiến
   trình nghe kênh đó để tự nạp lại (`lib/provider.listen`). Đây là cache
   invalidation trong cùng một ứng dụng, không phải integration pattern mới.

## Quyết định phụ

### `sub` KHÔNG dùng `account.id`

`account.id` là `serial` (`modules/system/models/user.js:16`) — số tăng dần, lộ ra
ngoài cho app bên thứ ba là để lộ quy mô hệ thống và cho phép dò user.

Thêm cột `account.sso_sub UUID NOT NULL UNIQUE DEFAULT gen_random_uuid()`. Postgres
điền sẵn cho hàng cũ ngay trong DDL nên **không cần migration vá dữ liệu**.

Dùng `subjectTypes: ['public']` cho MVP. `pairwise` (mỗi client một `sub` khác nhau)
để dành cho khi có client bên ngoài tổ chức.

### Khoá ký derive từ `config.security.secret`, thuật toán EdDSA

Không thêm secret mới. Mọi khoá của module SSO **derive bằng HKDF-SHA256** từ
`config.security.secret` — đúng nơi repo đang giữ secret (`config/dev.js`,
đã nằm trong `.gitignore`; production chọn file qua `SA_CONFIG`).

**Derive, không dùng trực tiếp.** `security.secret` hiện đã gánh 2 việc: secret của
`express-session` (`core/index.js:148`) và khoá ký HS256 cho API JWT
(`modules/api/authentication.js:32,66`). Dùng lại nguyên bytes đó cho khoá ký OIDC
là key reuse giữa các thuật toán khác nhau. HKDF với `info` riêng cho từng mục đích
là cách tách miền chuẩn:

| mục đích | `info` |
|---|---|
| khoá ký JWKS | `sso:sig:ed25519:v<N>` |
| khoá ký cookie của provider | `sso:cookie:v<N>` |
| KEK mã hoá client secret trong DB | `sso:client-secret-kek:v<N>` |

**Thuật toán bắt buộc là EdDSA (Ed25519), không phải RS256.** Khoá RSA **không**
derive tất định được — Node và `jose` không có API sinh RSA từ seed, và tự viết
thì phải seed cả quá trình tìm số nguyên tố (không khả thi, dễ sai). Khoá riêng
Ed25519 đúng bằng 32 byte entropy nên derive được trực tiếp:

```js
const seed = crypto.hkdfSync('sha256', secret, SALT, `sso:sig:ed25519:v${v}`, 32);
const der  = Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'), Buffer.from(seed)]);
const key  = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
```

Đã chạy thử trên Node v22.16.0: tất định qua nhiều lần gọi, v1 ≠ v2, ký/xác thực
round-trip đạt. `oidc-provider` v9 hỗ trợ `Ed25519`/`EdDSA`
(`lib/consts/jwa.js:6`, mặc định `idTokenSigningAlgValues` đã gồm cả hai).

**Xoay khoá không đụng `security.secret`.** Thêm `config.security.sso_key_version`
(mặc định `1`). Tăng số này = khoá SSO mới. Nếu xoay bằng cách đổi
`security.secret` thì văng toàn bộ session web và mọi API JWT đang lưu hành cùng
lúc — không chấp nhận được. Khi xoay: publish JWKS chứa cả `v(N)` và `v(N-1)`,
ký bằng `v(N)`, gỡ `v(N-1)` sau ≥ 1 chu kỳ TTL của IdToken.

**Đánh đổi đã chấp nhận:** lộ `security.secret` là lộ luôn khoá ký SSO. Nhưng lộ
secret đó vốn đã đồng nghĩa giả mạo được session và API JWT, nên bề mặt rủi ro
thực chất không tăng — đổi lại bớt được một secret phải phân phối và xoay.

**Điều kiện — tiêu chí là ENTROPY, không phải độ dài.** HKDF không sinh thêm
entropy, nên khoá ký SSO mạnh đúng bằng entropy của `security.secret`. Nhưng độ
dài là chỉ báo tồi: 21 ký tự base62 do máy sinh ≈ 125 bit (vượt xa tầm
brute-force), trong khi một passphrase 30 ký tự do người nghĩ ra chỉ ~40–60 bit.

Secret hiện hành trên cả dev lẫn production dài 21 ký tự. **Chấp nhận, không xoay
ở đợt này**, vì:

- Chính secret đó đang ký HS256 cho toàn bộ API JWT
  (`modules/api/authentication.js:32,66`) và ký session cookie (`core/index.js:148`).
  Nếu 21 ký tự đủ cho hai việc đó thì đủ cho khoá ký SSO — module SSO không làm
  bề mặt rủi ro xấu đi.
- Xoay `security.secret` = đăng xuất toàn bộ người dùng web **và** làm chết mọi
  API JWT đang lưu hành cùng lúc. Cái giá đó không tương xứng với mức tăng an
  toàn từ 125 bit lên 256 bit — cả hai đều nằm ngoài tầm tấn công khả thi.

`lib/keys.js` do đó kiểm tra theo tiêu chí quan sát được thay vì đặt ngưỡng cứng
32 byte:

| điều kiện | hành vi |
|---|---|
| trùng giá trị mẫu (`a-very-secure-secret`, `changeme`, …) | **chặn boot** |
| < 16 byte | **chặn boot** |
| < 32 byte, ≤ 2 loại ký tự (dấu hiệu người gõ) | cảnh báo mạnh lúc boot |
| < 32 byte, đủ loại ký tự | cảnh báo nhẹ lúc boot |

**Giả định phải xác nhận:** secret production là chuỗi do máy sinh ngẫu nhiên. Nếu
nó là chuỗi người đặt thì phải xoay, và lúc đó xoay là bắt buộc chứ không phải
tuỳ chọn — vì nó đang bảo vệ cả session lẫn API JWT chứ không riêng SSO.

### Client secret không lưu plaintext

- **Confidential client** (server-side): `client_secret_basic`, secret mã hoá
  AES-256-GCM bằng KEK derive từ `security.secret` (`info` = `sso:client-secret-kek:v<N>`).
- **Public client** (SPA / mobile): không secret, bắt buộc PKCE `S256`.

### Nếu sau này có RP chỉ hỗ trợ RS256

Sinh khoá RSA **một lần**, lưu vào DB ở dạng mã hoá bằng KEK cũng derive từ
`security.secret`. Vẫn không phát sinh secret mới cần quản lý. Không làm ở MVP —
các RP dự kiến đều là app nội bộ chạy Node (`openid-client` hỗ trợ EdDSA).

### Ai được đăng nhập qua SSO

Không phải mọi `account` đều được SSO vào mọi app. Kiểm soát 2 lớp:
- Lớp 1: `active = true` và không bị khoá (`login_failure_count`).
- Lớp 2: mỗi `sso_client` khai báo `allowed_account_types` (`system` / `member` /
  `sso`, theo `ACCOUNT_TYPE` tại `modules/system/models/user.js`) và **permission
  bắt buộc** — user phải được `grant` permission đó mới vào được app tương ứng.

Loại `sso` là tài khoản **chỉ** dùng để đăng nhập vào ứng dụng liên kết: bị chặn khỏi
web quản trị giống `member`, và bị chặn khỏi API bởi `modules/api/api_scope.js`
(fail-closed — mọi `account_type` khác `system` không có scope đăng ký đều bị từ chối).

Cổng vào web quản trị viết dạng **danh sách trắng** (`canUseAdminWeb()` — chỉ `system`
đi qua) chứ không phải "chặn member, chặn sso": thêm loại tài khoản mới sau này sẽ mặc
định BỊ CHẶN thay vì mặc định được vào.

Tài khoản `account_type = member` đã bị chặn khỏi toàn bộ `/system`
(`modules/system/index.js:52-57`); SSO không được tạo đường vòng qua rào đó.

### Session bridging

`express-session` hiện có **là** SSO session. Khi RP đẩy user sang
`/sso/oidc/auth`, nếu `req.user` đã tồn tại thì kết thúc interaction ngay
(đây chính là trải nghiệm SSO); nếu chưa thì render lại đúng form login của
`/system/login`, không dựng form thứ hai.

Ngược lại: RP-initiated logout phải huỷ luôn `express-session`, và logout ở web
lilog phải phát back-channel logout tới các RP.

## Phương án bị loại

- **(B) Cấp JWT qua `/api/v*/login` cho từng app** — hiện trạng. Mật khẩu người dùng
  đi qua app bên thứ ba, không revoke tập trung, không single-logout. Loại.
- **(C) Tự implement OIDC** — bề mặt bảo mật quá lớn so với lợi ích. Loại.
- **(D) Keycloak/Zitadel/Ory Hydra riêng** — xem lý do ở trên. Loại cho giai đoạn này.

## Việc kèm theo

- Migration: cột `account.sso_sub`, bảng `sso_client`, `sso_client_redirect_uri`.
- Model `sso.client` + đăng ký trong `modules/sso/index.js`.
- Permission mới `sso` (quản trị client) trong `modules/sso/auth.js`.
- Thêm `modules/sso/` vào script `lint` trong `package.json`.
- Thêm `config.security.sso_key_version` vào `config/template.js` (và config production).
- Kiểm tra độ dài `security.secret` trên production ≥ 32 byte ngẫu nhiên.

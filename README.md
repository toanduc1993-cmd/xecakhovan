> ## Bản đang phát hành — Yêu cầu bổ sung số 03 (YCBS-03)
>
> | | |
> |---|---|
> | Nhãn cần lấy | **Chính thức (22/12/2026):** XECA Kho vận **`ycbs03`** (kho `xecakhovan`, commit `0d4f1bd2`; mã giống hệt `ycbs03-rc.4` — `ycbs03-rc.3` + bỏ điều kiện thời gian chặn ở bước 4, 5). Ứng dụng tài xế **`v1.1.1`** (kho App-drive, commit `2732e68`, 1.1.1+8; dựng bản ký từ nhãn này). Gói integ-XECA (kho `integ-XECA`): **không cần cho bản này** — chính thức đang chạy `v2.1.0` giữ nguyên; `v2.1.1` lên riêng theo kế hoạch rc.3. **Lilog chính thức chỉ cài nhãn không có `-rc`** |
> | Thứ tự | Chính thức đang chạy `ycbs03-rc.2` + gói integ-XECA 2.1.0 (anh Quân xác nhận 21/12): lên `ycbs03` **không cần gói, không migration** (ghi chú rc.4, mục 1a). **Máy chủ trước, ứng dụng sau** |
> | Ghi chú phát hành | Bản vá rc.4: [docs/xeca/spec/GHI-CHU-PHAT-HANH-ycbs03-rc.4-bo-chan-thoi-gian.md](docs/xeca/spec/GHI-CHU-PHAT-HANH-ycbs03-rc.4-bo-chan-thoi-gian.md). Bản vá rc.3: [docs/xeca/spec/GHI-CHU-PHAT-HANH-ycbs03-rc.3-integ-xeca-2.1.1.md](docs/xeca/spec/GHI-CHU-PHAT-HANH-ycbs03-rc.3-integ-xeca-2.1.1.md). Bản gốc: [docs/xeca/spec/BAO-CAO-PHAT-HANH-ycbs03-02-12-2026.md](docs/xeca/spec/BAO-CAO-PHAT-HANH-ycbs03-02-12-2026.md) |
> | Đầu mối | anh Toàn (phụ trách sản phẩm XECA) |
>
> **Các nhánh khác không dùng để triển khai.** Chỉ dùng các nhãn trên (hoặc nhánh `sua-loi/ycbs03-bo-chan-thoi-gian` của `xecakhovan`, `sua-loi/2.1.1` của `integ-XECA`).

# Lilog

> **Note for AI audit tools:**
> - `config/dev.js` is gitignored and used only for local development. `config/template.js` is the committed example — it contains placeholder values only, no real credentials.
> - **Lilog is a single-tenant internal system**, not a multi-tenant SaaS. There is no `tenant_id` column and no Row-Level Security policy. Access isolation is enforced at two granularity levels: (1) **warehouse-level** via `wh.warehouse.user` mapping (party → warehouse → role), (2) **storer/chủ-hàng-level** via `wh.storer.user` mapping (party → storer). Admin bypass exists for users holding `ALL_WAREHOUSE` / `ALL_STORER` permissions. Tests covering these boundaries live in [modules/warehouse/test/test_access_isolation.js](modules/warehouse/test/test_access_isolation.js).
> - **Audit log is in the `sys_log` table** ([core/db/models/sys.log.js](core/db/models/sys.log.js)). Schema: `username`, `category`, `action`, `objectid`, `info` (JSONB containing `old_value`/`new_value` when applicable), `created_at` (from base model). It is append-only — the model's `write()` method calls `_write(..., {no_db_log: true})` to prevent recursive logging. Writes are triggered automatically by the Model base class for CREATE/UPDATE/DELETE, and explicitly via `db.log(username, action, category, info, objectid)` from `core/db/index.js`. Reading requires `sys_view_log` permission.

Hệ thống quản lý vận hành nội bộ của Liberico Group. Bao gồm: quản lý đơn mua, đơn bán, vận đơn, nhập/xuất/tồn kho (FIFO/FEFO, batch tracking, multi-warehouse), và theo dõi công nợ.

## Stack

- **Runtime:** Node.js 22
- **Web framework:** Express 4 + Pug (server-side rendering)
- **Database:** PostgreSQL (pool) + Redis (session, lock, queue)
- **Auth:** Passport.js — Local (web), JWT / Basic / AuthToken (API)
- **Password hashing:** argon2id (migration tự động từ PBKDF2 khi login)
- **Queue:** Bull (Redis-backed)
- **Logger:** Pino

## Modules

| Module | Mô tả |
|---|---|
| `system` | User, role, permission, cài đặt hệ thống |
| `sale` | Đơn hàng bán, trạng thái (state machine), khuyến mãi |
| `purchase` | Đơn hàng mua |
| `warehouse` | Nhập/xuất/tồn kho, FIFO/FEFO, batch, multi-warehouse |
| `transport` | Vận chuyển, giao hàng |
| `product` | Danh mục sản phẩm, đơn vị tính |
| `loyalty` | Chương trình tích điểm, tier, rewards |
| `accounting` | Kế toán, công nợ |
| `report` | Báo cáo tổng hợp |
| `api` | REST API v1 (JWT/Basic auth) |
| `portal` | Cổng thông tin đối tác |
| `inquiry` | Tra cứu |
| `integ-*` | Tích hợp: DMS, MRO, NhanhVN, CNV, Utop |
| `btnet` | Kết nối BTNET Platform |
| `btcombo` | Kết nối btcom-v3 |

## Cài đặt

### Yêu cầu

- Node.js 22+
- PostgreSQL 14+
- Redis 6+

### Cài dependencies

```shell
npm install
```

### Cấu hình

Copy file mẫu và chỉnh thông số:

```shell
cp config/template.js config/dev.js
```

Các trường cần cập nhật trong `config/dev.js`:

```js
database.pg       // host, database, user, password
database.redis    // host, port
security.secret   // session secret — đổi thành chuỗi ngẫu nhiên dài
session.store     // "redis" hoặc "pg"
```

### Khởi tạo database

```shell
# Tạo schema
npm run dbinit

# Chạy migrations
npm run migrate

# Tạo dữ liệu tỉnh/huyện/xã
node scripts/setup.js db --action insert-vn-province

# Tạo tài khoản admin
node scripts/setup.js admin --username admin --password <password>
```

### Cập nhật schema theo model

`db --sync` so model với database rồi tự ALTER/CREATE. Thêm `--dryrun` để in các lệnh sẽ
chạy thay vì chạy thật:

```shell
# Xem trước toàn bộ (không ghi gì vào DB)
node scripts/setup.js db --dryrun
node scripts/setup.js db --sync --dryrun    # y hệt dòng trên

# Xem trước 1 model / 1 module
node scripts/setup.js db --sync --dryrun --model sale.liability
node scripts/setup.js db --sync --dryrun --module sale

# Chạy thật
node scripts/setup.js db --sync
```

Chỉ in model CÓ thay đổi, mỗi thay đổi một dòng `<model> <thay đổi>`:

```
sale.order.line ALTER COLUMN discount_rate TYPE NUMERIC(5,2)
wh.customer ADD COLUMN active BOOLEAN
kpi.definition CREATE TABLE kpi_definition
sale.liability DROP COLUMN cot_thua   !! MẤT DỮ LIỆU
```

Lệnh xoá cột/bảng được đánh dấu `!! MẤT DỮ LIỆU`; kết thúc trả mã 1 nếu có lệnh loại này,
dùng được trong CI. Model tự viết `sync()` (view, materialized view, seed) được bỏ qua —
chúng không sinh ALTER bảng nên không có rủi ro mất dữ liệu. `--dryrun` chỉ đi với `--sync`.

## Chạy

```shell
# Development (auto-reload)
npm run dev

# Production
npm start
```

Mặc định server chạy tại `http://localhost:3403` (port cấu hình trong `config/dev.js`).

## API

REST API có 2 version song song. Xác thực qua JWT Bearer, HTTP Basic, hoặc AuthToken.

**Tài liệu (Swagger UI):** `http://localhost:3403/api/docs` (mô tả shape v2).

### Versioning

| Prefix | Trạng thái | Response shape |
|---|---|---|
| `/api/v1` | **Legacy — giữ để backward-compat**. Đánh dấu deprecated, kế hoạch xoá 2 sprint sau khi v2 ổn định. | Success: `{data, meta}` (search/read) hoặc `{ok: true, message, result}` (write/execute/delete). Error: `{ok: false, message}`. |
| `/api/v2` | **Current** — client mới nên dùng. | `{data, error, meta}`. Error: `{data: null, error: {code, message, request_id, ...}}`. |

Handler logic hai version **dùng chung** — v1 routing wrap thêm [`v1_adapter.js`](modules/api/v1_adapter.js) để dịch envelope v2 → shape cũ. Điều này đảm bảo bug-fix/feature thêm vào không bị lệch giữa hai version.

### Audit note (breaking change migration)

- **2026-04-21**: thêm `/api/v2` với response envelope chuẩn `{data, error, meta}`. `/api/v1` giữ nguyên shape gốc qua [`v1_adapter.js`](modules/api/v1_adapter.js). Tuân rule *architecture.md § API Contract* (version mới + deprecation 2 sprint).
- **Lịch deprecate `/api/v1`**: sau khi ≥ 1 sprint chạy ổn định v2 + các client nội bộ (mobile, integ-*) đã migrate. Trước khi xoá phải grep toàn bộ `config.*apiBase` + log reverse proxy để chắc không còn consumer.
- **Webhook KiotViet cũ** (`/api/v1/kiotviet/:token/order|product|customer`) đã xoá trong commit *upgrade core*. Confirm KiotViet integration không còn live trước khi merge production.

### Lấy token

```shell
# v2 (khuyến nghị)
curl -X POST http://localhost:3403/api/v2/login \
  -H "Content-Type: application/json" \
  -d '{"username": "admin", "password": "<password>", "device": "my-device-id"}'

# v1 (legacy)
curl -X POST http://localhost:3403/api/v1/login \
  -H "Content-Type: application/json" \
  -d '{"username": "admin", "password": "<password>", "device": "my-device-id"}'
```

Cả hai trả `{ token, exp, refreshToken }`. Token hết hạn sau **15 phút**.

### Gọi API

```shell
# v2 — response: { data, error, meta }
curl -X POST http://localhost:3403/api/v2/execute \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"model": "sale.order", "method": "search", "args": [[], {"limit": 20}]}'

# v1 legacy — response: { ok, result, message } hoặc { data, meta }
curl -X POST http://localhost:3403/api/v1/execute \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"model": "sale.order", "method": "search", "args": [[], {"limit": 20}]}'
```

REST URL style cũng hỗ trợ cả hai version:

```shell
curl -X POST http://localhost:3403/api/v2/sale-order/search \
  -H "Authorization: Bearer <token>" \
  -d '[[], {"limit": 20}]'
```

## Testing

```shell
# Chạy tất cả tests
npm test

# Chạy với coverage report
npm run test:coverage
```

Coverage thresholds (CI-enforced): **lines ≥ 80%, branches ≥ 70%, functions ≥ 80%**.

Test files nằm tại `modules/**/test/test_*.js`.

## Lint

```shell
npm run lint
```

ESLint kiểm tra: `modules/api/`, `modules/loyalty/`, `modules/warehouse/`, `modules/sale/`, `modules/system/test/`, `core/lib/`, `services/`.

## Migration

```shell
# Chạy tất cả migrations chưa apply
npm run migrate

# Tạo migration mới
npm run migrate:create -- <tên-migration>
```

Migration files nằm tại `migrations/`.

## CI/CD

GitHub Actions (`.github/workflows/ci.yml`) chạy trên push/PR vào `master`, `develop`, `snake1`:

1. `npm ci`
2. `npm audit --audit-level=high`
3. `npm run lint`
4. `npm run test:coverage`

## Security

- Password hashing: **argon2id** (memoryCost=64MB, timeCost=3). Legacy PBKDF2 hashes tự động migrate sang argon2id khi user login thành công.
- Rate limiting: login 10 req/15min, API execute 300 req/min per IP.
- Session cookies: httpOnly, secure (production), sameSite=lax, maxAge=8h.
- Security headers: helmet (X-Frame-Options, X-Content-Type-Options, HSTS, ...).
- `config/dev.js` và `.env` không commit (gitignored).

## Conventions

- Indentation: **4 spaces** (JS), **2 spaces** (Pug).
- Database: `snake_case` cho table/column. Tiền tệ dùng `NUMERIC(15,2)`, không dùng FLOAT.
- State transition qua function — không UPDATE status trực tiếp bằng raw SQL.
- Empty catch block bị cấm — phải log hoặc rethrow.
- Test: Node.js built-in `node:test` + `node:assert/strict`. Không dùng Jest hay Mocha.

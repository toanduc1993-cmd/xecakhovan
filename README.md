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

## Chạy

```shell
# Development (auto-reload)
npm run dev

# Production
npm start
```

Mặc định server chạy tại `http://localhost:3403` (port cấu hình trong `config/dev.js`).

## API

REST API tại prefix `/api/v1`. Xác thực qua JWT Bearer token, HTTP Basic, hoặc AuthToken.

**Tài liệu (Swagger UI):** `http://localhost:3403/api/docs`

### Lấy token

```shell
curl -X POST http://localhost:3403/api/v1/login \
  -H "Content-Type: application/json" \
  -d '{"username": "admin", "password": "<password>", "device": "my-device-id"}'
```

Trả về `{ token, exp, refreshToken }`. Token hết hạn sau **15 phút**.

### Gọi API

```shell
curl -X POST http://localhost:3403/api/v1/execute \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"model": "sale.order", "method": "search", "args": [[], {"limit": 20}]}'
```

Hoặc dùng REST URL style:

```shell
curl -X POST http://localhost:3403/api/v1/sale-order/search \
  -H "Authorization: Bearer <token>" \
  -d '[[], {"limit": 20}]'
```

Response format: `{ data, error, meta }`.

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

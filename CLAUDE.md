# CLAUDE.md — XECA Kho vận

Hệ thống thực thi vận chuyển và bàn giao cho luồng BTCOM → Sao Nghệ → VNPOST. Repo là bản clone Lilog (Liberico), chỉ nạp module kho, vận chuyển và các module dùng chung. Đọc trước:
- `docs/xeca/adr/XK-0001..0005`
- `docs/xeca/spec/SPEC-xeca-khovan-v1.md`
- `docs/xeca/NCKT_XECA_KhoVan_Clone_Lilog.md`

## Stack (kế thừa Lilog — ngoại lệ có ADR XK-0001)
- Node.js 22, Express 4 + Pug (SSR), ORM riêng của Lilog (`core/db/models/base.js`).
- PostgreSQL (pg Pool), Redis (session, lock, Bull queue), Bull.
- Validation: **ajv** (`core/db/schemas.js`, `modules/api/schemas.js`).
- Test: `node:test` + `node:assert/strict`.
- Bảng `kv_*`: tạo/cập nhật bằng `node scripts/setup.js db --sync -M xeca-khovan` (model là nguồn). Migration `node-pg-migrate` (`migrations/`) chỉ còn cho module kế thừa và DB đã chạy `kv-core`.

## Scope
- **Chỉ sửa code trong `modules/xeca-khovan/`** cho nghiệp vụ XECA.
- Sửa module kế thừa (`warehouse`, `transport`, `product`, `system`, `api`, `core`) chỉ khi thật cần. Ưu tiên guard nhỏ (`db.hasModel`), có comment nêu lý do, để PR ngược upstream được.
- Module không nạp (sale, purchase, route, kpi, btnet, loyalty…) vẫn nằm trên đĩa. **Không xoá** — tắt bằng `config.modules`.

## Data layers
- **Chủ dữ liệu tồn kho, lô, phiếu kho, sản phẩm là Lilog BTCOM** (XK-0002). XECA không có sổ tồn.
- Dữ liệu dòng hàng và lô trong `kv_request_line` là **bản sao chỉ đọc** từ nguồn.
- Bảng nghiệp vụ XECA: `kv_*`. Báo cáo và bảng kê phải đi qua materialized view, không query bảng nghiệp vụ trực tiếp cho báo cáo.

## Multi-tenant / cách ly
- Single-tenant DB. Ranh giới chủ hàng là `wh.storer` (`kv_request.owner`), ánh xạ người dùng qua `wh.storer.user`.
- Mọi `kv.request.search` phải qua `modules/xeca-khovan/lib/access.js`:
  - `kv_manage`, `kv_ops_xeca`: thấy tất cả;
  - `kv_ops_3pl`: chỉ thấy chủ hàng được gán;
  - `kv_driver`: chỉ thấy việc được gán.
- Mỗi query mới trên `kv_*` phải có test cách ly.

## Quy ước bắt buộc
- **Chuyển trạng thái chỉ qua `modules/xeca-khovan/lib/state-machine.js` → `KvRequest.transition()`.** Cấm `UPDATE status` trực tiếp. `write()` của model chặn field `status`.
- Mỗi lần chuyển trạng thái, trong **một transaction**:
  - cập nhật `status` + `version` (optimistic lock);
  - ghi `kv_checkpoint` (+ `kv_checkpoint_line`);
  - ghi `kv_outbox`.
- Thông báo và gửi sự kiện ra ngoài chỉ chạy **sau commit** (Bull queue `kv-outbox`, `kv-notify`).
- Bảng mới:
  - PK `UUID` (`crypto.randomUUID()`), `TIMESTAMPTZ`, `NUMERIC(13,3)` cho số lượng và kg;
  - Khai báo trong model `models/kv.*.js`; sequence, unique nhiều cột, index cho FK và `created_at` khai báo ở `lib/schema.js` (chạy sau `sync()`/`init()`, idempotent).
  - Trước khi sync DB có dữ liệu: `node scripts/setup.js db --dryrun -M xeca-khovan` để xem thay đổi. Chú ý `sync()` **xoá cột** không còn trong model.
- Input ngoài (API ingest, action từ app) validate bằng ajv trước khi vào nghiệp vụ.
- Tên file `kebab-case.js` trong `lib/`. Model theo quy ước Lilog: `models/kv.<entity>.js`.
- Không log PII (số điện thoại người nhận).
- **Kết nối ngoài (Lilog BTCOM, Telegram…) dùng cơ chế Service Provider** (`sys.service.provider`, cấu hình mã hoá trong DB, sửa trên UI). Không đặt URL/token trong `config/`, không hardcode. Provider của module nằm ở `modules/xeca-khovan/providers/`.
- Không thêm dependency mới khi chưa được duyệt (`firebase-admin` đã duyệt 29/09/2026 cho thông báo app — ADR XK-0005).

## Lệnh
```bash
docker compose -f scripts/xk/docker-compose.dev.yml up -d   # Postgres :5442, Redis :6392
scripts/xk/setup-db.sh                                      # DB mới: sync model + migration chọn lọc
node scripts/setup.js admin -u admin -p <pw>
node scripts/setup.js db --dryrun -M xeca-khovan            # xem trước thay đổi bảng kv_*
node scripts/setup.js db --sync -M xeca-khovan              # tạo/cập nhật bảng kv_* (-m kv.device: 1 model)
node app.js                                                 # http://localhost:3413
npm run test:xeca-khovan                                    # unit test module xeca-khovan
npm run test:xeca-khovan:it                                 # integration — chỉ chạy trên DB *_test
npm run lint
```

## Cấm
- Sửa hoặc tạo phiếu kho (`wh.inventory`) trên XECA để thay cho Lilog BTCOM.
- Query DB của Lilog BTCOM. Chỉ tích hợp qua REST + queue (XK-0003).
- Commit khi chưa được yêu cầu. Không thêm `Co-Authored-By`.

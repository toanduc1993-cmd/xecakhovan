# Hướng dẫn APP — Chuyển URL API sang PROD (`app.liberico.vn`)

> Repo APP: **btnet-saleman** (Flutter). Người nhận: team APP.
> Mục tiêu: trỏ APP từ BE **lab/dev** (`lilog1.lab.liberico.com.vn`) sang **BE prod đã deploy** để chạy thật trên dữ liệu prod.
> Ngày soạn: 25/06/2026 · Thay thế doc `13_APP_SWITCH_URL.md` (lab) cho môi trường prod.

---

## 0. TÓM TẮT 1 DÒNG
Đổi **base URL** trong AppConfig sang **`https://app.liberico.vn`** (HTTPS chuẩn — **KHÔNG** cần cleartext nữa), giữ nguyên mọi path/endpoint, **gỡ ngoại lệ cleartext/ATS** ở build release, rồi chạy checklist verify mục 5.

---

## 1. URL mới

| Hạng mục | Giá trị |
|---|---|
| **Base URL (PROD)** | `https://app.liberico.vn` |
| API chung | `POST {base}/api/v1/<model>/<method>` — body JSON, envelope `{data, error}` |
| Login | `POST {base}/api/v1/login` (body `{username, password}`) |
| Upload ảnh hiện trường | `POST {base}/admin/route/mobile/upload` (multipart, field `file`) |
| Giao thức | ✅ **HTTPS** — cert hợp lệ, **không cần** cleartext/ATS exception. |

> ⚠️ **KHÔNG để dấu `/` thừa ở cuối base URL** nếu code ghép `base + '/api/v1/...'` → tránh `//api/v1`.

### Trạng thái server đã kiểm tra (25/06/2026)
- Host sống: `GET /` → **302** redirect `https://app.liberico.vn/system` (web chạy).
- `POST /api/v1/login` (body rỗng) → **400 VALIDATION_ERROR** đòi `username/password` (tầng API hoạt động đúng).
- HTTPS: **cert hợp lệ** (TLS ok) ⇒ dùng `https://` bình thường, không cần nới bảo mật.
- **Module DMS đã nạp**: `bt-saleman/today_route`, `rt-visit/list`, `rt-mobile/whoami` (gọi không token) đều trả **`Unauthorized`** (cần auth) — tức model/method **đã có** trên prod, không phải "not found".

---

## 2. Việc cần làm phía APP

### 2.1 Đổi base URL trong AppConfig
- Tìm hằng base URL trong cấu hình môi trường (thường `lib/config/app_config.dart` hoặc `lib/core/config/*` — **team APP tự xác nhận đúng file**).
- Đặt URL prod vào **flavor prod/release**:
  - **Trước (lab):** `http://lilog1.lab.liberico.com.vn`
  - **Sau (PROD):** `https://app.liberico.vn`
- Nếu có nhiều flavor (dev/staging/prod): giữ lab ở flavor dev, đặt `https://app.liberico.vn` ở flavor **prod**, build đúng flavor prod khi phát hành.

### 2.2 Android — GỠ cleartext cho build release
> Prod chạy HTTPS nên **không cần** cleartext. Để tránh rủi ro bảo mật khi ship:
- **Bỏ** `android:usesCleartextTraffic="true"` khỏi `<application>` của manifest release.
- Nếu dùng `network_security_config.xml` cho lab: **chỉ** giữ ngoại lệ domain `lilog1.lab.liberico.com.vn` ở **flavor dev**; manifest **release không trỏ** tới config cleartext đó. (Mặc định Android chặn cleartext — đúng cho prod HTTPS.)

### 2.3 iOS — GỠ ngoại lệ ATS cho build release
> ATS mặc định yêu cầu HTTPS → đúng cho prod.
- **Bỏ** mọi `NSExceptionDomains` cho `lilog1.lab.liberico.com.vn` (và tuyệt đối không để `NSAllowsArbitraryLoads=true`) trong `Info.plist` của build release.
- Chỉ giữ ngoại lệ ATS ở cấu hình **dev** (nếu vẫn cần test lab).

### 2.4 Những thứ KHÔNG đổi
- Toàn bộ **path endpoint, tên model/method, shape request/response** giữ nguyên — chỉ đổi host (và scheme http→https).
- Cơ chế **JWT (auto-refresh)**, **outbox/`client_uuid`** (idempotency), **`Idempotency-Key`** khi tạo đơn, **`@file`/`@ref`** khi upload: giữ nguyên.
- **Goong Maptiles key**: cấu hình riêng trong AppConfig, **không liên quan** đổi base URL — giữ key hiện có.

---

## 3. Endpoint DMS chính (đối chiếu sau khi đổi URL)

| Endpoint | Method |
|---|---|
| `bt.saleman/checkin`, `bt.saleman/checkin_history` | POST `/api/v1/...` |
| `bt.saleman/today_route`, `bt.saleman/routes` | POST |
| `bt.saleman/kpi_report` *(k1..k5 là OBJECT, đọc `.pct/.actual/.target`)* | POST |
| `bt.saleman/create_customer` *(⚠ nay **bắt buộc `ward_id`** — xem doc 24)*, `bt.saleman/customers` | POST |
| `bt.saleman/preview`, `bt.saleman/create_order` *(header **`Idempotency-Key`** 8–128 ký tự `[A-Za-z0-9_.:-]`)* | POST |
| `bt.saleman/attendance_check_in|_check_out|_leave` | POST |
| `rt.visit/open|save_step|close|list` *(open ép ảnh camera + bridge sang `bt_saleman_checkin`)* | POST |
| `rt.track/push` | POST |
| `rt.mobile/upload` | POST `/admin/route/mobile/upload` (multipart) |

> ⚠️ Lệch shape cần chú ý: `bt.saleman/routes.id` là **string** `"<uid>-<dow>"`; `kpi_report.kN` là **object**; filter nhóm KH của `customers` truyền qua `domains`.
> ⚠️ **`create_customer` đổi hợp đồng**: bắt buộc `ward_id` (lấy từ `res.address.entity`), bỏ `nhom_member`/`member_sub_type` — chi tiết doc `24_APP_CREATE_CUSTOMER_WARD_PROMPT.md`.

---

## 4. Tiền đề trước khi đổi (đã xác minh trên prod)

- [x] Prod `app.liberico.vn` **đang chạy** (web + API + HTTPS).
- [x] Module **`route`/`api`/`bt.saleman`** đã nạp (endpoint DMS trả `Unauthorized`, không phải "not found").
- [ ] (BE/Ops) DB prod đã chạy đủ migration DMS (`bt_saleman_*`, `rt_*`, `wh_customer_*` tới realign `...004`).
- [ ] (BE/Ops) Tài khoản CVKD prod được cấp quyền **`rt_mobile`** (App) / **`rt_view`** (xem); giám sát cấp **`rt_monitor`**.
- [ ] (BE/Ops) Settings prod: `route.checkin_photo_*`, `route.required_steps`, **Goong key**, target KPI `bt.saleman.kpi_*`.

---

## 5. Checklist verify sau khi đổi URL (build flavor prod)

1. [ ] **Login** tài khoản prod → nhận JWT, vào app.
2. [ ] **Tab Hôm nay** (`today_route`) → load KH (tier/sequence/checkin_today).
3. [ ] **Check-in qua visit_flow** → bước check-in **bắt buộc ảnh camera** → `open` thành công; ảnh cũ/thiếu ảnh → bị từ chối đúng.
4. [ ] **Upload ảnh** (`/admin/route/mobile/upload`) trả `file_id` + `url` (**https://**).
5. [ ] **Tạo KH** (`create_customer` kèm **`ward_id`**) → hiện ngay; **Tạo đơn** (`preview` → `create_order` kèm `Idempotency-Key`).
6. [ ] **KPI** (`kpi_report`) → 5 card K1–K5 + total_score + verdict.
7. [ ] **Chấm công ca** + **offline/outbox**: airplane mode → thao tác → bật mạng → đồng bộ, **gửi trùng `client_uuid` không nhân đôi**.
8. [ ] Ảnh/tài nguyên load qua **HTTPS** bình thường (không còn phụ thuộc cleartext).

---

## 6. Rollback
- Đổi base URL về lab `http://lilog1.lab.liberico.com.vn` (và bật lại cleartext/ATS exception cho flavor dev) → build lại. Không ảnh hưởng dữ liệu.

---

## 7. Liên hệ / phụ thuộc
- Shape API chuẩn: `docs/dms-plan/REVIEW_BE.md` §2 (BE là nguồn sự thật) + doc 24 (đổi `create_customer`).
- Nếu endpoint DMS trả "model/method not found" sau khi đổi URL ⇒ prod **thiếu module** → báo BE/Ops kiểm tra cấu hình `modules` + restart.

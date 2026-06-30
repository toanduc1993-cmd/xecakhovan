# Hướng dẫn APP — Chuyển URL API sang môi trường dev (`lilog1.lab.liberico.com.vn`)

> Repo APP: **btnet-saleman** (Flutter). Người nhận: team APP.
> Mục tiêu: trỏ APP từ BE local sang **BE dev đã deploy** để test tính năng Đi tuyến (DMS) end-to-end.
> Ngày soạn: 08/06/2026 (cập nhật URL mới) · Nguồn shape API: `lilog1-prod/docs/dms-plan/REVIEW_BE.md` §2 (addendum hợp đồng chuẩn).

---

## 0. TÓM TẮT 1 DÒNG
Đổi **base URL** trong AppConfig sang **`http://lilog1.lab.liberico.com.vn`** (server chạy **HTTP** — APP phải **cho phép cleartext** cho domain này), giữ nguyên mọi path/endpoint, rồi chạy checklist verify mục 5.

---

## 1. URL mới

| Hạng mục | Giá trị |
|---|---|
| **Base URL** | `http://lilog1.lab.liberico.com.vn` |
| API chung | `POST {base}/api/v1/<model>/<method>` — body JSON, envelope `{ok, message, result}` |
| Login | `POST {base}/api/v1/login` |
| Upload ảnh hiện trường | `POST {base}/admin/route/mobile/upload` (multipart, field `file`) |
| Giao thức | ⚠️ **HTTP (cleartext)** — server **KHÔNG có HTTPS hợp lệ** (cert không khớp host). APP **bắt buộc cho phép cleartext** cho domain này (xem 2.2/2.3). |

> ⚠️ **KHÔNG để dấu `/` thừa ở cuối base URL** nếu code đang ghép `base + '/api/v1/...'` → tránh `//api/v1`.
> ⚠️ Đây là môi trường **lab/test dùng HTTP** — KHÔNG dùng cấu hình cleartext này cho bản production.

### Trạng thái server đã kiểm tra (08/06/2026)
- Host sống, IP `103.141.177.194`; `GET /` → 302 redirect `/system` (web chạy).
- `POST /api/v1/login` (body rỗng) → **400 VALIDATION_ERROR** đòi username/password (tầng API hoạt động đúng).
- `https://` → **lỗi cert (không khớp host)** ⇒ chỉ dùng được **http://**.

---

## 2. Việc cần làm phía APP

### 2.1 Đổi base URL trong AppConfig
- Tìm hằng base URL trong cấu hình môi trường (thường ở `lib/config/app_config.dart` hoặc `lib/core/config/*` — **team APP tự xác nhận đúng file**).
- Đổi giá trị dev/staging:
  - **Trước (BE local):** `http://10.0.2.2:3403` (Android emulator) · `http://localhost:3403` (iOS sim) · `http://<IP-LAN>:3403` (thiết bị thật).
  - **Sau (BE dev):** `http://lilog1.lab.liberico.com.vn` — **dùng chung cho cả emulator/simulator/thiết bị thật** (không còn cần IP LAN/10.0.2.2). *(Thiết bị thật phải vào được mạng/VPN lab của Liberico.)*
- Nếu có nhiều flavor/biến môi trường (dev/staging/prod), đặt URL này vào **flavor dev** và build đúng flavor khi test.

### 2.2 Android — CHO PHÉP cleartext HTTP cho domain lab
> Server lab chạy HTTP nên Android (mặc định chặn cleartext từ API 28+) **phải được nới** cho domain này, nếu không mọi request sẽ bị chặn.
- **Cách khuyến nghị (scoped — chỉ mở đúng domain lab, an toàn hơn `usesCleartextTraffic` toàn cục):** `res/xml/network_security_config.xml`:
  ```xml
  <network-security-config>
    <domain-config cleartextTrafficPermitted="true">
      <domain includeSubdomains="true">lilog1.lab.liberico.com.vn</domain>
    </domain-config>
  </network-security-config>
  ```
  Khai báo trong `AndroidManifest.xml`: `<application ... android:networkSecurityConfig="@xml/network_security_config">`.
- Hoặc nhanh (kém an toàn hơn): `android:usesCleartextTraffic="true"` trong `<application>`.
- ⚠️ **Chỉ áp cho flavor/manifest dev** (gắn FIX-APP-3 / C6). Bản **release/production phải dùng HTTPS** — không ship cleartext.

### 2.3 iOS — thêm ngoại lệ ATS cho domain lab
> ATS mặc định chặn HTTP. Phải thêm ngoại lệ cho domain lab trong `Info.plist`:
```xml
<key>NSAppTransportSecurity</key>
<dict>
  <key>NSExceptionDomains</key>
  <dict>
    <key>lilog1.lab.liberico.com.vn</key>
    <dict>
      <key>NSExceptionAllowsInsecureHTTPLoads</key><true/>
      <key>NSIncludesSubdomains</key><true/>
    </dict>
  </dict>
</dict>
```
- Ưu tiên ngoại lệ **theo domain** như trên thay vì `NSAllowsArbitraryLoads=true` (mở toàn cục). Chỉ dùng cho build dev; release dùng HTTPS.

### 2.4 Những thứ KHÔNG đổi
- Toàn bộ **path endpoint, tên model/method, shape request/response** giữ nguyên — chỉ đổi host.
- Cơ chế **JWT (auto-refresh)**, **outbox/`client_uuid`** (idempotency), **`@file`/`@ref`** khi upload: giữ nguyên.
- **Goong Maptiles key**: là cấu hình riêng trong AppConfig, **không liên quan** việc đổi base URL — giữ key hiện có.

---

## 3. Endpoint DMS chính (để đối chiếu sau khi đổi URL)

> Shape đầy đủ từng field: xem `REVIEW_BE.md` §2 (BE là nguồn sự thật). Tóm tắt các endpoint pilot:

| Endpoint | Method |
|---|---|
| `bt.saleman/checkin`, `bt.saleman/checkin_history` | POST `/api/v1/...` |
| `bt.saleman/today_route`, `bt.saleman/routes` | POST |
| `bt.saleman/kpi_report` *(k1..k5 là OBJECT, đọc `.pct/.actual/.target`)* | POST |
| `bt.saleman/create_customer`, `bt.saleman/customers` | POST |
| `bt.saleman/preview`, `bt.saleman/create_order` *(đơn offline: header **`Idempotency-Key`** 8–128 ký tự `[A-Za-z0-9_.:-]`)* | POST |
| `bt.saleman/attendance_check_in|_check_out|_leave` | POST |
| `rt.visit/open|save_step|close|list` *(open ép ảnh QD-09 + bridge sang bt_saleman_checkin)* | POST |
| `rt.track/push` | POST |
| `rt.mobile/upload` | POST `/admin/route/mobile/upload` (multipart) |

> ⚠️ Lệch shape cần chú ý: `bt.saleman/routes.id` là **string** `"<uid>-<dow>"` (không phải số); `kpi_report.kN` là **object**; filter nhóm KH của `customers` truyền qua `domains`.

---

## 4. Tiền đề trước khi đổi (QUAN TRỌNG)

> Server `lilog1.lab.liberico.com.vn` phải đang chạy **đúng nhánh `dev` đã merge DMS** + **đã nạp module `route`** thì APP mới gọi được tính năng đi tuyến.

- [ ] Nhánh `dev` (đã merge DMS) **đã được deploy** lên `lilog1.lab.liberico.com.vn` (BE).
- [ ] (BE) Config server có **`'route'` và `'api'` trong mảng `modules`** + đã restart (nếu thiếu → endpoint `bt.saleman/*`, `rt.*` trả lỗi "model/method not found").
- [ ] (BE) DB server đã chạy migration DMS (`bt_saleman_*`, `rt_*`, tới `..007`).
- [ ] (BE) Tài khoản test đã được cấp quyền **`rt_view`** (xem) / **`rt_mobile`** (App CVKD) trong Users & Roles.
- [ ] (BE) settings cần thiết: `route.checkin_photo_*`, `route.required_steps`, Goong key, target KPI `bt.saleman.kpi_*` (nếu test KPI %).

---

## 5. Checklist verify sau khi đổi URL

Chạy trên emulator/thiết bị sau khi build flavor dev:

1. [ ] **Login** bằng tài khoản test → nhận JWT, vào được app.
2. [ ] **Tab Hôm nay** (`bt.saleman/today_route`) → load danh sách KH (tier/sequence/checkin_today).
3. [ ] **Check-in qua visit_flow** (QD-16): mở luồng → bước check-in **bắt buộc ảnh camera** → `open` thành công (BE không từ chối); thử ảnh cũ/thiếu ảnh → bị từ chối đúng.
4. [ ] **Upload ảnh** (`/admin/route/mobile/upload`) trả `file_id` + `url` (url sẽ là **http://** theo giao thức server).
5. [ ] **Tạo KH** (`create_customer`) → hiện ngay; **Tạo đơn** (`preview` → `create_order` kèm `Idempotency-Key`).
6. [ ] **KPI** (`kpi_report`) → 5 card K1–K5 + total_score + verdict.
7. [ ] **Chấm công ca** (`attendance_check_in/out`) + **offline/outbox**: bật airplane mode → thao tác → bật mạng → đồng bộ, **gửi trùng `client_uuid` không nhân đôi**.
8. [ ] Ảnh/tài nguyên load được qua **HTTP** (đã bật cleartext cho domain lab ở 2.2/2.3 — không bị chặn).

---

## 6. Rollback
- Đổi base URL về giá trị BE local cũ (http local) trong AppConfig flavor dev → build lại. Không ảnh hưởng dữ liệu.

---

## 7. Liên hệ / phụ thuộc
- Shape API chuẩn: `lilog1-prod/docs/dms-plan/REVIEW_BE.md` §2.
- Nếu endpoint DMS trả lỗi "model/method not found" sau khi đổi URL ⇒ **server dev CHƯA deploy nhánh dev** → báo BE deploy lại (mục 4).

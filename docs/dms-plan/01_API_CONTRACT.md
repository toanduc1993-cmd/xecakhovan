# DMS – Hợp đồng API dùng chung (App ⇄ BE)

> **Đây là nguồn sự thật về interface giữa App và BE.** Mọi thay đổi shape phải cập nhật ở đây + báo phía còn lại. App build mock theo file này khi BE chưa xong.

## 0. Quy ước chung

- **Base URL:** `https://<host>/api/v1` (đã có sẵn 3 môi trường trong `AppConfig`).
- **Method:** tất cả là `POST`.
- **Auth:** Header `Authorization: Bearer <jwt>`. Dùng lại `/login`, `/refresh-token` hiện có.
- **Body:** JSON. Theo cơ chế Lilog `:model/:method`, body thường là **mảng tham số** `[arg1, arg2, ...]` truyền vào method của model (xem ví dụ `bt.saleman` trong `btnet-saleman/docs/api_documentation.md`).
- **Response (v1 legacy envelope):**
  ```json
  { "ok": true, "message": "Thành công!", "result": <payload> }
  ```
  Lỗi: `{ "ok": false, "message": "<mô tả>" }` (HTTP 200 cho execute theo adapter v1).
- **Thời gian:** ISO-8601 UTC (`2026-06-01T08:30:00.000Z`).
- **Toạ độ:** `lat`, `lng` kiểu số thực (khớp `res.address.lat/lng`).
- **Ảnh:** App upload ảnh qua endpoint upload hiện có → nhận `file_id`/URL → gửi kèm trong payload (KHÔNG nhồi base64 vào JSON nghiệp vụ). Xem mục 7.

### Enum dùng chung

| Enum | Giá trị |
|---|---|
| `visit_status` | `0` mở · `1` đang thực hiện · `2` hoàn tất · `9` huỷ |
| `visit_step` | `checkin` · `stock_check` · `display_photo` · `note` · `order` · `checkout` · `sync` |
| `freq` (tần suất) | `F1`=1 · `F2`=2 · `F4`=4 · `F8`=8 lần/tháng |
| `weekday` | Lưu nội bộ (`rt_route.visit_weekdays`, `rt_route_line.weekdays`): `2..8` (2=T2 … 8=CN), `0`/`[]` = không chỉ định. **Payload `route_lines.weekdays` sync xuống App = `1..7` iso đã quy đổi** (1=T2 … 7=CN), `[]` = mọi ngày; App không đổi |
| `attendance_type` | `shift` (ca) · `leave` (nghỉ) |
| `approval_status` | `0` chờ · `1` duyệt · `2` từ chối |
| `offroute_order_policy` | `allow` · `deny` (theo cấu hình) |
| `alert_type` | `no_checkin` · `wrong_route` · `idle` · `out_of_zone` |

---

## 1. Đồng bộ (Sync) — `rt.mobile`

### 1.1. `rt.mobile/sync_bootstrap`
Tải gói dữ liệu đầy đủ về máy lần đầu (sau đăng nhập).
- **Body:** `[{ "device": "<id>" }]`
- **Result:**
  ```json
  {
    "server_time": "2026-06-01T08:00:00.000Z",
    "sync_token": "<opaque cursor>",
    "rules": { "checkin_radius_m": 100, "allow_offline_order": true,
               "required_steps": ["checkin","stock_check","display_photo","checkout"],
               "min_minutes_at_point": 3, "max_minutes_at_point": 30,
               "offroute_order_policy": "deny", "offroute_need_approval": true,
               "checkin_photo_required": true, "checkin_photo_max_age_sec": 180, "checkin_camera_only": true,
               "goong_enabled": true,
               "goong_maptiles_key": "<KEY_MAPTILES_GOONG>",
               "goong_style_url": "https://tiles.goong.io/assets/goong_map_web.json?api_key=<KEY_MAPTILES_GOONG>" },
    "routes": [ { "id": 12, "code": "T-HN-01", "name": "Tuyến Cầu Giấy", "area": "Hà Nội" } ],
    "route_lines": [ { "id": 101, "route": 12, "customer": 115, "freq": "F4",
                       "weekdays": [1,3], "sequence": 1 } ],   // payload App: 1..7 iso ĐÃ quy đổi (T2, T4) — DB lưu [2,4]
    "customers": [ { "id": 115, "code": "KH100014", "name": "Yến Linh",
                     "contact_number": "0978347010", "address_text": "...",
                     "lat": 21.0376, "lng": 105.7825, "groups": ["VINmart"] } ],
    "products": [ { "id": 992, "code": "DAUAN1", "name": "Dầu ăn", "list_price": 123,
                    "units": [ ... ] } ],
    "surveys": [ { "id": 3, "name": "Khảo sát trưng bày", "fields": [ ... ] } ]
  }
  ```
> **Bản đồ Goong (D6):** `rules.goong_maptiles_key` là **Maptiles key** (render tile phía client — KHÔNG phải REST `api_key`), lấy từ Cấu hình Admin (`goong.maptiles_key`). `goong_style_url` tuỳ chọn (App tự dựng được nếu thiếu). Field này có ở **cả `sync_bootstrap` và `sync_delta`** (trong `changed.rules`) để đổi key không cần đăng nhập lại. Đặt trong `rules` (App đọc cả top-level lẫn `rules`).

### 1.2. `rt.mobile/sync_delta`
Lấy thay đổi kể từ `sync_token` (gọi định kỳ/khi có mạng).
- **Body:** `[{ "sync_token": "<cursor cũ>" }]`
- **Result:**
  ```json
  { "server_time": "...", "sync_token": "<cursor mới>",
    "changed": { "routes": [...], "route_lines": [...], "customers": [...],
                 "products": [...], "surveys": [...], "rules": {...} },
    "deleted": { "route_lines": [55], "customers": [] },
    "approvals": [ { "kind": "offroute", "ref_id": 9, "status": 1 },
                   { "kind": "customer_draft", "ref_id": 4, "status": 2, "reason": "Thiếu ĐKKD" } ] }
  ```
> `approvals` để App cập nhật trạng thái duyệt các yêu cầu đã gửi.
>
> **Ghi chú hiện thực BE (E-BE-3, shape không đổi):**
> - `sync_token` = ISO của `max(updated_at)` trên các record trả về; không lùi trước con trỏ cũ App gửi lên.
> - `changed.route_lines` bao gồm cả dòng `active=false` (xoá mềm) → App ẩn/bỏ điểm đó.
> - `deleted.route_lines` lấy từ nhật ký xoá cứng (`rt_tombstone`, ghi khi admin xoá dòng tuyến), lọc theo tuyến của sale. `deleted.customers` hiện để rỗng (KH master thuộc warehouse core, ngoài phạm vi GĐ1).
> - `changed.rules` luôn kèm rules hiện hành (App có thể bỏ qua nếu không đổi).
> - Toàn bộ dữ liệu lọc theo sale đang đăng nhập (qua `rt.route.assignment`).

---

## 2. Lịch đi tuyến hôm nay — `rt.mobile`

### 2.1. `rt.mobile/today_route`
- **Body:** `[{ "date": "2026-06-01" }]`
- **Result:** danh sách điểm cần thăm trong ngày, đã sắp thứ tự:
  ```json
  { "date": "2026-06-01",
    "points": [ { "route_line": 101, "customer": 115, "sequence": 1, "freq": "F4",
                  "lat": 21.0376, "lng": 105.7825, "address_text": "...",
                  "visited": false, "last_visit_at": "2026-05-20T...", "distance_m": 1200 } ],
    "optimized": true, "total_distance_m": 18500 }
  ```

### 2.2. `rt.mobile/day_briefing`
- **Body:** `[{ "date": "2026-06-01" }]`
- **Result:** `{ "kpi_target": { "revenue": 5000000, "visits": 12, "coverage_pct": 80 }, "promotions": [...], "announcements": [ { "title": "...", "body": "..." } ] }`

---

## 3. Chấm công GPS — `rt.attendance`

### 3.1. `rt.attendance/check_in`
- **Body:** `[{ "client_uuid": "<uuid>", "lat": .., "lng": .., "photo_id": "<file>", "at": "ISO", "device": "<id>" }]`
- **Result:** `{ "id": 88, "shift_open": true }`

### 3.2. `rt.attendance/check_out`
- **Body:** `[{ "client_uuid": "<uuid>", "lat": .., "lng": .., "photo_id": "<file>", "at": "ISO" }]`
- **Result:** `{ "id": 88, "shift_open": false, "worked_minutes": 480 }`

### 3.3. `rt.attendance/leave`
- **Body:** `[{ "client_uuid": "<uuid>", "type": "annual|sick|other", "from": "ISO", "to": "ISO", "reason": "..." }]`
- **Result:** `{ "id": 90, "status": 0 }` (chờ duyệt)

---

## 4. Quy trình viếng thăm 7 bước — `rt.visit`

### 4.1. `rt.visit/open`
Mở viếng thăm tại điểm bán (bước check-in). **Server kiểm bán kính.**
- **Body:** `[{ "client_uuid": "<uuid>", "customer": 115, "route_line": 101,
               "lat": .., "lng": .., "photo_id": "<file>", "at": "ISO", "is_offroute": false }]`
- **Result:**
  ```json
  { "id": 501, "status": 1, "in_radius": true, "distance_m": 35,
    "required_steps": ["checkin","stock_check","display_photo","checkout"] }
  ```
- **Lỗi bán kính:** nếu `in_radius=false` và cấu hình bắt buộc → `{ "ok": false, "message": "Ngoài bán kính cho phép (35m > 100m)" }` (App xử lý theo rule).
- **77 (11/09/2026):** `open` **tự ghi bước `checkin`** trên server (payload `{saved_at, source:"open"}`, `photos:[photo_id]`). App vẫn có thể gửi `save_step(checkin)` sau đó — BE upsert, không lỗi. Retry `open` cùng `client_uuid` không tạo step trùng.

### 4.2. `rt.visit/save_step`
Lưu dữ liệu một bước. Gọi nhiều lần. **Idempotent theo `(visit, step)`** (77): bước đã có → cập nhật payload/photo_ids, trả `{ok:true}`; App gửi lại bước khi mất mạng an toàn.
- **Body:** `[{ "visit": 501, "step": "stock_check", "payload": { ... }, "photo_ids": ["..."] }]`
- **Payload theo bước:**
  - `stock_check`: `{ "items": [ { "product": 992, "qty": 5, "unit": 1 } ] }`
  - `display_photo`: `{ "note": "..." }` + `photo_ids`
  - `note`: `{ "text": "...", "competitor_price": [ { "product": "...", "price": 1000 } ] }`
  - `order`: `{ "order_client_uuid": "<uuid đơn>" }` (đơn tạo qua mục 6)
- **Result:** `{ "ok": true }`

### 4.3. `rt.visit/close`
- **Body:** `[{ "visit": 501, "lat": .., "lng": .., "at": "ISO" }]`
- **Result:** `{ "id": 501, "status": 2, "duration_minutes": 12 }`
- **78 (24/09/2026):** bước `checkout` **chính là close** → App **không cần** gửi `save_step(checkout)` trước `close` (vẫn chấp nhận nếu gửi, upsert). `close` tự ghi step `checkout` (`payload {saved_at, source:"close"}`).
- **77 (11/09/2026):** bước `checkin` coi là **đã đạt** khi lượt đã mở hợp lệ (IN_PROGRESS, có ảnh check-in / `checkin_at`) — không cần bản ghi step riêng. Thiếu bước khác → lỗi máy-đọc:
  `{ "ok": false, "message": "Thiếu bước bắt buộc: stock_check", "error_code": "missing_steps", "missing_steps": ["stock_check"] }` (`message` giữ nguyên cho App cũ).

### 4.4. `rt.visit/list`
- **Body:** `[{ "date": "2026-06-01" }]` → lịch sử viếng thăm trong ngày.

---

## 5. Khách hàng — `rt.mobile`

### 5.1. `rt.mobile/customer_360`
- **Body:** `[{ "customer": 115 }]`
- **Result:** `{ "customer": {...}, "orders": [...], "debt": { "total_receivable": 0 }, "notes": [...], "last_visits": [...] }`

### 5.2. `rt.mobile/customer_draft_create`  (phát triển KH mới — chờ duyệt)
- **Body:** `[{ "client_uuid": "<uuid>", "name": "...", "contact_number": "...",
               "address_text": "...", "lat": .., "lng": ..,
               "signboard_photo_id": "<file>", "license_photo_id": "<file>",
               "license_data": { ... } }]`
  > `license_data` để trống ở GĐ đầu; sẽ do AI bóc tách (Epic E-AI-1) điền sau.
- **Result:** `{ "id": 4, "status": 0 }`

### 5.3. `rt.mobile/customer_request_edit`
- **Body:** `[{ "customer": 115, "changes": { "contact_number": "..." }, "client_uuid": "<uuid>" }]`
- **Result:** `{ "id": 7, "status": 0 }`

---

## 6. Đơn hàng (tái dùng `bt.saleman`, bổ sung offline)

Giữ nguyên `bt.saleman/preview` và `bt.saleman/create_order` (xem `api_documentation.md`). **Bổ sung:**
- Mọi `create_order` từ App đính kèm header `Idempotency-Key: <client_uuid>` (BE đã hỗ trợ idempotency-key) để đơn tạo offline đẩy lên không bị trùng.
- Khi đơn thuộc một viếng thăm: sau khi tạo đơn thành công, App gọi `rt.visit/save_step` step=`order` với `order_client_uuid`.
- **Tồn kho khi offline:** App dùng tồn snapshot từ bootstrap; BE vẫn kiểm `check_product_availability` lúc nhận đơn, trả cảnh báo nếu lệch.

> **Xác nhận hiện thực (E-BE-7.1):** idempotency cho `create_order` được bảo đảm bởi **hạ tầng `Idempotency-Key` sẵn có của module `api`** (middleware bao `/api/v1/:model/:method`, cache theo `(scope, user, key)` 24h; gửi lại cùng key + cùng body → trả kết quả cũ, khác body → 409). App đặt `Idempotency-Key = <client_uuid>` của đơn. KHÔNG cần code mới ở module `route`; logic kiểm tồn/cảnh báo nằm trong `bt.saleman/create_order` (module btnet) — không sửa chéo trong phạm vi DMS.

---

## 7. Upload ảnh — `rt.mobile/upload` (endpoint riêng)

> Quyết định: dùng **endpoint riêng** cho ảnh hiện trường (không dùng upload chung của Lilog), để nén ảnh + gắn metadata + kiểm soát băng thông 3G/4G.

- **Endpoint:** `POST /admin/route/mobile/upload` · `Content-Type: multipart/form-data` · Auth Bearer (JWT).
  > **⚠ Đổi path (E-BE-4.7):** path gốc `/api/v1/rt.mobile/upload` KHÔNG dùng được vì `/api/v1/:model/:method` (module `api`) chỉ nhận JSON. Endpoint multipart được đăng ký trong module `route` nên path là `/admin/route/mobile/upload` (vẫn xác thực JWT Bearer như API). App cập nhật base path cho riêng upload.
- **Form fields:**
  - `file` (binary, bắt buộc) — ảnh JPEG/PNG.
  - `context` — `selfie` | `display` | `signboard` | `license` | `note`.
  - `ref` (tuỳ chọn) — `client_uuid` của visit/attendance/customer_draft liên quan.
- **Giới hạn:** ≤ **5 MB**/ảnh; định dạng `jpg/jpeg/png`; BE tự nén/resize cạnh dài ≤ 1600px (jimp, xuất JPEG). App cũng nên nén trước khi gửi.
- **Result (envelope v1 `{ok,message,result}`):**
  ```json
  { "file_id": "rt/2026/06/abc123.jpg", "url": "https://<host>/rt/2026/06/abc123.jpg",
    "width": 1600, "height": 1200, "bytes": 240512, "context": "display", "ref": "<client_uuid>" }
  ```
- **Cách dùng:** lấy `file_id` rồi điền vào payload nghiệp vụ (`photo_id`, `signboard_photo_id`, `license_photo_id`, `photo_ids[]`).
- **Offline:** ảnh lưu local trước, vào `outbox` với type=`upload`; khi có mạng upload trước → nhận `file_id` → mới gửi payload nghiệp vụ kèm `file_id` (giữ đúng thứ tự outbox).

---

## 8. Đi ngoại tuyến — `rt.offroute`

### 8.1. `rt.offroute/request`
- **Body:** `[{ "client_uuid": "<uuid>", "customer": 115, "lat": .., "lng": .., "reason": "..." }]`
- **Result:** `{ "id": 9, "status": 0, "order_allowed": false }` (`order_allowed` theo `offroute_order_policy`)
- Trạng thái duyệt trả về App qua `sync_delta.approvals`.

---

## 9. Khảo sát động — `rt.survey`

### 9.1. `rt.survey/forms`
- **Body:** `[{}]` → danh sách form đang hiệu lực + schema field.
- **Field schema:** `{ "key": "shelf_share", "label": "Tỉ lệ chiếm kệ", "type": "number|text|select|photo|bool", "options": [...], "required": true }`

### 9.2. `rt.survey/submit`
- **Body:** `[{ "client_uuid": "<uuid>", "form": 3, "visit": 501, "customer": 115,
               "answers": { "shelf_share": 40 }, "photo_ids": ["..."],
               "market_stock": [ { "product": 992, "qty": 10 } ],
               "competitor": [ { "name": "...", "price": 1000 } ] }]`
- **Result:** `{ "id": 220, "status": 0 }`

---

## 10. Giám sát & KPI

### 10.1. `rt.track/push` (App → BE, batch vị trí nền)
- **Body:** `[{ "points": [ { "lat": .., "lng": .., "at": "ISO", "acc": 12, "speed": 3 } ] }]`
- **Result:** `{ "accepted": 20 }`
- Gửi theo batch (vd mỗi 1–2 phút hoặc khi đủ N điểm) để tiết kiệm pin/băng thông.

### 10.2. `rt.mobile/daily_kpi` (báo cáo cá nhân cuối ngày)
- **Body:** `[{ "date": "2026-06-01" }]`
- **Result:** `{ "revenue": .., "visits": .., "orders": .., "coverage_pct": ..,
              "target": { "revenue": .., "visits": .. }, "track_distance_m": .. }`

---

## 11. Quy ước offline & idempotency (BẮT BUỘC)

- Mọi thao tác ghi từ hiện trường mang `client_uuid` (UUID v4 sinh tại App).
- BE coi `client_uuid` là khoá idempotency: nếu nhận lại cùng `client_uuid` → trả kết quả cũ, không tạo bản ghi mới.
- App lưu mapping `client_uuid → server_id` sau khi đồng bộ thành công; lần sau không gửi lại.
- Thứ tự outbox: `attendance.check_in → visit.open → save_step(*) → order → visit.close`. Đồng bộ giữ đúng thứ tự phụ thuộc.

---

## 12. Bảng tổng hợp endpoint (checklist build)

| # | Endpoint | BE task | App task |
|---|---|---|---|
| 1 | `rt.mobile/sync_bootstrap` | T-BE-3.1 | T-APP-2.2 |
| 2 | `rt.mobile/sync_delta` | T-BE-3.2 | T-APP-2.3 |
| 3 | `rt.mobile/today_route` | T-BE-4.1 | T-APP-3.1 |
| 4 | `rt.mobile/day_briefing` | T-BE-4.2 | T-APP-3.2 |
| 5 | `rt.attendance/check_in` · `check_out` · `leave` | T-BE-4.3 | T-APP-4.1 |
| 6 | `rt.visit/open` · `save_step` · `close` · `list` | T-BE-4.4 | T-APP-5.x |
| 7 | `rt.mobile/customer_360` | T-BE-4.5 | T-APP-8.1 |
| 8 | `rt.mobile/customer_draft_create` · `customer_request_edit` | T-BE-8.3 | T-APP-8.2 |
| 9 | `bt.saleman/preview` · `create_order` (+idempotency) | T-BE-7.1 | T-APP-6.x |
| 9b | `POST /admin/route/mobile/upload` (ảnh, multipart, JWT — path đổi, xem §7) | T-BE-4.7 | T-APP-4.2 |
| 10 | `rt.offroute/request` | T-BE-8.2 | T-APP-8.3 |
| 11 | `rt.survey/forms` · `submit` | T-BE-4.6 | T-APP-7.x |
| 12 | `rt.track/push` | T-BE-6.1 | T-APP-4.3 |
| 13 | `rt.mobile/daily_kpi` | T-BE-7.2 | T-APP-9.1 |

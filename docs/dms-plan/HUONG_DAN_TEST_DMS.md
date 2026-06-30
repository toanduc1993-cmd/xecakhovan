% HƯỚNG DẪN TEST TÍNH NĂNG ĐI TUYẾN (DMS) — BACKEND LILOG
% Module `route` (rt.*) · Nhánh `DMS`
% Cập nhật: 02/06/2026

# 1. Tổng quan

Tài liệu hướng dẫn kiểm thử phần **Backend** của tính năng "Đi tuyến" (DMS) trên hệ thống Lilog.

- **Module:** `modules/route/` · id `route` · namespace model `rt.*`
- **Web Admin:** prefix `/admin/route` · **API cho App:** `POST /api/v1/:model/:method`
- **Phạm vi đã xây (E-BE-1 → E-BE-9):** mô hình dữ liệu, đồng bộ (sync), API vận hành cho App
  (chấm công, viếng thăm 7 bước, KH, khảo sát, ngoại tuyến, KPI, upload ảnh), web admin phân tuyến,
  tối ưu lộ trình (Goong), giám sát real-time, báo cáo.
- **Chưa làm (pending):** E-BE-10 (import dữ liệu lịch sử DMS) và E-AI-1 (voice/SKU/ĐKKD).

---

# 2. Chạy server local

## 2.1. Yêu cầu môi trường (đã có sẵn trên máy dev này)

- **PostgreSQL** đang chạy, có DB `lilog_dev` (đã được nạp schema + bảng `rt_*`).
- **Redis** đang chạy (cổng 6379).
- **Node.js 22**, đã `npm install` (đã cài, trừ `aspose.cells.node` — xem mục 8).

## 2.2. Cấu hình

File `config/dev.js` đã được tạo sẵn (trỏ tới `lilog_dev` + Redis, danh sách module gồm `route`).
*File này nằm trong `.gitignore` — không commit, chỉ dùng cho máy dev.*

## 2.3. Khởi động

```bash
cd lilog1-prod
npm run dev          # hoặc: SA_CONFIG=dev node app.js
```

Server chạy ở **http://localhost:3403**. Kiểm tra sống:

```bash
curl http://localhost:3403/health
# → {"status":"ok","db":"ok","redis":"ok",...}
```

> **Lưu ý:** mở `http://localhost:3403/` (gốc) sẽ báo **404 "Not Found: /"** — đây là BÌNH THƯỜNG
> vì cấu hình dev tối thiểu không nạp module trang chủ. Các điểm vào hợp lệ:
> - **Đăng nhập Web Admin:** `http://localhost:3403/system/login` (đăng nhập xong vào menu "Quản lý đi tuyến").
> - **API cho App:** `http://localhost:3403/api/v1/...` (dùng curl/Postman + JWT, không mở bằng trình duyệt).
> - **Health:** `http://localhost:3403/health`.

> Bảng `rt_*` được tạo bằng `npm run migrate` (đã chạy). Quy tắc đi tuyến (`route.*`) tự ghi vào
> `res_setting` khi khởi động.

---

# 3. Tài khoản & dữ liệu test (đã seed sẵn)

| Mục | Giá trị |
|---|---|
| **Tài khoản** | `dmstest` / mật khẩu `dmstest123` (admin — bỏ qua kiểm quyền, test được mọi endpoint) |
| **Tuyến** | `DMS-TEST-01` — "Tuyến Cầu Giấy (test)" (route_id = 1) |
| **Điểm bán** | `DMS-TEST-KH` — "Tạp hoá DMS Test" (customer_id = 2), toạ độ **21.0376, 105.7825** |
| **Phân công** | `dmstest` được gán vào `DMS-TEST-01`, tần suất F4, mọi ngày trong tuần |

> Tài khoản thật của Sale (không phải admin) cần được gán quyền **`rt_mobile`** mới gọi được API App.

---

# 4. Lấy JWT token

```bash
curl -X POST http://localhost:3403/api/v1/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"dmstest","password":"dmstest123"}'
# → {"token":"<JWT>","exp":...,"refreshToken":null}
```

Mọi request sau đó gắn header: `Authorization: Bearer <JWT>`.

**Quy ước chung:**

- Tất cả là `POST`. Body là **mảng tham số** `[{...}]`.
- Response thành công: `{ "ok": true, "message": "Thành công!", "result": <payload> }`
- Response lỗi: `{ "ok": false, "message": "<mô tả>" }` (HTTP 200).
- **Idempotency:** thao tác ghi gửi header `Idempotency-Key: <client_uuid>` + `client_uuid` trong body
  → gửi lại trả kết quả cũ, không tạo trùng.

---

# 5. Danh mục API (App)

## 5.1. Đồng bộ — `rt.mobile`

| Endpoint | Body | Kết quả |
|---|---|---|
| `rt.mobile/sync_bootstrap` | `[{"device":"dev1"}]` | `{server_time, sync_token, rules, routes, route_lines, customers, products, surveys}` |
| `rt.mobile/sync_delta` | `[{"sync_token":"<ISO>"}]` | `{server_time, sync_token, changed, deleted, approvals}` |

## 5.2. Lịch ngày — `rt.mobile`

| Endpoint | Body | Kết quả |
|---|---|---|
| `rt.mobile/today_route` | `[{"date":"2026-06-02","lat":..,"lng":..}]` | `{date, points:[{route_line,customer,sequence,freq,lat,lng,visited,last_visit_at,distance_m}], optimized, total_distance_m}` |
| `rt.mobile/day_briefing` | `[{"date":"2026-06-02"}]` | `{kpi_target:{revenue,visits,coverage_pct}, promotions, announcements}` |

## 5.3. Chấm công — `rt.attendance` (idempotent theo `client_uuid`)

| Endpoint | Body | Kết quả |
|---|---|---|
| `rt.attendance/check_in` | `[{"client_uuid","lat","lng","photo_id","at","device"}]` | `{id, shift_open:true}` |
| `rt.attendance/check_out` | `[{"client_uuid","lat","lng","photo_id","at"}]` | `{id, shift_open:false, worked_minutes}` |
| `rt.attendance/leave` | `[{"client_uuid","type","from","to","reason"}]` | `{id, status:0}` |

## 5.4. Viếng thăm 7 bước — `rt.visit` (server kiểm bán kính)

| Endpoint | Body | Kết quả |
|---|---|---|
| `rt.visit/open` | `[{"client_uuid","customer","route_line","lat","lng","photo_id","at","is_offroute"}]` | `{id,status:1,in_radius,distance_m,required_steps}` · ngoài bán kính (không offroute) → `{ok:false,message:"Ngoài bán kính…"}` |
| `rt.visit/save_step` | `[{"visit","step","payload","photo_ids"}]` | `{ok:true}` (step ∈ checkin/stock_check/display_photo/note/order/checkout/sync) |
| `rt.visit/close` | `[{"visit","lat","lng","at"}]` | `{id,status:2,duration_minutes}` · thiếu bước bắt buộc → lỗi |
| `rt.visit/list` | `[{"date":"2026-06-02"}]` | danh sách viếng thăm trong ngày của chính sale |

## 5.5. Khách hàng — `rt.mobile`

| Endpoint | Body | Kết quả |
|---|---|---|
| `rt.mobile/customer_360` | `[{"customer":2}]` | `{customer, orders, debt:{total_receivable}, notes, last_visits}` |
| `rt.mobile/customer_draft_create` | `[{"client_uuid","name","contact_number","address_text","lat","lng","signboard_photo_id","license_photo_id","license_data"}]` | `{id,status:0}` |
| `rt.mobile/customer_request_edit` | `[{"customer","changes":{...},"client_uuid"}]` | `{id,status:0}` |

## 5.6. Khảo sát — `rt.survey`

| Endpoint | Body | Kết quả |
|---|---|---|
| `rt.survey/forms` | `[{}]` | danh sách form active + schema field |
| `rt.survey/submit` | `[{"client_uuid","form","visit","customer","answers","photo_ids","market_stock","competitor"}]` | `{id,status:0}` |

## 5.7. Ngoại tuyến — `rt.offroute`

| Endpoint | Body | Kết quả |
|---|---|---|
| `rt.offroute/request` | `[{"client_uuid","customer","lat","lng","reason"}]` | `{id,status:0,order_allowed}` (`order_allowed` theo cấu hình) |

## 5.8. Giám sát & KPI

| Endpoint | Body | Kết quả |
|---|---|---|
| `rt.track/push` | `[{"points":[{"lat","lng","at","acc","speed"}]}]` | `{accepted:<n>}` |
| `rt.mobile/daily_kpi` | `[{"date":"2026-06-02"}]` | `{revenue,visits,orders,coverage_pct,target:{revenue,visits},track_distance_m}` |

## 5.9. Upload ảnh — endpoint RIÊNG (multipart)

> **Lưu ý đổi path:** KHÔNG phải `/api/v1/rt.mobile/upload` mà là **`/admin/route/mobile/upload`**
> (vì `/api/v1/:model/:method` chỉ nhận JSON). Vẫn xác thực JWT Bearer.

```bash
curl -X POST http://localhost:3403/admin/route/mobile/upload \
  -H 'Authorization: Bearer <JWT>' \
  -F 'file=@anh.jpg;type=image/jpeg' -F 'context=display' -F 'ref=<client_uuid>'
# → {ok:true, result:{file_id,url,width,height,bytes,context,ref}}
```

- `context` ∈ `selfie|display|signboard|license|note`; ảnh `jpg/jpeg/png` ≤ 5MB; BE nén cạnh dài ≤ 1600px.
- Lấy `file_id` điền vào payload nghiệp vụ (`photo_id`, `signboard_photo_id`, `photo_ids[]`…).

---

# 6. Kịch bản test mẫu (đã chạy thật — pass)

Một ngày làm việc của Sale:

1. **Login** → lấy token.
2. **`sync_bootstrap`** → nhận 1 tuyến + 1 điểm bán + rules (radius=100).
3. **`today_route`** (date hôm nay) → 1 điểm (customer 2, lat 21.0376).
4. **`attendance/check_in`** (uuid `att-1`) → `{id, shift_open:true}`. Gửi lại cùng uuid → cùng id (idempotent).
5. **`visit/open`** tại `lat:21.0377,lng:105.7826` → `in_radius:true, distance_m:15`.
   - Thử toạ độ xa (`21.20,105.95`) → `{ok:false,"Ngoài bán kính cho phép (25059m > 100m)"}`.
6. **`visit/save_step`** lần lượt `checkin, stock_check, display_photo, checkout`.
7. **`visit/close`** → `{status:2, duration_minutes:15}`. (Nếu thiếu bước bắt buộc → lỗi "Thiếu bước…".)
8. **`upload`** ảnh trưng bày → `file_id` + `url`.
9. **`offroute/request`** → `{status:0, order_allowed:false}` (policy deny).
10. **`track/push`** batch GPS → `{accepted:n}`.
11. **`daily_kpi`** → `{visits:1, coverage_pct:100, …}`.
12. **`sync_delta`** với token cũ → thấy `changed.route_lines` + `approvals` (yêu cầu ngoại tuyến vừa gửi).

---

# 7. Web Admin (đăng nhập session tại **`/system/login`**, quyền tương ứng)

> Đăng nhập web tại `http://localhost:3403/system/login` (vd `dmstest`/`dmstest123`). Sau khi đăng nhập,
> truy cập các trang dưới đây hoặc dùng menu trái "Quản lý đi tuyến". Truy cập thẳng khi chưa đăng nhập
> sẽ tự chuyển về trang login.

| Trang | URL | Quyền |
|---|---|---|
| Tuyến viếng thăm (CRUD + sao chép) | `/admin/route/` | `rt_view`/`rt_manage` |
| Điểm bán trong tuyến (+ Import/Export Excel) | `/admin/route/lines` | `rt_view`/`rt_manage` |
| Phân công nhân sự | `/admin/route/assignments` | `rt_manage` |
| Phê duyệt (ngoại tuyến / KH mới) | `/admin/route/approvals` | `rt_approve` |
| Giám sát real-time (bản đồ Goong) | `/admin/route/monitor` | `rt_monitor` |
| Heatmap viếng thăm | `/admin/route/heatmap` | `rt_monitor` |
| Báo cáo (chấm công/viếng thăm/bán hàng) | `/admin/route/reports` | `rt_view` |
| Lịch sử thay đổi (audit) | `/admin/route/audit` | `rt_view` |

---

# 8. Giới hạn khi test LOCAL (không phải lỗi)

- **Excel Import/Export** (`/admin/route/lines` + báo cáo): gói `aspose.cells.node` chỉ chạy trên Linux.
  Trên máy dev (macOS) đang dùng **stub** → thao tác Excel sẽ báo lỗi rõ ràng, KHÔNG crash server.
  Logic mapping hàng↔record đã được unit-test.
- **Tối ưu lộ trình** (`rt.route/optimize`) và **bản đồ giám sát/heatmap**: cần **Goong** —
  bật `goong.enabled=true` và điền `goong.api_key` / `goong.maptiles_key` trong **Cấu hình Admin**
  (dùng chung key của module transport). Chưa có key thì optimize trả lỗi nhắc cấu hình.
- **Báo cáo "Nhập xuất tồn"**: GĐ1 trả rỗng (dữ liệu thuộc warehouse core, map ở E-BE-10).
- **Đơn hàng** (`bt.saleman/create_order`): thuộc module btnet, không nằm trong module `route`.

---

# 9. Khi phát hiện sai khác (mismatch)

Vui lòng báo theo mẫu để BE xử lý nhanh:

```
- Endpoint:        rt.<model>/<method>  (hoặc /admin/route/...)
- Body gửi:        [ ... ]
- Response thực tế: { ... }
- Kỳ vọng (theo contract §...): ...
```

Phân loại nhanh:

- **403 ở mọi endpoint** → tài khoản chưa có quyền `rt_mobile` (không phải lỗi API).
- **404 `/api/v1/rt.*`** → môi trường chưa nạp module `route` / chưa migrate.
- **Lệch shape/field** → BE sửa + cập nhật `01_API_CONTRACT.md` cùng commit.

> Hợp đồng API đầy đủ: `docs/dms-plan/01_API_CONTRACT.md`. Chỉ có **1 điểm lệch** đã thống nhất:
> path upload (`/admin/route/mobile/upload`).

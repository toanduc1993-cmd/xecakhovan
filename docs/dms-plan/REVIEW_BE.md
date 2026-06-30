# RÀ SOÁT BACKEND — Đi tuyến (DMS) đối chiếu Tài liệu hợp nhất v2.1

> Nhánh: **DMS** · Ngày rà: 04/06/2026 · Người rà: agent BE (review/audit)
> Nguồn chuẩn: `Tai_lieu_hop_nhat_Di_tuyen_DMS_v2.docx` (v2.1) + `06_REALIGN_PILOT.md` + `08_BE_DASHBOARD_TIMESHEET.md`
> Phương pháp: đọc code + chạy `npm test`/`npm run lint` (không suy đoán). Lỗi nhỏ sửa ngay; lệch shape/nghiệp vụ ghi báo cáo chờ Tech Lead.

---

## 1. Bảng tổng hợp Đạt / Lệch / Thiếu

| Mục | Trạng thái | Bằng chứng (file:dòng / test) | Hành động |
|---|---|---|---|
| **F1 · GPS Check-in** (QD-09) | **Đạt** | `modules/btnet/models/bt.saleman.js:399-441` (idempotent client_uuid `:404-409`; ép ảnh + tuổi ảnh `:413-421`; haversine `:457-470`); migration `migrations/1778000000001_bt-saleman-checkin.js` + `..005_bt-saleman-checkin-photo.js`; test `modules/btnet/test/test_saleman_checkin.js` | Giữ nguyên |
| **F1 · checkin_history** | **Đạt** | `bt.saleman.js:475-482` (limit mặc định 5, lọc theo saleman+customer) | Giữ nguyên |
| **F2 · today_route** | **Đạt** | `bt.saleman.js:305-348` (tier/last_order/checkin_today/order_today/sequence/total/visited); helper tier `lib/pilot.js:23-29` | Giữ nguyên |
| **F2 · routes** | **Đạt (lệch nhẹ shape)** | `bt.saleman.js:353-365` — trả thêm `day_of_week`, `id` dạng `"<uid>-<dow>"` (hợp đồng ghi `{id,name,customer_count}`) | Ghi đối chiếu §2 — App đọc thêm field, không phá vỡ |
| **F2 · bảng bt_saleman_route** | **Đạt** | model `bt.saleman.route.js`; migration `..002` (unique `saleman+customer+day` `:` addConstraint) | Giữ nguyên |
| **F3 · kpi_report K1–K5** | **Đạt (lệch shape: k1..k5 là object)** | `bt.saleman.js:91-189`; trọng số/verdict `lib/kpi.js`; test `modules/btnet/test/test_saleman_kpi*.js` | Ghi đối chiếu §2 — App đọc `kN.pct/actual/target` |
| **F3 · ASM xem CVKD khác** | **Đạt** | `bt.saleman.js:101-109` (chặn quyền nếu không admin/MANAGE) | Giữ nguyên |
| **F3 · target từ settings** | **Đạt** | `bt.saleman.js:112-114` đọc `bt.saleman.kpi_k1_target/k4_target/k5_target_wards` | Open item: cần giá trị target thực |
| **F4 · create_customer trực tiếp** | **Đạt** | `bt.saleman.js:371-390` (không duyệt; set `created_by_saleman`; chống trùng SĐT) | Giữ nguyên |
| **F4 · wh_customer mở rộng** | **Đạt** | migration `..003_wh-customer-pilot-fields.js` (`nhom_member`,`member_sub_type`,`created_by_saleman`) | Giữ nguyên |
| **F4 · customers + tier + filter** | **Đạt (filter nhóm qua domain chung)** | `bt.saleman.js:678-720` (gắn `tier`, `groups`; `nhom_member/member_sub_type` qua `fields:['*']`) | Filter N3/N4/Rượu truyền qua `domains` — xem §2 |
| **F5 · import-dms** | **Đạt (chờ điều kiện)** | `modules/btnet/scripts/import-dms.js` (dry-run mặc định `:48-49`; idempotent `:69-75`; đối soát 1743 `:81-83`); test `test_import_dms.js` | Open item: `dms_visit_group` + mapping `employee_id↔user` chưa có (`:36-46` ném lỗi rõ) |
| **F6 · rt.attendance + alias** | **Đạt** | `rt.attendance.js:79-148` (worked_minutes `:114`; idempotent client_uuid); alias `bt.saleman.js:55-57`; selfie qua `rt.mobile/upload` | Giữ nguyên |
| **F7 · rt.dashboard** | **Đạt (build, chờ nghiệm thu)** | `rt.dashboard.js` (summary 6 chỉ số ×2 kỳ + so kỳ trước `:64-84`; order_locations `:87-110`; staff_locations online≤15ph `:113-129`) | Open item: định nghĩa Doanh số/Doanh thu; Goong key |
| **F7 · rt.timesheet + Excel + Pug** | **Lệch (nhóm theo Kênh chưa nối)** | `rt.timesheet.js:54-92` dùng `r.department` nhưng `rt_attendance` KHÔNG có cột `department` → mọi NV rơi về "Mặc định"; Excel `controller.js:132-178` (aspose lazy); view `views/timesheet.pug` | Chờ Tech Lead: mapping `employee_id↔user` (QD-12) để group theo kênh `dms_employees`/`btd.dms.visits` |
| **F7 · rt.shift** | **Đạt** | model `rt.shift.js`; migration `..006_rt-shift.js` (seed "Ca hành chính" is_default) | Giữ nguyên |
| **F8 · rt.track/push** | **Đạt** | `rt.track.js:39-64` (batch, trả `{accepted}`); index `(saleman,at)` migration `..003`; `latest()` distinct_on | Giữ nguyên |
| **F9 · required_steps mặc định** | **Đã sửa** | trước: 4 bước (`lib/settings.js:8`); pilot yêu cầu `["checkin","checkout"]` (QD-16) | **Đã fix** — commit `dc742e38` |
| **F9 · rt.visit/close ép bước** | **Đạt** | `rt.visit.js:148-170` (chỉ ép bước trong `required_steps`; bước khác bỏ qua được) | Giữ nguyên |
| **F9 · BRIDGE rt.visit/open → bt_saleman_checkin** | **Đã bổ sung (PA-A)** | `rt.visit.js` `_bridge_checkin()` ghi `bt_saleman_checkin` (cùng `client_uuid`, `checkin_type`, `photo_id`, idempotent, best-effort); test `test_visit_attendance.js` "QD-16 bridge" | **Đã implement** (Tech Lead duyệt PA-A) — commit `9e132e92` |
| **F9 · QD-09 trong rt.visit/open** | **Đã bổ sung (PA-A)** | `rt.visit.js open()` gọi `assertCheckinPhoto` (validator chung `lib/checkin_photo.js`); migration `..007` thêm `photo_taken_at` vào `rt_visit`; test "QD-09: open thiếu ảnh → từ chối" | **Đã implement** — commit `9e132e92` |
| **F9 · sync_bootstrap.rules** | **Đạt** | `lib/sync.js:88-99` + `lib/settings.js:40-58` trả `required_steps`, `checkin_*`, `checkin_camera_only` | Sau fix, rules trả `["checkin","checkout"]` |
| **Chung · tên module "Quản lý đi tuyến"** | **Đạt** | `modules/route/index.js:22` `name:'Quản lý đi tuyến'`, id `route`, namespace `rt.*` | Giữ nguyên |
| **Chung · rt.mobile/upload (≤5MB, jimp)** | **Đạt** | `index.js:91-114` (multer 5MB, JWT trước session); nén jimp `rt.mobile.js`; `MAX_BYTES` `lib/upload.js` | Đã thêm context `'checkin'` (fix) |
| **Chung · idempotency API ghi** | **Đạt** | checkin/visit/attendance đều unique `client_uuid`; track ghi append | Giữ nguyên |
| **Chung · phân quyền rt_*** | **Đạt** | `permissions()` mỗi model; `index.js:158-174` nav theo `p.VIEW/MANAGE/MONITOR/APPROVE` | Giữ nguyên |
| **Chung · Giai đoạn 2 không lọt pilot** | **Đạt** | `rt.survey/offroute/alert/customer.draft` còn code nhưng không có lối vào pilot; App ẩn nav | Giữ nguyên |

**Tổng (sau khi Tech Lead duyệt PA-A):** Đạt **20** · Lệch **3** (F2 routes shape nhẹ, F3 kpi shape, F7 timesheet group-by-kênh) · Thiếu **0** · Đã bổ sung/sửa **4** (F9 bridge + F9 QD-09 trong visit theo PA-A; required_steps; upload context).

> **Quyết định Tech Lead (đợt 2):** (1) **F9 = PA-A** — bridge `rt.visit/open` ghi `bt_saleman_checkin` để giữ MỘT nguồn (đã implement). (2) Ép ảnh QD-09 dùng **validator chung** `lib/checkin_photo.js`. (3) F7 group-by-kênh **chờ mapping** `employee_id↔user` (không sửa code, giữ "Mặc định"). (4) Lệch shape API → **đồng bộ tài liệu, giữ code** (xem §2 là addendum hợp đồng chuẩn). (5) 20 test fail `modules/api`/`system` → **giao task riêng** fix trước cutover.

---

## 2. ĐỐI CHIẾU API — shape THỰC TẾ trong code (căn cứ để App diff)

> Tất cả `POST /api/v1/<model>/<method>`, JWT, envelope `{ok, message, result}` (do API controller bọc). Dưới đây là **`result`** thực tế từng method.

### 2.1 `bt.saleman/checkin` — `bt.saleman.js:399`
- **Request** `{ customer_id, lat, lng, accuracy, checkin_type, note, timestamp, client_uuid, photo_id, photo_taken_at }`
- **Bắt buộc:** `customer_id`, `lat`, `lng`; `photo_id` + `photo_taken_at` (khi `route.checkin_photo_required=true`, mặc định bật). Từ chối nếu ảnh cũ > `route.checkin_photo_max_age_sec` (180s).
- **Response** `{ id, customer_id, distance_m, checkin_at }` — `checkin_at` ISO string. `distance_m` = haversine tới `res.address` KH, **có thể null** nếu KH thiếu toạ độ (không chặn).
- **Idempotent:** trùng `client_uuid` → trả bản ghi cũ `{id,customer_id,distance_m,checkin_at}` (lưu ý `checkin_at` lúc này là giá trị DB, không ép ISO).
- `checkin_type` ∈ `customer | vnpost_xa` (giá trị khác → `customer`).

### 2.2 `bt.saleman/checkin_history` — `bt.saleman.js:475`
- **Request** `{ customer_id, limit }` (limit mặc định 5, tối đa 50).
- **Response** `Array<row bt_saleman_checkin đầy đủ cột>` (chưa reshape) — gồm `id,saleman_id,customer_id,lat,lng,accuracy_m,distance_m,checkin_type,note,photo_id,photo_taken_at,client_uuid,checkin_at,synced_at,created_at,updated_at`, sort `checkin_at DESC`.

### 2.3 `bt.saleman/today_route` — `bt.saleman.js:305`
- **Request** `{ date? }` (ISO; mặc định hôm nay).
- **Response** `{ route_name, day_of_week, customers: [ { id, name, code, address_raw, contact_number, lat, lng, tier('A'|'B'|'C'), last_order_date, last_order_value, checkin_today(bool), order_today(bool), sequence } ], total, visited }`. `day_of_week` 2..8 (T2..CN).

### 2.4 `bt.saleman/routes` — `bt.saleman.js:353`
- **Request** `{}`.
- **Response** `[ { id: "<saleman_id>-<dow>", name: "T2".."T7"|"CN", day_of_week, customer_count } ]`.
- ⚠ **Lệch nhẹ:** hợp đồng ghi `{id,name,customer_count}`; code thêm `day_of_week` và `id` là chuỗi ghép (không phải PK số). App nên coi `id` là string.

### 2.5 `bt.saleman/kpi_report` — `bt.saleman.js:91`
- **Request** `{ start_date, end_date, saleman_id? }` (mặc định tháng hiện tại; `saleman_id` chỉ admin/MANAGE).
- **Response** (⚠ **k1..k5 là OBJECT, không phải số**):
  ```
  {
    k1: { label, weight:0.35, actual, target, pct },
    k2: { label, weight:0.20, actual_count, total_count, pct },
    k3: { label, weight:0.15, combo_orders, total_orders, pct },
    k4: { label, weight:0.15, actual, target, pct },
    k5: { label, weight:0.15, visited_wards, total_wards, pct },
    total_score, verdict('Outstanding'|'Good'|'Satisfactory'|'Below')
  }
  ```
- `pct` làm tròn 1 chữ số; `total_score = Σ pct×weight`; verdict ≥100/85/70.

### 2.6 `bt.saleman/create_customer` — `bt.saleman.js:371`
- **Request** `{ name*, contact_number*, address_raw, nhom_member, member_sub_type, notes }`.
- **Response** `{ id, code, name }`. Chống trùng SĐT (ném lỗi nếu trùng). `created_by_saleman = user.id`.

### 2.7 `bt.saleman/customers` (mở rộng) — `bt.saleman.js:678`
- **Request** `domains[]` + `opts{ q?, joins?, fields? }` (q tìm theo code/name/contact_number).
- **Response** `Array<wh.customer + { groups:[tên nhóm], tier }>`; có sẵn `nhom_member`,`member_sub_type` (qua `fields:['*']`).
- ⚠ **Filter N3 GT/N4/Rượu:** không có tham số riêng — App truyền qua `domains` (vd `[['nhom_member','=','N4']]`).

### 2.8 `bt.saleman/attendance_check_in | _check_out | _leave` — alias → `rt.attendance` (`bt.saleman.js:55-57`)
- **check_in** req `{ client_uuid*, lat, lng, photo_id, at, device }` → `{ id, shift_open(bool) }`.
- **check_out** req `{ client_uuid, lat, lng, photo_id, at }` → `{ id, shift_open:false, worked_minutes }`. (Đóng ca mở mới nhất; idempotent cấp bản ghi, **không** theo client_uuid.)
- **leave** req `{ client_uuid*, type, from, to, reason }` → `{ id, status:0 }`.

### 2.9 `rt.mobile/upload` — `index.js:92` (KHÔNG qua `common-model-execute`)
- **Path THỰC TẾ:** `POST /admin/route/mobile/upload` (multipart, field `file`), body `{ context, ref }`. JWT Bearer.
- **Response** `{ ok, message, result: { url, file_id, ... } }`. `file_id` dạng `rt/YYYY/MM/<id>.<ext>`. ≤5MB, nén jimp cạnh dài ≤1600px.
- `context` hợp lệ: `checkin`(mới thêm)`, selfie, display, signboard, license, note` — khác → `note`.

### 2.10 `rt.track/push` — `rt.track.js:39`
- **Request** `{ points: [ { lat, lng, at, acc, speed } ] }`.
- **Response** `{ accepted:<số điểm hợp lệ> }`. Bỏ điểm thiếu lat/lng. Index `(saleman, at)`.

### 2.11 (Web Admin, không App) `rt.dashboard/summary|order_locations|staff_locations`, `rt.timesheet/report`, `bt.saleman/timesheet`, `rt.visit/open|save_step|close|list`
- `rt.dashboard/summary` → `{ today:{orders,doanh_so,doanh_thu,thanh_toan,customers,customers_new}, month:{...} }`, mỗi chỉ số `metric(cur,prev)`.
- `rt.dashboard/order_locations` → `{ points:[{order_id,code,lat,lng,customer_name,total_cost}], total, with_coords, no_coords }`.
- `rt.dashboard/staff_locations` → `{ staff:[{saleman,name,lat,lng,last_at,online,speed}], online, offline, threshold_min }`.
- `rt.timesheet/report` req `{from_date,to_date,saleman?,today_only?}` → `{ from_date,to_date, days:[{date,weekday,weekend}], employees:[{saleman,name,department,shift_name,cells{date→{check_in_hm,check_out_hm,late_hm,early_hm,worked_hm,cong}|null}, total}] }`. ⚠ `department` hiện luôn "Mặc định" (chưa nối kênh DMS).
- `rt.visit/open` req `{client_uuid*,customer,route_line,lat,lng,photo_id,photo_taken_at,checkin_type,at,is_offroute}` → `{id,status,in_radius,distance_m,required_steps}`. **Ép ảnh QD-09** (photo_id + photo_taken_at ≤180s) khi `route.checkin_photo_required`; **bridge** ghi `bt_saleman_checkin` cùng `client_uuid` (idempotent) — K5/checkin_today/dashboard giữ MỘT nguồn.
- **B1 · `rules.display_photo_types`** (13_DISPLAY_PHOTOS_GUIDE): `sync_bootstrap.rules` nay có thêm `display_photo_types = [{key,label,required}]` (mặc định 4 loại: `storefront`, `before_display`, `after_display`, `inventory_record`). App đọc động qua `rules.rawJson` (KHÔNG hardcode, KHÔNG migration drift). Nguồn: `lib/settings.js` `buildRules` ← setting `route.display_photo_types` (datatype json). Cấu hình động qua **Web Admin: Cài đặt → Loại ảnh viếng thăm** (B4, `rt-display-photos`, quyền `rt_manage`) → ghi đè cùng setting → App nhận ở lần sync kế.
  - ⚠ Storage: default JSON > 250 ký tự nên đã **nới `res_setting._value` VARCHAR(250) → TEXT** (`core/db/models/res.setting.js`; base Model tự `ALTER COLUMN ... TYPE TEXT` khi sync). Lưu trữ `save_step` **KHÔNG đổi** (vẫn JSONB).
- **`rt.visit/save_step` shape (`step='display_photo'`)**: `payload = { note, photos_by_type:{ <key>: <file_id> } }` + `photo_ids:[<file_id>...]` (mảng phẳng cho cột `photos`). `photos_by_type` lưu nguyên trong cột `payload` (JSONB) — App nhúng map ảnh-theo-loại, dispatcher resolve `@file:<uuid>` → `file_id` đệ quy. Server-validate đủ ảnh bắt buộc (B2) chưa làm — để sau.

### 2.12 `bt.saleman/preview` — `bt.saleman.js:537` (FIX-BE-1 · C4)
> Tính trước đơn (giá, KM, combo, tồn) để App hiển thị **trước khi** tạo. KHÔNG ghi DB. Ghi theo CODE THỰC TẾ.
- **Request** `data` (dự thảo đơn):
  - `owner*` (id chủ hàng — dùng tính tồn), `id?` (id đơn nháp, cho check tồn), `customer?`, `discount_rate?`, `receivables?: [{ amount, ... }]`, `meta?`.
  - `lines: [ { id?, product*, quantity*, unit*, price*, vat?, discount?, discount_rate?, issue_code?, promotion_status?, is_combo_item?, meta? } ]`. BE chỉ tính line có `quantity>0` và `is_combo_item !== true`.
- **Response** = chính `data` đã làm giàu (BE ghi đè các field tính toán):
  - `total_cost` (sau KM), `discount`, `total_receivable` (= total_cost + Σreceivables.amount − discount), `received` = 0.
  - `meta.weight` = tổng khối lượng.
  - `lines[]` mỗi dòng thêm: `product_code, product_name, qty_base, unit_display_name`; chuẩn hoá `issue_code` (3→1) + `promotion_status` (issue_code=1 → 3).
  - `_promotion_lines` = các dòng KM sinh thêm (đã gộp vào `lines`).
  - `lines[].combo_items[]` (khi SP là combo): `{ id, locked:true, _combo_index, _corelation, product, product_vat, product_code, product_name, product_weight, unit, unit_display_name, unit_precision, unit_rate, unit_factor, weight, quantity, qty_base, price, meta, product_salable:true, vat, discount:0, discount_rate }`.
  - `availability` `{ [product_id]: { instock (đã trừ pending), pending:0, ... } }`.
- **Lỗi (ném Error):** SP không `salable`; sai đơn vị tính; `discount > total_cost` → "Giá trị khuyến mại lớn hơn đơn hàng"; `total_receivable < 0` → "Giá trị đơn hàng nhỏ hơn 0".

### 2.13 `bt.saleman/create_order` — `bt.saleman.js:792` (FIX-BE-1 · C4)
> TẠO đơn bán thật (persist `sale.order`) + tự xác nhận. Idempotent qua **header Idempotency-Key** (đơn offline). Ghi theo CODE THỰC TẾ.
- **Idempotency-Key (HEADER, không nằm trong body)** — middleware `modules/api/idempotency.js`:
  - Định dạng `^[A-Za-z0-9_.:-]{8,128}$`; sai → **400 `INVALID_IDEMPOTENCY_KEY`**.
  - Cần Redis; thiếu Redis → bỏ qua (không đảm bảo).
  - Cùng key **+ cùng body** → replay response đã cache (header `Idempotent-Replay: true`).
  - Cùng key **+ body khác** → **409 `IDEMPOTENCY_KEY_MISMATCH`**. TTL 24h; scope theo version (chỉ cache 2xx).
- **Request** `order`:
  - **Bắt buộc:** `customer*` (id KH), `owner*` (id chủ hàng), `sale_price*` (id bảng giá — BE có thể override theo setting `bt.saleman.sale_price.<owner>`), `lines: [ { product*, quantity*, price*, unit*, issue_code? } ]`.
  - Tuỳ chọn: `address?` (mặc định `customer.address`), `mobile?` (mặc định `customer.contact_number`), `notes?`.
  - ⚠ Field KM/giá ở line **bị BE ghi đè**: `discount=0, discount_rate=0, vat=0, promotion_status=0` — KM + tổng do `sale.order.write` tính lại server-side.
- **Hành vi server:** set `status=1` → `Order.write` (áp KM nội bộ; `_set_cod_amount` → `cod_amount=total_receivable`; `_allow_expired_sale_price`) → check tồn (thiếu → xoá đơn + ném "Sản phẩm không đủ tồn để tạo đơn hàng") → `set_status(CONFIRMED=20)`. `payment_method=1` (COD), `payment_status=1`, `meta.channel='bt.saleman'`.
- **Response** = bản ghi `sale.order` vừa tạo: `{ id, code (mã đơn, unique), customer, owner, status, total_cost, total_receivable, received(=0), cod_amount(=total_receivable), sale_price, shipping_name, shipping_address, shipping_mobile, shipping_carrier, payment_method(=1), payment_status(=1), meta, lines[] }`. ⚠ `status` trong object trả về = giá trị write (**1**); BE set `CONFIRMED(=20)` ở DB ngay sau đó → App coi đơn **đã xác nhận**.
- **Lỗi:** thiếu field bắt buộc → `"<field> is required"`; không đủ tồn → "Sản phẩm không đủ tồn để tạo đơn hàng".

### 2.14 Giám sát real-time (Phase 1) — cho Web Admin + App quản lý/ASM
> 3 endpoint dưới `rt.dashboard/*` (quyền **`rt_monitor`**). App pilot có thể gọi qua **alias `bt.saleman/monitor_*`** (quyền **`bt_manage`** — quản lý/ASM). Body args `[{}]` (không tham số). Mọi `last_at`/`at` là **UTC** (`...Z`) — App đổi GMT+7 khi hiển thị.

**`rt.dashboard/monitor_board`** (alias `bt.saleman/monitor_board`) — bảng CVKD theo NGÀY:
```
{ staff: [ { saleman, name, lat, lng, last_at, speed, online(bool),
             visit_plan, visit_done,      // Viếng thăm KH/TH: KH=điểm bán trong tuyến hôm nay; TH=check-in DISTINCT KH hôm nay
             order_done, revenue_done } ], // Đơn (TH) + Doanh số (VND — chia 1e6 ra "triệu" khi hiển thị) hôm nay
  online, offline, threshold_min }          // online = gửi vị trí ≤ threshold_min phút (mặc định 15)
```
> Phase 1: chỉ gồm CVKD ĐÃ có vị trí (`rt_track`). Danh sách đầy đủ + `% pin` = Phase 2.

**`rt.dashboard/checkin_points`** (alias `bt.saleman/checkin_points`) — điểm check-in điểm bán hôm nay (marker/cluster):
```
[ { lat, lng, saleman, name, customer, checkin_type, at } ]
```

**`rt.dashboard/staff_locations`** (alias `bt.saleman/staff_locations`) — chỉ vị trí NV (subset của monitor_board; monitor_board đã đủ → thường KHÔNG cần gọi riêng):
```
{ staff: [ { saleman, name, lat, lng, last_at, online, speed } ], online, offline, threshold_min }
```

---

## 3. Kết quả test & lint

| Lệnh | Kết quả |
|---|---|
| `npm test` (toàn repo) | **465 pass / 20 fail / 485 total** |
| → phạm vi DMS: `node --test modules/route/test/*.js modules/btnet/test/*.js` | **167 pass / 0 fail** ✅ (gồm test F9 bridge/QD-09 + FIX-BE-2: vnpost_xa qua visit_flow, rules camera_only) |
| `npm run lint` | **Sạch (exit 0, 0 cảnh báo)** ✅ |

**20 fail = NGOÀI scope DMS, pre-existing:** thuộc `modules/api/test/test_authentication.js`, `test_api_handlers.js`, `modules/system/test/test_auth.js` (ctrl.search/write/read/delete, authentication.login/refreshToken, Auth LocalStrategy). Xác minh `git log main..DMS -- modules/api modules/system` = **rỗng** → nhánh DMS KHÔNG chạm các file này; lỗi có sẵn (môi trường JWT/mock của module api), **không do tính năng đi tuyến** và không chặn pilot. → Đề nghị Tech Lead xử lý riêng ngoài phạm vi rà soát này.

---

## 4. Open items (đối chiếu mục 11 tài liệu v2.1)

| Hạng mục | Trạng thái | Chặn |
|---|---|---|
| Mapping `employee_id` (DMS) ↔ `user` (Lilog) | **Còn chờ** | F5 import; F7 timesheet/dashboard group theo Kênh (hiện "Mặc định") |
| Nguồn `dms_visit_group` | **Còn chờ** | F5 import tuyến (`import-dms.js:36-46` ném lỗi tới khi có nguồn) |
| Goong Maptiles key | **Còn chờ** | F2 (App) + F7 (dashboard `controller.js:180-186` đọc `goong_maptiles_key`) |
| Chính sách quyền riêng tư tracking | **Còn chờ** | F8 (un-park ở App) |
| Định nghĩa "Doanh số" vs "Doanh thu" | **Còn chờ** | F7 dashboard (`rt.dashboard.js` tạm: doanh_so=`total_cost`, doanh_thu=`total_receivable`, thanh_toan=`received`) |
| Target K1/K4/K5 | **Còn chờ** | F3 hiển thị % đúng (`bt.saleman.kpi_k1_target/k4_target/k5_target_wards` mặc định 0) |

---

## 5. Commit đã tạo

| Commit | Nội dung |
|---|---|
| `dc742e38` | `fix(review): required_steps pilot mặc định checkin+checkout (F9/QD-16); thêm context 'checkin' cho rt.mobile/upload` — sửa `lib/settings.js`, `lib/upload.js` + 2 assertion test. |
| `9e132e92` | `feat(route): F9/QD-16 bridge rt.visit/open → bt_saleman_checkin + ép ảnh QD-09 (validator chung)` — lib mới `checkin_photo.js`, migration `..007` (cột `photo_taken_at`), refactor `bt.saleman.js` + `rt.visit.js`, +2 test. |
| `994811d0` | `test(route): FIX-BE-2 verify` — xác nhận `rt.visit/open` truyền `checkin_type` sang `_bridge_checkin` (K5 đếm vnpost_xa qua visit_flow) + rules sync trả `checkin_camera_only`/`checkin_photo_*`. +2 test. **Không có bug** (bridge đã đúng). |
| _(commit này)_ | `docs(review): addendum shape preview/create_order (FIX-BE-1)` — bổ sung §2.12 (preview) + §2.13 (create_order) + Idempotency-Key. |

---

## 6. Tóm tắt & việc cần Tech Lead quyết

**Tình trạng:** Backend pilot F1–F8 **đạt** so với v2.1; test DMS 164/164, lint sạch. Đã sửa 2 lỗi nhỏ (default setting + context upload).

**Đã xử lý theo quyết định Tech Lead (đợt 2):**
1. ✅ **F9 BRIDGE (PA-A) — ĐÃ IMPLEMENT:** `rt.visit/open` ghi đồng thời `bt_saleman_checkin` (`_bridge_checkin`, idempotent theo `client_uuid`, best-effort). K5/`checkin_today`/dashboard giữ MỘT nguồn. Commit `9e132e92`.
2. ✅ **F9 QD-09 — ĐÃ IMPLEMENT:** ép `photo_id` + `photo_taken_at` (≤180s) trong `rt.visit/open` qua **validator chung** `lib/checkin_photo.js` (dùng lại cho cả `bt.saleman/checkin`); migration `..007` thêm cột `photo_taken_at`.
4. ✅ **Lệch shape API — ĐỒNG BỘ TÀI LIỆU:** §2 báo cáo này là **addendum hợp đồng chuẩn** (code = nguồn sự thật); App build theo §2. Không sửa code.

**Còn cần Tech Lead / nhóm khác:**
3. **F7 group theo Kênh:** chờ mapping `employee_id↔user` (QD-12) — giữ "Mặc định" tới khi có bảng map. Không sửa code.
5. **20 test fail** (`modules/api`, `modules/system`): giao chủ module fix riêng để `npm test` toàn repo xanh trước cutover (ngoài nhánh review này).
6. **Open items mục 4** (Goong key, target KPI, định nghĩa Doanh số/Doanh thu, nguồn `dms_visit_group`) cần chốt trước 30/06.

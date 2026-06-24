# DMS – BE Tasks · Module "Quản lý đi tuyến" (`modules/route`)

> Repo: `lilog1-prod` · Nhánh: **DMS** · Khuôn mẫu copy: `modules/btnet/`
> Đọc `00_OVERVIEW.md` + `01_API_CONTRACT.md` trước. Mỗi task có: Mục tiêu · File · Việc · DoD.

## Task 0 — Khởi tạo nhánh (mọi BE agent kiểm tra trước)
```bash
git checkout -b DMS && git push -u origin DMS   # nếu chưa có
git branch --show-current                        # phải in: DMS
```

---

# EPIC E-BE-1 — Scaffold module "Quản lý đi tuyến"  ·  Agent BE-A1

### T-BE-1.1 · Tạo bộ khung module
- **File:** `modules/route/index.js`, `modules/route/auth.js`, `modules/route/models/` (rỗng), `modules/route/views/`, `modules/route/test/`
- **Việc:** copy cấu trúc từ `modules/btnet/index.js`. Khai báo:
  ```js
  var root = { id: 'route', prefix: '/admin/route', name: 'Quản lý đi tuyến',
    permissions: require('./auth'), startpage: 'rt-route', router: core.Router(),
    models: ['rt.route','rt.route.line','rt.route.assignment','rt.visit','rt.visit.step',
             'rt.attendance','rt.track','rt.offroute','rt.survey','rt.survey.answer',
             'rt.customer.draft','rt.alert','rt.mobile'] };
  ```
  Đăng ký module vào loader hệ thống (theo cách các module khác được nạp — kiểm `core/module.js`/`app.js`).
- **DoD:** server `npm run dev` khởi động không lỗi; menu "Quản lý đi tuyến" xuất hiện ở admin (placeholder).

### T-BE-1.2 · Định nghĩa phân quyền
- **File:** `modules/route/auth.js`
- **Việc:** khai báo quyền, prefix `rt_`:
  ```js
  module.exports = {
    VIEW:        { text: 'Truy cập Quản lý đi tuyến', id: 'rt_view' },
    MANAGE:      { text: 'Quản trị tuyến',          id: 'rt_manage' },
    APPROVE:     { text: 'Duyệt (KH mới/ngoại tuyến/khảo sát)', id: 'rt_approve' },
    MONITOR:     { text: 'Giám sát real-time',       id: 'rt_monitor' },
    MOBILE:      { text: 'Sale dùng app đi tuyến',   id: 'rt_mobile' },
  };
  ```
- **DoD:** quyền hiển thị trong bảng phân quyền hệ thống.

---

# EPIC E-BE-2 — Mô hình dữ liệu rt.* + migrations  ·  Agent BE-A1

> Mỗi model: copy pattern `modules/btnet/models/bt.target.js` (class extends Model, schema trong constructor, `permissions()`). Sau khi khai báo model, tạo migration tạo bảng tương ứng: `npm run migrate:create -- --name rt-<table>` rồi `npm run migrate`.

### T-BE-2.1 · `rt.route` + `rt.route.line` + `rt.route.assignment`
- **File:** `models/rt.route.js`, `models/rt.route.line.js`, `models/rt.route.assignment.js` + migrations
- **Schema:**
  - `rt_route`: `id`, `code`(unique), `name`, `area`(string, địa bàn), `active`(bool), `meta`(jsonb)
  - `rt_route_line`: `id`, `route`(FK rt.route), `customer`(FK wh.customer), `freq`(string F1/F2/F4/F8), `weekdays`(jsonb int[]), `sequence`(int), `active`(bool)
  - `rt_route_assignment`: `id`, `route`(FK), `party`(FK res.party/user), `shift`(string), `from_date`, `to_date`
- **Việc:** thêm validate: tránh trùng `customer` trong cùng tuyến/ngày; cho phép nhiều assignment.
- **DoD:** CRUD qua model chạy; migration up/down sạch; test tạo tuyến + gán điểm.

### T-BE-2.2 · `rt.visit` + `rt.visit.step`
- **Schema:**
  - `rt_visit`: `id`, `client_uuid`(unique), `saleman`(FK user), `customer`(FK), `route_line`(FK, nullable cho ngoại tuyến), `status`(int), `is_offroute`(bool), `checkin_lat/lng`, `checkin_at`, `checkin_distance_m`, `checkin_photo`(string), `checkout_lat/lng`, `checkout_at`, `duration_minutes`, `meta`(jsonb)
  - `rt_visit_step`: `id`, `visit`(FK), `step`(string enum), `payload`(jsonb), `photos`(jsonb), `created_at`
- **DoD:** test mở→step→close cập nhật đúng status & duration.

### T-BE-2.3 · `rt.attendance` + `rt.track`
- **Schema:**
  - `rt_attendance`: `id`, `client_uuid`(unique), `saleman`, `type`(shift/leave), `check_in_at`, `check_in_lat/lng`, `check_in_photo`, `check_out_at`, `check_out_lat/lng`, `worked_minutes`, `leave_type`, `leave_from`, `leave_to`, `reason`, `status`(approval cho leave)
  - `rt_track`: `id`, `saleman`, `lat`, `lng`, `at`, `acc`, `speed`, `created_at` (index theo `saleman,at`)
- **DoD:** test ghi điểm track theo batch; tính `worked_minutes` khi check_out.

### T-BE-2.4 · `rt.offroute` + `rt.customer.draft`
- **Schema:**
  - `rt_offroute`: `id`, `client_uuid`(unique), `saleman`, `customer`, `lat/lng`, `reason`, `status`(approval), `order_allowed`(bool), `approver`, `approved_at`
  - `rt_customer_draft`: `id`, `client_uuid`(unique), `saleman`, `name`, `contact_number`, `address_text`, `lat/lng`, `signboard_photo`, `license_photo`, `license_data`(jsonb), `status`(approval), `approver`, `created_customer`(FK wh.customer khi duyệt)
- **DoD:** test vòng đời chờ→duyệt/từ chối.

### T-BE-2.5 · `rt.survey` + `rt.survey.answer` + `rt.alert`
- **Schema:**
  - `rt_survey`: `id`, `name`, `active`, `fields`(jsonb schema field), `meta`
  - `rt_survey_answer`: `id`, `client_uuid`(unique), `survey`(FK), `saleman`, `customer`, `visit`(FK nullable), `answers`(jsonb), `photos`(jsonb), `market_stock`(jsonb), `competitor`(jsonb), `status`
  - `rt_alert`: `id`, `saleman`, `type`(string enum), `info`(jsonb), `at`, `resolved`(bool)
- **DoD:** test submit khảo sát + tạo alert.

### T-BE-2.6 · Cấu hình quy tắc (settings)
- **File:** `modules/route/index.js` (hàm `install`, theo pattern btnet `Setting.write`)
- **Việc:** đăng ký settings: `route.checkin_radius_m`(=100), `route.allow_offline_order`(=true), `route.required_steps`(json), `route.min_minutes_at_point`, `route.max_minutes_at_point`, `route.offroute_order_policy`, `route.offroute_need_approval`.
- **DoD:** settings hiện trong cấu hình hệ thống; đọc được qua helper.

---

# EPIC E-BE-3 — Sync API  ·  Agent BE-A2  (phụ thuộc E-BE-2)

### T-BE-3.1 · `rt.mobile/sync_bootstrap`
- **File:** `models/rt.mobile.js` (method `sync_bootstrap`)
- **Việc:** trả gói dữ liệu theo §1.1 contract — chỉ tuyến/điểm thuộc sale đang đăng nhập (lọc theo assignment). Tính `sync_token` (vd timestamp hoặc max(updated_at)). Gắn rules từ settings.
- **DoD:** gọi `/api/v1/rt.mobile/sync_bootstrap` trả đúng shape; test bằng user sale mẫu.

### T-BE-3.2 · `rt.mobile/sync_delta`
- **Việc:** nhận `sync_token`, trả `changed` + `deleted` (tombstone) + `approvals` theo §1.2. Dùng `updated_at`/audit để tính delta.
- **DoD:** sửa 1 route_line rồi delta trả đúng record; xoá → vào `deleted`.

---

# EPIC E-BE-4 — Mobile API vận hành  ·  Agent BE-A2  (phụ thuộc E-BE-2)

### T-BE-4.1 · `rt.mobile/today_route`
- **Việc:** lọc điểm theo ngày (tần suất F* + weekday), trạng thái đã thăm trong tháng, khoảng cách tới vị trí hiện tại (nếu gửi lat/lng). Sắp theo `sequence` (tối ưu nâng cao ở E-BE-8).
- **DoD:** trả danh sách đúng theo lịch; test các mức tần suất.

### T-BE-4.2 · `rt.mobile/day_briefing`
- **Việc:** ghép KPI mục tiêu (từ `bt.target`), khuyến mãi đang chạy (`sale.promo`), thông báo công ty.
- **DoD:** trả đủ 3 khối.

### T-BE-4.3 · `rt.attendance/check_in|check_out|leave`
- **File:** `models/rt.attendance.js`
- **Việc:** idempotent theo `client_uuid`; lưu ảnh selfie (file_id); tính `worked_minutes`; `leave` ở trạng thái chờ duyệt.
- **DoD:** test idempotency (gửi 2 lần cùng uuid → 1 bản ghi).

### T-BE-4.4 · `rt.visit/open|save_step|close|list`
- **File:** `models/rt.visit.js`, `models/rt.visit.step.js`
- **Việc:** `open` **kiểm bán kính server-side** = haversine(toạ độ gửi, `res.address.lat/lng` của customer) so với `route.checkin_radius_m`; trả `in_radius`,`distance_m`,`required_steps`. `save_step` validate theo `visit_step`. `close` tính duration, kiểm các `required_steps` đã đủ.
- **DoD:** test trong/ngoài bán kính; test thiếu bước bắt buộc khi close.

### T-BE-4.5 · `rt.mobile/customer_360`
- **Việc:** ghép lịch sử đơn (`bt.saleman/orders`), công nợ (accounting/liabilities), ghi chú, viếng thăm gần nhất.
- **DoD:** trả hồ sơ tổng hợp 1 khách.

### T-BE-4.6 · `rt.survey/forms|submit`
- **File:** `models/rt.survey.js`, `models/rt.survey.answer.js`
- **Việc:** `forms` trả form active + schema field; `submit` idempotent, lưu answers/market_stock/competitor, gắn vào visit.
- **DoD:** test submit + đọc lại.

### T-BE-4.7 · `rt.mobile/upload` (endpoint ảnh riêng)  ← *(Quyết định 1)*
- **File:** `models/rt.mobile.js` (method `upload`) + route multipart trong `modules/route/index.js` (dùng `multer` như các module khác)
- **Việc:** nhận `file`, `context`, `ref` (xem Contract §7); validate định dạng `jpg/jpeg/png`, ≤ 5 MB; nén/resize cạnh dài ≤ 1600px (dùng `jimp` đã có trong deps); lưu vào storage; trả `{file_id, url, width, height, bytes}`. **KHÔNG dùng upload chung của Lilog** — đây là endpoint riêng cho ảnh hiện trường.
- **DoD:** upload ảnh lớn → trả file_id + ảnh đã nén; từ chối file sai định dạng/quá cỡ.

---

# EPIC E-BE-5 — Web Admin: Phân tuyến & kế hoạch  ·  Agent BE-A3  (phụ thuộc E-BE-2)

> View server-rendered Pug, theo pattern `modules/btnet/views/*.pug` + RouteBuilder.

### T-BE-5.1 · Màn hình danh sách & CRUD tuyến
- **File:** `views/route-list.pug`, `views/route-form.pug` + routes trong `index.js`
- **Việc:** list/tạo/sửa tuyến; gán điểm bán vào tuyến (chọn `wh.customer`), set `freq`, `weekdays`, `sequence`.
- **DoD:** tạo tuyến + gán điểm qua UID; lưu DB.

### T-BE-5.2 · Gán nhân sự / chia ca
- **Việc:** UI gán nhiều sale/ca cho 1 tuyến (`rt.route.assignment`); chuyển tuyến/đổi người phụ trách → ghi `sys_log`; thay đổi đồng bộ xuống app qua `sync_delta`.
- **DoD:** đổi người phụ trách phản ánh ở delta.

### T-BE-5.3 · Sao chép tuyến + Import/Export Excel
- **Việc:** nút copy tuyến; import/export `.xlsx` (dùng `aspose.cells.node` đã có trong deps) cho điểm bán + tần suất + ngày.
- **DoD:** export rồi import lại khớp; validate dữ liệu lỗi.

### T-BE-5.4 · Lịch sử thay đổi tuyến (audit)
- **Việc:** trang xem `sys_log` lọc theo category route.
- **DoD:** thấy log thay đổi tuyến/nhân sự.

---

# EPIC E-BE-6 — Giám sát thời gian thực  ·  Agent BE-A4  (phụ thuộc E-BE-2)

### T-BE-6.1 · Ingest `rt.track/push` + job nền
- **File:** `models/rt.track.js`, worker Bull
- **Việc:** nhận batch điểm; lưu; job phân tích sinh `rt.alert` (chưa check-in theo lịch, đi sai tuyến, dừng bất thường `idle`, ra ngoài vùng `out_of_zone`).
- **DoD:** đẩy batch → có điểm + sinh alert mẫu.

### T-BE-6.2 · Dashboard bản đồ real-time
- **File:** `views/monitor.pug` (+ JS bản đồ **Goong** — nhất quán nhà cung cấp với eRouting)
- **Việc:** hiển thị vị trí sale real-time; lộ trình thực tế vs kế hoạch; danh sách cảnh báo.
- **DoD:** thấy marker di chuyển theo track mới nhất.

### T-BE-6.3 · Heatmap mật độ viếng thăm
- **Việc:** tổng hợp `rt.visit` theo khu vực → lớp heatmap trên bản đồ.
- **DoD:** render heatmap từ dữ liệu visit.

---

# EPIC E-BE-7 — Đơn hàng offline & KPI  ·  Agent BE-A2

### T-BE-7.1 · Idempotency cho `create_order` từ app
- **Việc:** đảm bảo `bt.saleman/create_order` nhận `Idempotency-Key` (đã có hạ tầng) → đơn offline đẩy lên không trùng; trả cảnh báo nếu tồn lệch.
- **DoD:** gửi 2 lần cùng key → 1 đơn.

### T-BE-7.2 · `rt.mobile/daily_kpi`
- **Việc:** tổng hợp doanh số/đơn/điểm thăm/độ phủ trong ngày của sale, so `bt.target`; gồm `track_distance_m`.
- **DoD:** số khớp dữ liệu visit/order test.

---

# EPIC E-BE-8 — Tối ưu lộ trình & Phê duyệt  ·  Agent BE-A3

### T-BE-8.1 · eRouting (`rt.route/optimize`)
- **File:** `models/rt.route.js` (method `optimize`), tái dùng `modules/transport/lib/directions.js`
- **Việc:** lấy ma trận khoảng cách Goong giữa các điểm trong tuyến/ngày → thuật toán TSP/heuristic (nearest-neighbor + 2-opt) gợi ý thứ tự; tính KPI trước/sau (km, số điểm/ngày, thời gian ước tính theo thời gian viếng thăm TB).
- **DoD:** trả thứ tự tối ưu + so sánh KPI; cập nhật `sequence`.

### T-BE-8.2 · Workflow đi ngoại tuyến (`rt.offroute/*`)
- **File:** `models/rt.offroute.js` + view duyệt
- **Việc:** `request` (app) → hàng đợi duyệt (web, quyền `APPROVE`) → `approve/reject`; set `order_allowed` theo `offroute_order_policy`; trả kết quả qua `sync_delta.approvals`.
- **DoD:** vòng đời duyệt đầy đủ + phản ánh ở delta.

### T-BE-8.3 · Duyệt KH mới & sửa thông tin
- **Việc:** hàng đợi duyệt `rt.customer.draft` & `customer_request_edit`; khi duyệt KH mới → tạo `wh.customer` + `res.address` (lat/lng) thật, link `created_customer`.
- **DoD:** duyệt → có khách hàng thật trong hệ thống.

---

# EPIC E-BE-9 — Báo cáo (tại Lilog)  ·  Agent BE-A4   ← *(Quyết định 3)*

### T-BE-9.1 · Báo cáo chấm công / viếng thăm / tổng hợp bán hàng / nhập xuất tồn
- **Việc:** dựng báo cáo **ngay trong Lilog** (theo pattern report Lilog), **thay thế hẳn** các URL DMS ngoài trong tài liệu (timesheets, visitsheets, summaryOrderSales, imExStockCompanyDetail) — Lilog là nguồn sự thật, dựa trên dữ liệu `rt.*` mới.
- **DoD:** 4 báo cáo lọc theo kỳ/sale/tuyến, xuất Excel; số liệu khớp dữ liệu visit/attendance/order.

---

# EPIC E-BE-10 — Import dữ liệu lịch sử từ DMS  ·  Agent BE-A4   ← *(Quyết định 3 — phase cuối)*

> **Chỉ làm SAU khi tính năng đi tuyến đã hoàn thiện & nghiệm thu** (P5). Mục tiêu: kéo dữ liệu lịch sử đang nằm trên `dms.btcom.vn` về Lilog để báo cáo liền mạch.

### T-BE-10.1 · Khảo sát & map dữ liệu DMS → rt.*
- **Việc:** xác định nguồn dữ liệu DMS (qua `integ-dms`/`dms_client.js` đã có hoặc export); lập bảng map field DMS → model `rt.*` (visit, attendance, customer, order lịch sử). Chốt phạm vi & mốc thời gian import.
- **DoD:** tài liệu mapping + chiến lược chống trùng (theo mã DMS).

### T-BE-10.2 · Script/worker import + đối soát
- **File:** `modules/route/scripts/import-dms.js` (theo pattern `integ-dms/scripts/pull-*.js`)
- **Việc:** import theo lô (idempotent theo external id DMS), ghi `external_id` để truy vết; báo cáo đối soát số lượng & sai lệch; có chế độ dry-run.
- **DoD:** import dữ liệu mẫu, đối soát khớp; chạy lại không nhân đôi.

---

# EPIC E-AI-1 — AI (làm sau cùng, tách riêng)  ·  Agent AI
- **BE:** endpoint nhận ảnh trưng bày → gọi dịch vụ nhận diện SKU → chấm điểm; bóc tách ĐKKD điền `license_data`; nhận voice→text cho ghi chú/đơn.
- **DoD:** pipeline thay thế được thao tác nhập tay tương ứng; có fallback.

---

## Thứ tự chạy agent BE
1. **BE-A1**: E-BE-1 → E-BE-2 (xong khung + model + migrate) → báo Tech Lead.
2. **BE-A2**: E-BE-3 → E-BE-4 → E-BE-7 (sync + mobile API + đơn/KPI).
3. **BE-A3**: E-BE-5 → E-BE-8 (web admin + tối ưu + duyệt).
4. **BE-A4**: E-BE-6 → E-BE-9 (giám sát + báo cáo) → **E-BE-10 (import DMS, chỉ sau khi tính năng hoàn thiện)**.
5. **AI**: E-AI-1 sau cùng.

> Sau mỗi Epic: `npm test` + `npm run lint` (thêm `modules/route/` vào script lint) + commit `feat(route): <epic>` lên nhánh DMS.

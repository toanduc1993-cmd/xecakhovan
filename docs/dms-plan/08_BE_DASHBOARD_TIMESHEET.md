# DMS – BE bổ sung: Dashboard tổng hợp + Báo cáo chấm công (Web Admin)

> Repo `lilog1-prod`, nhánh DMS, trong module **"Quản lý đi tuyến"** (`modules/route`). Tham chiếu 2 màn DMS hiện tại (dms.btcom.vn): *Dashboard tình hình bán hàng* + *Báo cáo chấm công*.
> Cả hai là **Web Admin (Pug, server-rendered)** — không đụng App. Bám pattern `modules/report` (`rp.dashboard`, `rp.basic`) + `modules/btnet/views/*.pug`.

## 1. Tài sản tái dùng & gap

| Cần | Tái dùng | Gap phải thêm |
|---|---|---|
| Card doanh số (đơn, doanh số, doanh thu, thanh toán, KH, KH mới) | `sale.order` + logic `bt.saleman/report`; `wh.customer` count | So sánh kỳ trước (hôm trước/tháng trước) + % |
| Bản đồ vị trí đơn hôm nay | `sale.order` → `shipping_address`/customer → `res.address.lat/lng` | Endpoint trả điểm + render Goong |
| Bản đồ vị trí nhân viên + online/offline | `rt.track` (saleman/lat/lng/at) | App phải gửi vị trí định kỳ (xem Quyết định Q3) |
| Báo cáo chấm công (Vào đầu/Ra cuối/Trễ/Sớm/T.Giờ/Công) | `rt.attendance` (check_in_at/check_out_at/worked_minutes) | (a) field phòng ban/kênh trên user; (b) ca chuẩn để tính Trễ/Sớm |
| Xuất Excel | `aspose.cells.node` (đã có trong deps) | — |
| Đặt lịch xuất báo cáo | Bull + `sys.schedule` (đã có) | Job + gửi file (P2, làm sau) |

## 2. Quyết định (ĐÃ CHỐT 03/06/2026)

- **Q1 · Phòng ban + nhân viên → DÙNG dữ liệu nhân viên sale SẴN CÓ trong Lilog** ✅ (đã xác định nguồn 03/06): **KHÔNG thêm field/nhập tay.**
  - **Nguồn:** bảng **`dms_employees`** (đồng bộ từ DMS), được surface qua view **`btd.dms.visits`** (`vw_btd_dms_visits`) với các trường `channel` (= **Kênh**, vd "BTNET_MIEN TRUNG"), `employee_code`, `employee_name`, `employee_id`. Báo cáo/dashboard đọc kênh/nhân viên từ đây.
  > **Phụ thuộc còn lại (không phải xây mới):** để nối chấm công (`rt.attendance.saleman` = Lilog `user`) với kênh/nhân viên DMS, cần **mapping `employee_id` (DMS) ↔ `user` (Lilog)** — đúng mapping mà `import-dms.js` đã flag cần Tech Lead cung cấp. Khi có mapping này thì cả timesheet lẫn dashboard group theo kênh chạy được.
- **Q2 · Ca chuẩn → Ca theo phòng ban/chức danh** ✅: cần **model ca làm việc** (`rt.shift`) map theo `department`/chức danh → `start`/`end`/`workday_minutes`; tính Trễ/Sớm theo ca của từng NV. (Có ca mặc định fallback.)
- **Q3 · Vị trí nhân viên → Real-time qua tracking nền** ✅: **un-park `rt.track/push` ở App** — gửi vị trí định kỳ khi đang ca (xem **R-APP-8** trong `06_REALIGN_PILOT.md`). Dashboard đọc `rt.track` mới nhất. ⚠️ Cần **chính sách quyền riêng tư** cho NV + tối ưu pin (chỉ track khi ca mở).
- **Q4 · Bản đồ → Goong** ✅ (theo D6), thay eKGIS mà DMS đang dùng.
- **Q5 · Đặt lịch xuất báo cáo → P2/sau pilot** (Bull + email). Pilot chỉ cần nút Xuất Excel thủ công.

---

# EPIC E-BE-8A — Dashboard tổng hợp (Web Admin)

> Trang `/admin/route/dashboard`. Mẫu theo `modules/report/models/rp.dashboard.js` + view Pug.

### T-8A.1 · Model/endpoint số liệu bán hàng
- **File:** `modules/route/models/rt.dashboard.js` (method `summary`)
- **Việc:** trả 2 khối **hôm nay** và **tháng này**, mỗi khối 6 chỉ số + so sánh kỳ trước + %:
  - ĐƠN HÀNG = COUNT `sale.order` (status≠huỷ) trong kỳ.
  - DOANH SỐ = SUM `total_cost`. DOANH THU = SUM giá trị ghi nhận (chốt định nghĩa với nghiệp vụ — tạm = `total_receivable`). THANH TOÁN = SUM `received`.
  - KHÁCH HÀNG = tổng `wh.customer`. KHÁCH HÀNG THÊM MỚI = COUNT KH tạo trong kỳ (`created_at`, hoặc `created_by_saleman` theo F4).
  - So sánh: hôm nay vs hôm qua; tháng này vs tháng trước → delta + %.
  - Hỗ trợ filter **"Nhóm"** (theo `department`/warehouse/owner).
- **DoD:** số khớp `bt.saleman/report` cho cùng kỳ; test các mốc kỳ.

### T-8A.2 · Bản đồ vị trí đơn hôm nay
- **Việc:** endpoint `rt.dashboard/order_locations` trả `[{order_id, code, lat, lng, customer_name, total_cost}]` cho đơn hôm nay (toạ độ lấy từ `res.address` của shipping/customer). Bỏ qua đơn không có toạ độ (đếm số đơn có/không toạ độ).
- **DoD:** render marker trên Goong; click marker hiện mã đơn + giá trị.

### T-8A.3 · Bản đồ vị trí nhân viên + online/offline  (Q3 = real-time)
- **Việc:** endpoint `rt.dashboard/staff_locations`: lấy **bản ghi `rt.track` mới nhất** của mỗi NV (real-time); `online` nếu `at` trong ≤15 phút (ngưỡng cấu hình). Trả `[{saleman, name, lat, lng, last_at, online, speed}]` + đếm `online`/`offline`.
- **Phụ thuộc:** App phải gửi `rt.track/push` định kỳ khi đang ca — **R-APP-8** (un-park tracking nền).
- **DoD:** render marker NV cập nhật + badge "N online / M offline".

### T-8A.4 · View Pug + tích hợp Goong
- **File:** `modules/route/views/dashboard.pug` + JS Goong (Maptiles key trong config BE)
- **Việc:** 6 card × 2 khối (hôm nay/tháng này) + 2 bản đồ; nút "Xem thêm" link tới list tương ứng; auto-refresh nhẹ.
- **DoD:** trang hiển thị đúng như tham chiếu DMS; phân quyền `rt_view`/`rt_monitor`.

---

# EPIC E-BE-8B — Báo cáo chấm công (timesheet grid)

> Trang `/admin/route/timesheet`. Dữ liệu từ `rt.attendance`. Bám pattern báo cáo `modules/btnet/models/bt.report.*` + `rp.basic`.

### T-8B.1 · Nguồn nhân viên + model ca làm việc (Q1, Q2)
- **Việc:**
  - (Q1) **Lấy nhân viên + kênh/phòng ban từ `dms_employees` (qua view `btd.dms.visits`: `channel`, `employee_code/name`)** — KHÔNG thêm field thủ công. Join chấm công → nhân viên qua mapping `employee_id` (DMS) ↔ `user` (Lilog).
  - (Q2) Model `rt.shift` (`department`/chức danh, `start`, `end`, `workday_minutes`, `active`) + UI quản lý ca; có **ca mặc định** fallback khi NV chưa map.
- **DoD:** đọc đúng phòng ban + ca làm việc của từng NV từ nguồn sẵn có.

### T-8B.2 · Model/endpoint tổng hợp chấm công
- **File:** `modules/route/models/rt.timesheet.js` (method `report`)
- **Việc:** body `[{from_date, to_date, department?, title?, status?}]`. Với mỗi NV × mỗi ngày trong kỳ, tổng hợp từ `rt.attendance`:
  - **Vào đầu** = min `check_in_at` trong ngày · **Ra cuối** = max `check_out_at`.
  - **Trễ** = max(0, vào đầu − ca-của-NV.start) · **Sớm** = max(0, ca-của-NV.end − ra cuối) — theo ca phòng ban/chức danh (Q2).
  - **T.Giờ** = tổng `worked_minutes` (định dạng h:mm) · **Công** = T.Giờ / `workday_minutes` (làm tròn, vd 1 / 0.95 / 0).
  - Nhóm theo `department`; đánh dấu T7/CN (cuối tuần) như cột tô màu.
- **DoD:** test một NV có 2 ngày công khác nhau ra đúng Vào đầu/Ra cuối/Trễ/Sớm/T.Giờ/Công; cộng dồn đúng.

### T-8B.3 · View Pug lưới + bộ lọc + Xuất Excel
- **File:** `modules/route/views/timesheet.pug`
- **Việc:** lưới hàng=NV (gồm 6 dòng con Vào đầu/Ra cuối/Trễ/Sớm/T.Giờ/Công), cột=ngày 1..N (header thứ, tô màu CN/T7); bộ lọc **Từ/Đến**, **Lọc theo chức danh**, **Trạng thái nhân viên**, **Chấm công hôm nay**; toggle "Danh sách"; nút **Xuất Excel** (aspose.cells.node) đúng layout lưới.
- **DoD:** lưới khớp tham chiếu DMS; xuất Excel mở được, số khớp trên web; phân quyền.

### T-8B.4 · (P2 — sau pilot) Đặt lịch xuất báo cáo
- **Việc:** job Bull theo `sys.schedule` định kỳ sinh Excel + gửi (email/Mattermost). Làm sau pilot.

---

## 3. Phụ thuộc & cột mốc
- **Báo cáo chấm công** cần dữ liệu attendance từ App (R-APP-7 chấm công ca) — đã trong plan pilot.
- **Bản đồ vị trí NV real-time** (Q3 = real-time, đã chốt) → **un-park `rt.track/push` ở App** = epic **R-APP-8** trong `06_REALIGN_PILOT.md`. Kèm chính sách quyền riêng tư + chỉ track khi ca mở.
- Đề xuất: làm **E-BE-8B (chấm công)** trước (gắn trực tiếp pilot, dữ liệu đã có), **E-BE-8A (dashboard)** sau.
- Agent phụ trách: **BE-A4** (giám sát & báo cáo). DoD mỗi Epic: `npm test` + `npm run lint` + commit lên nhánh DMS.

## 4. Lưu ý
- Cần **Goong Maptiles key** cho 2 bản đồ dashboard.
- Định nghĩa "Doanh số" vs "Doanh thu" nên xác nhận với nghiệp vụ để map đúng cột (tránh hiểu nhầm total_cost vs received).

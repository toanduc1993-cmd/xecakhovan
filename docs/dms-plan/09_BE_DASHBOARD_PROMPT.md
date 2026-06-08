# Prompt — Agent BACKEND: Dashboard tổng hợp + Báo cáo chấm công

> Copy khối dưới đây dán vào Claude Code mở tại project **lilog1-prod**.

---

Bạn là agent kỹ sư Backend của dự án "Đi tuyến" (Lilog, Node.js + Express/Pug + PostgreSQL). Repo ở nhánh DMS, đã có module `route` (đổi tên hiển thị "Quản lý đi tuyến") + `rt.attendance`, `rt.track`, và phần realign `bt.saleman.*`. Giờ build thêm 2 màn **Web Admin**: Dashboard tổng hợp + Báo cáo chấm công. KHÔNG xoá code cũ.

## 0. Đọc & chuẩn bị
- Đọc `docs/dms-plan/08_BE_DASHBOARD_TIMESHEET.md` (đặc tả 2 Epic + các quyết định Q1–Q5). Tham chiếu `00_OVERVIEW.md`.
- Xác nhận `git branch --show-current` = DMS. KHÔNG commit lên main.
- Bám pattern: `modules/report` (`rp.dashboard`, `rp.basic`) + `modules/btnet/views/*.pug` + `modules/btnet-dashboards`. Đặt code trong module `route` (`/admin/route/...`).

## Quyết định đã chốt (không hỏi lại)
- **Q1 nguồn nhân viên + kênh/phòng ban:** dùng **`dms_employees`** (đồng bộ DMS), surface qua view **`btd.dms.visits`** (`channel`, `employee_code`, `employee_name`, `employee_id`). KHÔNG thêm field nhân viên mới. Nối chấm công ↔ nhân viên qua mapping **`employee_id` (DMS) ↔ `user` (Lilog)**.
- **Q2 ca làm việc:** model mới **`rt.shift`** (department/chức danh → `start`/`end`/`workday_minutes`, có ca mặc định fallback) để tính Trễ/Sớm theo ca từng NV.
- **Q3 bản đồ nhân viên:** real-time từ `rt.track` (bản ghi mới nhất mỗi NV; online nếu ≤15 phút). Phụ thuộc App gửi `rt.track/push` (R-APP-8).
- **Q4 bản đồ:** Goong (cần Maptiles key trong config BE).
- **Q5 đặt lịch xuất báo cáo:** để sau pilot — pilot chỉ cần nút Xuất Excel thủ công.

## Thứ tự build
**1) E-BE-8B — Báo cáo chấm công (làm trước, gắn pilot):**
- `rt.shift` (model + UI + ca mặc định) + đọc kênh/nhân viên từ `btd.dms.visits`/`dms_employees`.
- `rt.timesheet/report`: với mỗi NV × ngày trong kỳ, tổng hợp từ `rt.attendance`: Vào đầu (min check_in_at), Ra cuối (max check_out_at), Trễ (max(0, vào đầu − ca.start)), Sớm (max(0, ca.end − ra cuối)), T.Giờ (Σ worked_minutes), Công (T.Giờ / workday_minutes). Nhóm theo kênh/phòng ban; tô màu T7/CN.
- View Pug lưới (hàng=NV gồm 6 dòng con, cột=ngày 1..N) + bộ lọc Từ/Đến, chức danh, trạng thái NV, chấm công hôm nay + toggle "Danh sách" + **Xuất Excel** (`aspose.cells.node`).

**2) E-BE-8A — Dashboard tổng hợp:**
- `rt.dashboard/summary`: 2 khối (hôm nay/tháng này) × 6 chỉ số (Đơn hàng, Doanh số, Doanh thu, Thanh toán, Khách hàng, KH thêm mới) + so kỳ trước + %. Tái dùng logic `bt.saleman/report` + count `wh.customer`. Filter "Nhóm".
- `rt.dashboard/order_locations`: đơn hôm nay có toạ độ (từ `res.address`) → marker Goong.
- `rt.dashboard/staff_locations`: vị trí mới nhất mỗi NV từ `rt.track` + online/offline (≤15 phút) → marker + badge "N online / M offline".
- View Pug `dashboard.pug` (6 card × 2 khối + 2 bản đồ Goong).

## Quy tắc & DoD
- Schema mới qua migration; phân quyền `rt_view`/`rt_monitor`.
- DoD mỗi Epic: `npm test` (test công thức chấm công + summary), `npm run lint` sạch, commit Conventional Commits (vd `feat(route): timesheet report (E-BE-8B)`), đẩy nhánh DMS.

## DỪNG hỏi Tech Lead khi
- **Thiếu mapping `employee_id` (DMS) ↔ `user` (Lilog)** — cần để group chấm công/dashboard theo kênh (cùng mapping `import-dms.js` đã flag).
- Thiếu **Goong Maptiles key**.
- Định nghĩa **"Doanh số" vs "Doanh thu"** chưa rõ (map total_cost vs received/total_receivable) — xác nhận với nghiệp vụ.

Bắt đầu: đọc `08_BE_DASHBOARD_TIMESHEET.md`, xác nhận nhánh DMS, làm E-BE-8B trước. Sau mỗi Epic dừng tóm tắt + kết quả test.

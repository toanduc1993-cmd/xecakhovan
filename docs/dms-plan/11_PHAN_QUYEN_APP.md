# Phân quyền App đi tuyến — 2 nhóm user

> Áp dụng từ commit `feat(auth): gộp quyền App đi tuyến về 2 nhóm`.
> BE chỉ **định nghĩa** quyền; admin phải **gán** quyền vào role trong **Cài đặt → Users & Roles**.

## 1. Hai quyền cần biết

| Quyền (hiện trong bảng phân quyền) | id | Cho ai | Mở khoá gì |
|---|---|---|---|
| **App đi tuyến — CVKD (đi tuyến, viếng thăm, chấm công, đơn hàng)** | `rt_mobile` | Nhân viên CVKD dùng App | đồng bộ tuyến, today_route, viếng thăm/check-in, chấm công, tạo đơn, tạo KH mới, gửi GPS, KPI cá nhân |
| **Giám sát real-time (App + Web)** | `rt_monitor` | Quản lý / ASM | bảng giám sát, vị trí NV, điểm check-in, bảng công (timesheet), heatmap |

> Toàn bộ method App của cả `rt.*` (route) lẫn `bt.saleman/*` (btnet pilot) đã gom về **đúng 2 quyền này**. Trước đây App phải có 3 quyền chéo 2 module (`rt_mobile` + `bt_view` + `bt_create_order`) — nay **chỉ 1 quyền** `rt_mobile` là đủ cho CVKD.

## 2. Cách tạo role (gán linh hoạt)

Quyền độc lập → admin tự ghép vào role bất kỳ:

- **Role "CVKD App"** → tích **`rt_mobile`**.
- **Role "Quản lý / ASM"** → tích **`rt_mobile`** + **`rt_monitor`** (vừa thao tác App, vừa giám sát).
- **Role "Giám sát thuần"** (chỉ xem, không thao tác) → tích **`rt_monitor`**.
- Quản trị tuyến trên web (cài tuyến, phân công) → vẫn dùng `rt_view` / `rt_manage` / `rt_approve` như cũ.

## 3. ⚠ Việc phải làm sau khi deploy (re-grant)

Đổi hợp đồng quyền ⇒ tài khoản App **đang** được gán `bt_create_order` / `bt_view` sẽ **mất** quyền các method App. Phải gán lại:

1. Vào **Cài đặt → Users & Roles**.
2. Với role của CVKD trên App → **tích `rt_mobile`** (App đi tuyến — CVKD).
3. Với role quản lý/giám sát → **tích thêm `rt_monitor`**.
4. Lưu. Đăng xuất/đăng nhập lại App để nạp quyền mới (session cache theo footprint sẽ tự refresh khi quyền/role đổi).

> Quyền cũ `bt_create_order` không còn method nào tham chiếu (giữ định nghĩa để không vỡ dữ liệu role cũ), có thể bỏ tích khỏi role App cho gọn.

## 4. Bảng tra cứu method → quyền (sau thay đổi)

| Method (App gọi) | Module/Model | Quyền |
|---|---|---|
| sync_bootstrap, sync_delta, today_route, day_briefing, customer_360, daily_kpi, upload, customer_draft_create, customer_request_edit | rt.mobile | `rt_mobile` |
| open, save_step, close, list | rt.visit | `rt_mobile` |
| check_in, check_out, leave | rt.attendance | `rt_mobile` |
| write, push | rt.track | `rt_mobile` |
| request | rt.offroute | `rt_mobile` |
| forms, submit | rt.survey | `rt_mobile` |
| checkin, checkin_history, today_route, routes, customers, create_customer, kpi_report, create_order, cancel_order, preview, orders, read_order, report, attendance_check_in/out/leave | bt.saleman | `rt_mobile` |
| monitor_board, staff_locations, checkin_points, summary, order_locations | rt.dashboard | `rt_monitor` |
| monitor_board, staff_locations, checkin_points, timesheet | bt.saleman | `rt_monitor` |
| read, write, profile (màn quản trị saleman web) | bt.saleman | `bt_view` / `bt_manage` |

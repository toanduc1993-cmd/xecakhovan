# Panel chi tiết TUYẾN (Web Admin) — khảo sát DMS + hướng update

> Khảo sát trực tiếp panel chi tiết tuyến trên DMS (dms.btcom.vn/route → click tên tuyến, 23/06/2026, **chỉ đọc, không đụng dữ liệu**) + đối chiếu Lilog. Phạm vi: **BE web admin module "Quản lý đi tuyến"** (trang Quản lý tuyến). Bổ sung cho `22_ROUTE_FIELDS_GUIDE.md`: guide 22 thêm TRƯỜNG cấp tuyến; guide này dựng PANEL chi tiết tuyến dạng tab.

## 1. Khảo sát panel chi tiết tuyến của DMS

Click tên tuyến → panel mở (nút **Sửa / Xóa / Đóng**), tab trái:

| Tab | Nội dung DMS | Đối chiếu Lilog | Hướng |
|---|---|---|---|
| **Thông tin chung** | Mã tuyến · Tên tuyến · Nhóm (QNG) · Nhân viên · **Ngày đi tuyến** (Thứ 5) · **Ngày bắt đầu** (01/01/2018) · Trạng thái | `rt.route` (code, name, area, active) + cần thêm `region/visit_weekdays/start_date` (guide 22) | **DỰNG** (xem; sửa qua form guide 22) |
| **Khách hàng (N)** | Bảng KH của tuyến: Mã · Tên (+badge) · SĐT · Email · Loại KH · Nhóm KH · Khu vực · Địa chỉ · **Thứ tự VT** · **Tần suất W1/W2/W3/W4** (checkbox/tuần) · Xóa | `rt.route.line` (đã có customer, **seq**, tần suất/thứ) + `rt.customer.ext` (loại/khu vực) | **DỰNG** (data đã có) |
| **Bản đồ** | Danh sách KH (trái) + bản đồ (phải) vẽ **lộ trình nối điểm theo Thứ tự VT** (pin đánh số, polyline bám đường), "Đổi bản đồ", zoom | lat/lng ở `wh.customer`/`res.address` + Goong (đã dùng ở panel KH) | **DỰNG** (Goong directions theo seq) |
| **Lịch sử KH** | Nhật ký **thêm/bớt KH khỏi tuyến**: # · Mã KH · Khách hàng · Ngày · Người · Hành động ("Thêm") + tìm kiếm + lọc thời gian + **Xuất Excel** | `sys_log` trên `rt.route.line` (objectid = line/route) | **DỰNG** (đọc sys_log) |

### Phát hiện quan trọng
- **Tần suất hiển thị = W1/W2/W3/W4** (4 tuần trong tháng), mỗi tuần 1 checkbox. Đây là cách DMS thể hiện F1/F2/F4 ở **cấp dòng tuyến** (`rt.route.line`): chọn viếng tuần nào trong tháng. F1 = tick 1 tuần, F2 = 2 tuần, F4 = cả 4. Khớp với `lib/freq.js` của ta — chỉ là cách render khác (theo tuần thay vì theo nhãn F).
- **Thứ tự VT** = số thứ tự viếng thăm điểm bán trong tuyến (quyết định thứ tự pin + polyline trên bản đồ). Lilog `rt.route.line` đã có cột seq/thứ tự.
- **Lịch sử KH ở cấp TUYẾN** = log thêm/bớt điểm bán khỏi tuyến (khác với Lịch sử ở panel ĐIỂM BÁN = thay đổi thông tin KH). Hai lịch sử khác nguồn, đừng nhầm.

## 2. Hiện trạng Lilog (đã có gì)
- `rt.route` + `rt.route.line` (customer_id, **seq**, tần suất F*, thứ/weekday). `rt.route/list` đã có `saleman_names` + `point_count`.
- View `route-line.pug` (rt-line): lọc & quản lý điểm bán theo tuyến — **đã là tiền thân của tab "Khách hàng"**.
- Goong đã tích hợp ở panel điểm bán (guide 19/20) — tái dùng cho tab Bản đồ.
- `sys_log` tự audit mọi `write` → có sẵn nguồn cho tab Lịch sử KH.
- → Phần lớn **dữ liệu đã có**; việc chính là **gom vào 1 panel tab** giống DMS + bản đồ lộ trình + xuất Excel lịch sử.

## 3. Việc (BE web admin, module route)

### 3.1 View — panel chi tiết tuyến (tab trái)
- `views/route-list.pug`: click tên tuyến → mở **panel** dạng tab trái: **Thông tin chung · Khách hàng · Bản đồ · Lịch sử KH** + nút **Sửa · Đóng** (Sửa mở form tuyến của guide 22). Thay/đặt cạnh modal hiện tại.
- Tab **Thông tin chung**: hiển thị các trường tuyến (gồm trường mới guide 22: Vùng/Nhóm, Ngày đi tuyến, Ngày bắt đầu, badge "Không giới hạn").

### 3.2 Tab Khách hàng — `rt.route.js` / `rt.route.line`
- Method `route_points({ route })` → trả KH của tuyến gộp: `rt.route.line` (seq, tần suất/tuần, weekday) + `rt.customer.ext` (loại KH, khu vực, trạng thái) + `wh.customer` (tên, SĐT, email, địa chỉ).
- Render **Tần suất theo tuần W1–W4**: map F*/weekday hiện có → 4 ô tuần (helper `freqToWeeks(freq) → [bool,bool,bool,bool]`). Giữ data F* nguyên, chỉ đổi cách hiển thị cho khớp DMS. **UX/sửa giữ như hiện tại** (route-line) — không bắt buộc cho sửa inline tuần ở GĐ1.
- Cột: Mã · Tên · SĐT · Email · Loại KH · Nhóm KH · Khu vực · Địa chỉ · **Thứ tự VT** · **W1/W2/W3/W4**.

### 3.3 Tab Bản đồ — Goong directions theo thứ tự VT
- Lấy KH của tuyến có lat/lng (từ `wh.customer`/`res.address`), **sắp theo seq**, vẽ pin đánh số + polyline nối theo thứ tự (Goong Directions API đã dùng). Panel trái = danh sách KH (Mã/Tên/SĐT/Thứ tự VT), click → focus pin.
- KH thiếu toạ độ → bỏ qua khỏi polyline + đánh dấu "chưa có toạ độ" (đừng làm gãy bản đồ).

### 3.4 Tab Lịch sử KH — sys_log thêm/bớt điểm bán
- Method `route_point_history({ route, from, to, q })` → đọc `sys_log` các bản ghi `rt.route.line` thuộc route (action create/delete = Thêm/Xóa KH), trả `{ #, ma_kh, ten_kh, ngay (giờ VN utcOffset(7)), nguoi, hanh_dong }`. Lọc theo kỳ + tìm kiếm.
- Nút **Xuất Excel** (tái dùng cơ chế export có sẵn, hoặc CSV).

## 4. Test + DoD
- Test: `route_points` trả đúng KH + seq + tần suất tuần; `route_point_history` đọc đúng từ sys_log + lọc kỳ; map directions sắp đúng theo seq, bỏ KH thiếu toạ độ.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch; `npm run dev` kiểm: mở panel tuyến → 4 tab có dữ liệu, bản đồ vẽ lộ trình theo thứ tự, Lịch sử KH lọc kỳ + xuất Excel.
- **Ước lượng:** ~1.5–2 ngày BE (panel + tab Khách hàng/Bản đồ/Lịch sử; tái dùng route-line + Goong + sys_log có sẵn).

## 5. Quan hệ với các guide khác
- **Guide 22** (trường cấp tuyến) = nội dung tab "Thông tin chung" + form Sửa của panel này → làm 22 trước, panel này hiển thị các trường đó.
- **Guide 19/20** (panel chi tiết ĐIỂM BÁN) = panel cho từng KH; panel này là cho từng TUYẾN. Hai panel độc lập, dùng chung Goong + sys_log.

> Khảo sát DMS thực hiện read-only qua Claude in Chrome; đã đóng panel không bấm Sửa/Xóa/Lưu — không thay đổi dữ liệu DMS.

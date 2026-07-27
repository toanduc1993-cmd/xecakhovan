# Prompt — Agent BACKEND: Trường cấp tuyến + Panel chi tiết tuyến (web admin)

> Copy khối dưới dán vào Claude Code tại project **lilog1-prod**. Toàn bộ là BE web admin — KHÔNG đụng App. Gộp guide 22 (trường cấp tuyến) + guide 23 (panel chi tiết tuyến).

---

Bạn là agent Backend dự án Đi tuyến (Lilog, nhánh DMS). Làm 2 phần liên quan cho trang **Quản lý tuyến**: (A) thêm trường cấp tuyến theo `docs/dms-plan/22_ROUTE_FIELDS_GUIDE.md`, (B) dựng panel chi tiết tuyến 4 tab theo `docs/dms-plan/23_ROUTE_DETAIL_PANEL_GUIDE.md` (khảo sát từ DMS). Bám pattern code hiện có (`route-list.pug`, `route-line.pug`, `rt.route.js`, `rt.customer.ext` panel điểm bán, Goong + sys_log đã dùng). Xác nhận `git branch --show-current` = DMS. Làm phần A trước (panel tab "Thông tin chung" hiển thị các trường này), rồi phần B.

## Quyết định đã chốt
- **Giữ tần suất F1/F2/F4/F8 + thứ ở cấp ĐIỂM BÁN** (`rt.route.line`) — không đổi data. Panel chỉ ĐỔI CÁCH HIỂN THỊ tần suất sang W1–W4 (tuần trong tháng).
- Thêm ở cấp TUYẾN (`rt.route`): Vùng/Nhóm, **Không giới hạn**, Ngày đi tuyến (thứ mặc định), Ngày bắt đầu.
- Panel chi tiết tuyến = 4 tab DỰNG: Thông tin chung · Khách hàng · Bản đồ · Lịch sử KH. UX giữ như hiện tại; sửa tuyến qua form (phần A).
- Lịch sử KH ở panel TUYẾN = log thêm/bớt điểm bán khỏi tuyến (khác Lịch sử ở panel ĐIỂM BÁN = đổi thông tin KH).

---

## PHẦN A — Trường cấp tuyến (guide 22)

### A-1 · Migration `rt.route` thêm cột
```js
region:        { datatype: 'VARCHAR(50)',     label: 'Vùng/Nhóm' },
unlimited:     { datatype: DATATYPES.BOOLEAN, default: 'false', label: 'Không giới hạn' },
visit_weekdays:{ datatype: DATATYPES.JSONB,   label: 'Ngày đi tuyến (thứ)' }, // int[] 2..8; [0]/rỗng = không giới hạn
start_date:    { datatype: DATATYPES.DATE,    label: 'Ngày bắt đầu' },
```
(Người tạo/cập nhật: hiển thị từ `sys_log`, KHÔNG cần cột mới.)

### A-2 · Form + danh sách tuyến (`route-list.pug`)
- Modal tạo/sửa tuyến: thêm **Vùng/Nhóm** (text), **Không giới hạn** (checkbox), **Ngày đi tuyến** (multi-select thứ 2..CN; disable khi tick Không giới hạn), **Ngày bắt đầu** (date).
- Danh sách (`rt.route/list`): thêm cột **Vùng** + badge **"Không giới hạn"** khi `unlimited`.
- Khi `unlimited = true` → bỏ qua `visit_weekdays`.

### A-3 · Ngữ nghĩa "Không giới hạn"
- Tuyến `unlimited` → điểm bán check-in **bất kỳ ngày nào cũng tính ĐÚNG TUYẾN**; tần suất F* ở điểm bán vẫn áp dụng tính độ phủ.
- Tái dùng nền có sẵn: `lib/freq.js` `weekday = 0` đã là "không giới hạn" ở cấp line → khi tuyến `unlimited`, coi line như `weekday = [0]`.
- Nơi áp dụng: `today_route`/lịch hôm nay (hiện mọi ngày); cảnh báo `wrong_route`/cờ `is_offroute` KHÔNG tính sai tuyến.
- ⚠ **2 bảng tuyến:** web admin `rt.route`/`rt.route.line`; App pilot `today_route` đọc `bt_saleman_route` (cột `day_of_week`). Để cờ `unlimited` có hiệu lực phía App cần truyền cờ vào luồng pilot (thêm cột `unlimited` vào `bt_saleman_route` sync từ rt.route, hoặc join `rt.route`). **Xác nhận đường dữ liệu trước khi nối; nếu phức tạp → làm web admin (A-1/A-2) trước, phần nối App đánh dấu TODO.**

---

## PHẦN B — Panel chi tiết tuyến (guide 23)

### B-1 · View — panel tab trái (`route-list.pug`)
- Click tên tuyến → mở **panel** tab trái: **Thông tin chung · Khách hàng · Bản đồ · Lịch sử KH** + nút **Sửa · Đóng** (Sửa mở form tuyến phần A).
- Tab **Thông tin chung**: hiển thị trường tuyến gồm trường mới phần A (Vùng/Nhóm, Ngày đi tuyến, Ngày bắt đầu, badge "Không giới hạn"), Nhân viên, Trạng thái, Tổng số KH.

### B-2 · Tab Khách hàng — `rt.route.js`
- Method `route_points({ route })` → KH của tuyến gộp: `rt.route.line` (seq/Thứ tự VT, tần suất F*, weekday) + `rt.customer.ext` (loại KH, khu vực, trạng thái) + `wh.customer` (tên, SĐT, email, địa chỉ, nhóm).
- Render **Tần suất theo tuần W1/W2/W3/W4**: helper `freqToWeeks(freq, weekday) → [bool×4]` map F*/weekday hiện có sang 4 ô tuần (F1=1 tuần, F2=2, F4=4). **Giữ data F* nguyên** — chỉ đổi hiển thị.
- Cột: Mã · Tên · SĐT · Email · Loại KH · Nhóm KH · Khu vực · Địa chỉ · **Thứ tự VT** · **W1/W2/W3/W4**. (GĐ1 không bắt buộc sửa inline tuần.)

### B-3 · Tab Bản đồ — Goong directions theo Thứ tự VT
- Lấy KH có lat/lng (`wh.customer`/`res.address`), **sắp theo seq**, vẽ pin đánh số + polyline nối theo thứ tự (Goong Directions API đã dùng ở panel điểm bán). Panel trái = danh sách KH (Mã/Tên/SĐT/Thứ tự VT), click → focus pin.
- KH thiếu toạ độ → bỏ khỏi polyline + đánh dấu "chưa có toạ độ" (đừng làm gãy bản đồ).

### B-4 · Tab Lịch sử KH — sys_log thêm/bớt điểm bán
- Method `route_point_history({ route, from, to, q })` → đọc `sys_log` bản ghi `rt.route.line` thuộc route (action create/delete = Thêm/Xóa KH), trả `{ #, ma_kh, ten_kh, ngay (giờ VN utcOffset(7)), nguoi, hanh_dong }`. Lọc kỳ + tìm kiếm.
- Nút **Xuất Excel** (tái dùng cơ chế export sẵn có, hoặc CSV).

---

## Test + DoD
- Test: `rt.route.write`/`list` có trường mới (`unlimited=true` → bỏ qua `visit_weekdays`); `route_points` trả đúng KH + seq + tần suất tuần (`freqToWeeks` đúng F1/F2/F4); `route_point_history` đọc đúng sys_log + lọc kỳ; map sắp đúng theo seq + bỏ KH thiếu toạ độ.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh; `npm run lint` sạch; `npm run dev` kiểm: form tuyến có trường mới + badge "Không giới hạn"; panel tuyến mở 4 tab có dữ liệu; bản đồ vẽ lộ trình theo thứ tự; Lịch sử KH lọc kỳ + xuất Excel.
- Commit tách theo phần (vd `feat(route): trường cấp tuyến + không giới hạn (#22)`, `feat(route): panel chi tiết tuyến — tab Khách hàng (W1-W4)`, `feat(route): tab Bản đồ lộ trình Goong`, `feat(route): tab Lịch sử KH + xuất Excel`). Đẩy nhánh DMS.
- Kết thúc: tóm tắt thay đổi + kết quả test/lint + ghi rõ phần nối App "không giới hạn" làm hay đánh TODO.

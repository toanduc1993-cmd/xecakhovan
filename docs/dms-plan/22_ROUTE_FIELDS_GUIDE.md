# Hướng dẫn: Bổ sung trường cấp tuyến cho "Quản lý tuyến" (tham khảo DMS)

> BE web admin (module route). Tham khảo `Quản lý tuyến` của DMS. **Giữ tần suất F1/F2/F4/F8 ở điểm bán** + thêm trường cấp tuyến, gồm **"Không giới hạn"**. UX giữ như hiện tại.

## Khảo sát DMS — trường của một tuyến
Mã tuyến · Tên tuyến · **Nhóm/Vùng** · **Nhân viên** · **Ngày đi tuyến** (thứ / "Không giới hạn") · **Ngày bắt đầu** · Trạng thái · Tổng số KH · Người tạo/cập nhật. Tab: Khách hàng (gán KH), Bản đồ, Lịch sử KH.

## Hiện trạng Lilog
- `rt.route`: code, name, **area**, active, meta. NV qua `rt.route.assignment`; tần suất/thứ qua `rt.route.line` (per điểm bán). `rt.route/list` đã có `saleman_names` + `point_count`.
- **Nền "không giới hạn" đã có:** `lib/freq.js` quy ước `weekday = 0` = không giới hạn; `normalizeWeekdays([0,...]) → [0]`.

## Quyết định (đã chốt)
- **Giữ tần suất F1/F2/F4/F8 + thứ ở cấp ĐIỂM BÁN** (`rt.route.line`) — không đổi.
- **Thêm ở cấp TUYẾN** (`rt.route`): Vùng/Nhóm, **Không giới hạn**, Ngày đi tuyến (thứ mặc định), Ngày bắt đầu, hiển thị Người tạo/cập nhật.

---

## Việc

### 1. Migration `rt.route` — thêm cột
```js
region:        { datatype: 'VARCHAR(50)',     label: 'Vùng/Nhóm' },
unlimited:     { datatype: DATATYPES.BOOLEAN, default: 'false', label: 'Không giới hạn' },
visit_weekdays:{ datatype: DATATYPES.JSONB,   label: 'Ngày đi tuyến (thứ)' }, // int[] 2..8; [0]/rỗng = không giới hạn
start_date:    { datatype: DATATYPES.DATE,    label: 'Ngày bắt đầu' },
```
(Người tạo/cập nhật: hiển thị từ `sys_log` như #9 cho điểm bán — KHÔNG cần cột mới; hoặc thêm `created_by`/`updated_by` nếu muốn đơn giản hoá hiển thị.)

### 2. Form + danh sách tuyến (`route-list.pug`)
- Modal tạo/sửa tuyến: thêm **Vùng/Nhóm** (text), **Không giới hạn** (checkbox), **Ngày đi tuyến** (multi-select thứ 2..CN; disable khi tick Không giới hạn), **Ngày bắt đầu** (date).
- Danh sách (`rt.route/list`): thêm cột **Vùng** + badge **"Không giới hạn"** khi `unlimited`; (tuỳ chọn) cột Ngày bắt đầu, Người tạo/cập nhật.
- Khi `unlimited = true` → bỏ qua `visit_weekdays` (mọi ngày đều đúng tuyến).

### 3. Ngữ nghĩa "Không giới hạn" + nối nghiệp vụ
- **Ý nghĩa:** điểm bán thuộc tuyến `unlimited` → check-in **bất kỳ ngày nào cũng tính ĐÚNG TUYẾN** (khớp tài liệu gốc "Tuyến không giới hạn"); tần suất F* ở điểm bán vẫn áp dụng để tính độ phủ.
- **Tái dùng nền có sẵn:** `weekday = 0` (lib/freq.js) đã là "không giới hạn" ở cấp line. Khi tuyến `unlimited`, coi các line của tuyến như `weekday = [0]`.
- **Nơi áp dụng:**
  - `today_route` / lịch hôm nay: tuyến `unlimited` → điểm bán hiện **mọi ngày** (không lọc theo thứ).
  - Cảnh báo `wrong_route` (`rt.alert`/`rt.track`) + cờ `is_offroute` (`rt.visit/open`): điểm bán thuộc tuyến `unlimited` KHÔNG bị tính sai tuyến dù check-in khác ngày.
- ⚠ **Lưu ý 2 bảng tuyến:** web admin dùng `rt.route`/`rt.route.line`, còn App pilot `today_route` đọc `bt_saleman_route` (cột `day_of_week`). Để cờ `unlimited` có hiệu lực phía App, cần **truyền cờ này vào luồng pilot**: hoặc thêm cột `unlimited` vào `bt_saleman_route` (sync từ rt.route), hoặc `today_route` join `rt.route` để biết tuyến không giới hạn. Agent xác nhận đường dữ liệu trước khi nối; nếu phức tạp → làm phần web admin (việc 1–2) trước, phần nối App đánh dấu TODO.

### 4. Test
- `rt.route.write`/`list` có các trường mới; `unlimited=true` thì `visit_weekdays` được bỏ qua.
- (Nếu nối nghiệp vụ) today_route/on-route: tuyến không giới hạn → điểm bán đúng tuyến mọi ngày.

## DoD & ước lượng
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch; `npm run dev` kiểm form/list tuyến có trường mới.
- **Ước lượng:** web admin (việc 1–2) ~0.5 ngày; nối nghiệp vụ "không giới hạn" vào today_route/App ~0.5 ngày (tuỳ đường dữ liệu).

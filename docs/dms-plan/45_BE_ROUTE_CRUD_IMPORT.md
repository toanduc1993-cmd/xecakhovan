# Prompt — Agent BACKEND (lilog1-prod): Quản lý tuyến — Xóa tuyến + Import tuyến

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **THUẦN BE** — không đụng App.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Bổ sung **Xóa** và **Import** cho màn **Quản lý tuyến**.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/route-crud-import` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Hiện trạng (đã xác minh — KHÔNG cần rà lại)
`modules/route/views/route-list.pug` có: **Tạo tuyến** · **Sửa** (panel) · **Sao chép**.
**THIẾU: Xóa tuyến · Import tuyến.** Model `rt.route` cũng chưa có method import.

## Quyết định đã chốt (user)
- **Xóa tuyến = XÓA CỨNG** (không phải "ngừng hoạt động").
- Phần **tối ưu lộ trình theo toạ độ kho hàng → LÀM SAU**. **KHÔNG đụng** `optimize()` / `_distance_matrix` / `wh.warehouse` trong lần này.

---

# PHẦN A — Xóa tuyến (xóa cứng)

## Ràng buộc CSDL (đã xác minh — xóa cứng AN TOÀN về FK)
| Bảng | Quan hệ tới `rt.route` | Khi xóa tuyến |
|---|---|---|
| `rt_route_line` (điểm bán trong tuyến) | `ondelete: CASCADE` | tự xóa theo |
| `rt_route_assignment` (phân công NV) | `ondelete: CASCADE` | tự xóa theo |
| `rt_visit.route_line` (lịch sử viếng thăm) | `ondelete: SET NULL` | **lịch sử GIỮ NGUYÊN**, chỉ mất liên kết tuyến |

## 🚨 CÁI BẪY PHẢI XỬ LÝ — tombstone
Xóa **CASCADE diễn ra ở tầng CSDL** → **KHÔNG đi qua `rt.route.line.remove()`** → **tombstone KHÔNG được ghi**.

Mà tombstone chính là thứ báo cho App biết *"điểm bán này đã bị gỡ khỏi tuyến"* khi `sync_delta`. Nếu thiếu:
→ **App của sale VẪN GIỮ nguyên các KH đó trong tuyến** dù tuyến đã bị xóa trên BE. **KH ma, không cách nào gỡ.**

### Việc A-1 · `rt.route.remove()` — override, xóa ĐÚNG THỨ TỰ
```js
async remove(domains, options) {
    // 1. Lấy các route sắp xóa
    // 2. Với mỗi route: gỡ các rt_route_line QUA MODEL (rt.route.line.remove)
    //    → ghi tombstone → App tự gỡ điểm khi đồng bộ
    // 3. Gỡ rt_route_assignment (qua model, để ghi sys_log)
    // 4. MỚI xóa rt_route
}
```
- **KHÔNG dựa vào CASCADE của DB để dọn `rt_route_line`** — phải gỡ qua model trước.
- Ghi **`sys_log`** hành động xóa tuyến (ai, khi nào, tuyến nào, kèm số điểm bán bị gỡ) — tuyến đã xóa thì không tra ngược được nữa, log là dấu vết duy nhất.

### Việc A-2 · View `route-list.pug` — nút Xóa + hộp xác nhận CÓ SỐ LIỆU
- Thêm nút **Xóa** (mỗi dòng tuyến và/hoặc trong panel chi tiết).
- **Hộp xác nhận phải nêu rõ hậu quả bằng SỐ THẬT** (gọi BE lấy trước khi hỏi):
  > *"Xóa tuyến **{mã} — {tên}**?
  > · **{N} điểm bán** sẽ bị gỡ khỏi tuyến (điểm bán vẫn còn trong hệ thống)
  > · **{M} phân công nhân viên** sẽ bị xóa
  > · **{K} lượt viếng thăm** đã ghi nhận sẽ **mất liên kết với tuyến** (lịch sử vẫn giữ)
  > Thao tác này **KHÔNG hoàn tác được**."*
- **Đừng dùng `confirm()` trống rỗng** — admin phải thấy mình đang xóa cái gì.
- **KHÔNG xóa được** khi tuyến đang có **viếng thăm dở (đang mở)** → chặn, báo rõ.

### Việc A-3 · Endpoint đếm hậu quả
- `rt.route.delete_preview({ id })` (quyền `MANAGE`) → `{ point_count, assignment_count, visit_count, has_open_visit }` → view dùng để dựng hộp xác nhận.

---

# PHẦN B — Import tuyến (Excel)

## Việc B-1 · Bám ĐÚNG khuôn import đã có
Hệ thống **đã có 2 luồng import chạy tốt** — **bê nguyên khuôn, đừng sáng tạo**:
- `ctrl.import_lines` (điểm bán trong tuyến) — có **dry-run xem trước**, resolve theo mã, báo lỗi từng dòng.
- `ctrl.import_points` (điểm bán).

## Việc B-2 · `ctrl.import_routes` — import TUYẾN
Cột Excel (khớp form tạo tuyến hiện có):
| Cột | Bắt buộc | Ghi chú |
|---|---|---|
| Mã tuyến | ✅ | **trùng mã → BỎ QUA** (không ghi đè) |
| Tên tuyến | ✅ | |
| Vùng/Nhóm (`region`) | ❌ | |
| Địa bàn (`area`) | ❌ | |
| Nhân viên phụ trách | ❌ | theo **username** hoặc mã NV → tạo `rt_route_assignment` |
| Ngày đi tuyến (`visit_weekdays`) | ❌ | vd `2,4,6`; rỗng/`0` = không giới hạn |
| Ngày bắt đầu (`start_date`) | ❌ | |
| Không giới hạn (`unlimited`) | ❌ | |
| Trạng thái (`active`) | ❌ | mặc định Hoạt động |

**Bắt buộc có:**
- **Dry-run xem trước**: trả `preview` từng dòng (`create` / `skip` trùng mã / `error` + lý do) + `summary` (sẽ tạo / bỏ qua / lỗi). **KHÔNG ghi gì khi dry-run.**
- **Xác nhận rồi mới ghi** (đúng như luồng import hiện có).
- **Không tìm thấy nhân viên** → dòng đó vẫn tạo tuyến nhưng **không gán NV** + ghi cảnh báo (đừng chặn cả file).
- Báo lỗi **theo từng dòng** (số dòng + mã tuyến + lý do), không ném lỗi chung chung.

## Việc B-3 · Mẫu Excel tải về
- Nút **"Tải mẫu"** — tái dùng cơ chế đã có ở `lib/line_template.js` (header tiếng Việt + dòng hướng dẫn + border).

## Việc B-4 · View
- Thêm nút **Import** + **Tải mẫu** ở đầu màn Quản lý tuyến (cạnh "Tạo tuyến"), theo **đúng UX của màn Điểm bán trong tuyến** (upload → modal xem trước → xác nhận).

---

## ⚠️ Bắt buộc: kiểm `res.body.ok` ở frontend
Nếu view mới gọi `common-model-execute`: **PHẢI kiểm `res.body.ok`** trước khi báo thành công. BE trả **HTTP 200 kể cả khi lỗi** (`{ok:false, message}`) → không kiểm là **báo thành công giả** (lỗi này đã từng xảy ra ở màn Phê duyệt). Nếu đã có helper `callModel` dùng chung thì **dùng helper đó**.

## ⛔ KHÔNG làm trong lần này
- **KHÔNG đụng** `optimize()`, `_distance_matrix`, `route_directions`, `wh.warehouse`. Việc **lấy toạ độ kho làm mốc tối ưu** sẽ làm ở đợt sau.

## Test + DoD
**PHẦN A:**
- 🔺 **Test tombstone (quan trọng nhất):** xóa tuyến có **3 điểm bán** → **3 tombstone `rt.route.line` được ghi** → App `sync_delta` **gỡ đúng 3 điểm** khỏi tuyến local.
- Xóa tuyến → `rt_route_line` + `rt_route_assignment` của tuyến đó **hết sạch**; **`rt_visit` VẪN CÒN** (chỉ `route_line = null`).
- Tuyến có **viếng thăm đang mở** → **chặn xóa**, báo rõ.
- `delete_preview` trả đúng số điểm bán / phân công / lượt viếng thăm.
- `sys_log` có bản ghi xóa tuyến.

**PHẦN B:**
- `import_routes` dry-run → **KHÔNG ghi gì**, trả preview + summary đúng.
- Trùng mã tuyến → **skip**, không ghi đè.
- NV không tìm thấy → tuyến vẫn tạo, **không gán NV**, có cảnh báo.
- File có dòng lỗi → **các dòng hợp lệ vẫn nhập được**, dòng lỗi báo rõ số dòng + lý do.
- Import xong → tuyến hiện ở danh sách, gán NV đúng, `visit_weekdays` parse đúng.

**Chung:**
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- `npm run dev` kiểm tay: xóa tuyến (hộp xác nhận có số liệu thật) · tải mẫu · import file → xem trước → xác nhận → tuyến vào danh sách.
- Commit tách: `feat(route): xóa tuyến (tombstone + sys_log + xác nhận có số liệu)`, `feat(route): import tuyến từ Excel (dry-run + mẫu)`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **xác nhận tombstone được ghi khi xóa tuyến** (không dựa vào CASCADE).

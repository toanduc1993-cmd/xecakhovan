# Prompt — Agent BACKEND: Xử lý phản hồi test #1–#6 (Quản lý tuyến / Điểm bán)

> Copy khối dưới dán vào Claude Code tại project **lilog1-prod**. Toàn bộ là BE — KHÔNG đụng App.

---

Bạn là agent Backend dự án Đi tuyến (Lilog, nhánh DMS). Xử lý phản hồi test #1–#6 theo `docs/dms-plan/17_FIX_1_6_GUIDE.md`. Bám pattern code hiện có (đặc biệt `points.pug` / `rt.customer.ext.points` đã chạy tốt). KHÔNG đổi nghiệp vụ ngoài danh sách. Xác nhận `git branch --show-current` = DMS.

## #5 — Mã tuyến: khóa sửa + chống trùng (làm trước, nhanh)
- `views/route-list.pug` (modal): ô Mã `:readonly="!!modal.form.id"` + chú thích "Không sửa được mã sau khi tạo"; tạo mới vẫn nhập được.
- `models/rt.route.js` `write()`: tạo mới → kiểm trùng `code` chủ động, ném lỗi thân thiện `Mã tuyến "<code>" đã tồn tại`; update → KHÔNG cho đổi `code`. Không để lộ lỗi unique thô.

## #1 + #2 + #4 — Danh sách tuyến: cột NV phụ trách + Số điểm bán + Trạng thái
- `models/rt.route.js`: thêm method `list({q,limit,offset})` trả `{rows,total,limit,offset}`; mỗi row có `saleman_names` (từ `rt.route.assignment` đang hiệu lực, include `saleman.name`) + `point_count` (đếm `rt.route.line` active theo route) + `active`. Helper `_salemen_by_route(ids)`, `_point_count_by_route(ids)` (xem guide #1/#2).
- `views/route-list.pug`: chuyển danh sách sang **custom fetch** (giống points.pug) gọi `rt.route/list`; cột: Mã · Tên tuyến · Địa bàn · **NV phụ trách** · **Số điểm bán** · **Trạng thái** (badge "Đang dùng"/"Đã khóa") · thao tác. **Giữ nguyên** create/edit/save/copy (chỉ đổi `_read()`→`load()`); thêm phân trang.

## #3 — Drill-down xem điểm bán của tuyến
- `route-list.pug`: mỗi hàng thêm nút **"Xem điểm bán"** → `#{url('rt-line')}?route=<item.id>`.
- `route-line.pug`: lúc `created` đọc query `route` từ URL → set `routeFilter` + gọi `onRoute()` (cơ chế lọc theo tuyến đã có).

## #6 — Quản lý điểm bán: lọc "Chưa gán tuyến"
- `models/rt.customer.ext.js` `points(arg)`: nhận `arg.route_status` ∈ `all|assigned|unassigned`; lọc ở mức truy vấn theo việc KH có/không bản ghi `rt.route.line` (ưu tiên SQL `NOT EXISTS` thay vì nhồi mảng id lớn).
- `views/points.pug`: thêm dropdown **Tất cả / Đã gán tuyến / Chưa gán tuyến** → truyền `route_status` vào `load()`.

## Test + DoD
- Test: `rt.route.list` (rows có `saleman_names`+`point_count`); chống trùng mã (tạo trùng → lỗi rõ, update không đổi mã); `points()` lọc `route_status` (unassigned chỉ KH không thuộc tuyến).
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh; `npm run lint` sạch; `npm run dev` kiểm trực quan: danh sách tuyến có cột NV/Số điểm/Trạng thái, nút "Xem điểm bán" mở đúng tuyến, sửa tuyến không đổi được mã, Điểm bán lọc "Chưa gán tuyến".
- Commit tách theo mục (vd `fix(route): khóa mã tuyến + chống trùng (#5)`, `feat(route): cột NV phụ trách + số điểm bán (#1,#2,#4)`, `feat(route): drill-down điểm bán theo tuyến (#3)`, `feat(route): lọc chưa gán tuyến (#6)`) lên nhánh DMS.
- Kết thúc: tóm tắt thay đổi + kết quả test/lint.

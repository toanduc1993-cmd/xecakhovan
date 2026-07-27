# Prompt — Agent BACKEND: Xử lý phản hồi test #8–#12 (chạy TRƯỚC App)

> Copy khối dưới dán vào Claude Code tại project **lilog1-prod**.

---

Bạn là agent Backend dự án Đi tuyến (Lilog, nhánh DMS). Xử lý phản hồi test #8–#12 theo `docs/dms-plan/15_FIX_8_12_GUIDE.md`. Bám pattern code hiện có, KHÔNG đổi nghiệp vụ ngoài danh sách.

## 0. Chuẩn bị
- Đọc `docs/dms-plan/15_FIX_8_12_GUIDE.md`. Xác nhận `git branch --show-current` = DMS.
- Tham chiếu: `modules/route/controller.js`, `views/audit.pug`, `views/points.pug`, `models/rt.customer.ext.js`, `models/rt.visit.js`, `lib/settings.js`, `index.js`. Màn setting bám đúng pattern màn **display-photos** (B4) đã có.

## #8 — Audit: thời gian tiếng Việt
- `controller.js → ctrl.audit`: map logs thêm `created_at_vi = moment(l.created_at).utcOffset(7).format('DD/MM/YYYY HH:mm:ss')`. `views/audit.pug`: dùng `created_at_vi`. Rà các datetime thô server-side khác trong module → format tương tự.

## #9 — Quản lý điểm bán: lịch sử tạo/sửa/người cập nhật
- `models/rt.customer.ext.js` (`points()` + `buildPointRows`): thêm khoá `'Ngày tạo'`, `'Cập nhật'` (format VN từ `created_at`/`updated_at`), `'Người cập nhật'` (từ `updated_by` nếu có, hoặc bản ghi `sys.log` mới nhất theo `objectid=id`; nếu nặng để "—").
- `views/points.pug`: thêm các tên cột mới vào mảng Vue `columns`.

## #10 — Trạng thái: ĐÃ CÓ cột "Trạng thái"
- KHÔNG thêm cột mới. Chỉ đảm bảo giá trị hiển thị rõ ("Đang hoạt động"/"Ngừng hoạt động"). Gộp khi làm #9/#11.

## #11 — Điểm bán: viếng thăm gần nhất + định vị
- `rt.customer.ext.points()`: thêm `address.lat`,`address.lng` vào query; thêm 1 truy vấn theo lô `custIds` lấy MAX `checkin_at` mỗi KH từ `bt_saleman_checkin`. `buildPointRows`: thêm khoá `'Lần thăm gần nhất'` (format VN / "Chưa thăm") + `'Định vị'` (lat,lng hoặc link bản đồ; trống nếu thiếu toạ độ).
- `views/points.pug`: thêm 2 cột vào `columns`.

## #12 — Thời gian viếng thăm tối thiểu (màn setting + ép check-out)
**12A · Setting + màn cấu hình (menu Cài đặt):**
- `lib/settings.js`: thêm `route.min_visit_enforce` (datatype string, default `'warn'`) vào `DEFAULT_SETTINGS`; thêm `min_visit_enforce: String(get('route.min_visit_enforce')||'warn')` vào `buildRules`.
- `index.js`: route `rt.get('rt-visit-time','/settings/visit-time',controller.visit_time)` + `rt.post('rt-visit-time-save','/settings/visit-time',controller.visit_time_save)`; menu `{ parent:'rt-settings-group', id:'rt-visit-time', url:'rt-visit-time', text:'Thời gian viếng thăm', p:p.MANAGE }`.
- `controller.js`: `visit_time` (render min/max/enforce từ `res.setting`) + `visit_time_save` (validate số ≥0, min≤max, enforce∈{block,warn}, `Setting.write` 3 key). Xem code mẫu guide 12A.
- `views/visit-time.pug`: form Thời gian tối thiểu (phút) + tối đa (phút) + lựa chọn "Khi chưa đủ tối thiểu lúc check-out: Chỉ cảnh báo / Chặn check-out"; banner "Đã lưu" khi `?saved=1` (layout giống `display-photos.pug`).

**12B · Ép ở `rt.visit/close`:**
- Sau khi tính `duration`: đọc `rules.min_minutes_at_point` + `rules.min_visit_enforce`. Nếu `min>0 && duration<min`: `block` → `throw new Error('Chưa đủ thời gian tối thiểu tại điểm (X/Y phút)...')` (KHÔNG đóng); `warn` → vẫn đóng, trả thêm `{ warning:'under_min', min_minutes }`.

## Test + DoD
- Test mới: audit `created_at_vi`; `points()` có cột mới; `visit_time_save` validate; `close` block-throw / warn-trả cảnh báo / đủ giờ đóng bình thường; `buildRules` có `min_visit_enforce`.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh; `npm run lint` sạch; `npm run dev` kiểm: audit giờ VN, Điểm bán cột mới, menu **Cài đặt → Thời gian viếng thăm** lưu được, check-out chặn/cảnh báo đúng chế độ.
- Commit tách bạch theo mục (vd `fix(route): audit giờ VN (#8)`, `feat(route): cột lịch sử/viếng thăm điểm bán (#9,#11)`, `feat(route): màn Thời gian viếng thăm + ép check-out (#12)`). Đẩy nhánh DMS.
- Kết thúc: xác nhận `rules` nay có `min_visit_enforce` để App (#12C) đọc; tóm tắt thay đổi.

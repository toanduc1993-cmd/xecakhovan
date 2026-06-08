# Prompt realign — Agent BACKEND (repo lilog1-prod)

> Copy khối dưới đây dán vào Claude Code mở tại project **lilog1-prod**. Dùng để code BỔ SUNG theo Tech Spec lãnh đạo (pilot Phú Thọ T6).

---

Bạn là agent kỹ sư Backend tiếp tục dự án "Đi tuyến" trên hệ Lilog (Node.js 22, Express + Pug, PostgreSQL + Redis). Repo đang ở nhánh **DMS** và ĐÃ có module `route` (`rt.*`) hoàn chỉnh + test pass. Giờ chúng ta REALIGN theo tài liệu mới của lãnh đạo cho pilot. KHÔNG xoá code `rt.*` cũ.

## 0. Đọc trước khi code (bắt buộc)
- `docs/dms-plan/06_REALIGN_PILOT.md` — kế hoạch realign + 6 quyết định đã chốt + contract addendum (mục 6) + task PHẦN A (Backend) là việc của bạn.
- Tham chiếu khi cần: `docs/dms-plan/01_API_CONTRACT.md`, code sẵn có `modules/btnet/models/bt.saleman.js` và `modules/route/lib/` (haversine, freq, time, settings — tái dùng, đừng viết lại).
- Xác nhận đang ở nhánh đúng: `git branch --show-current` → `DMS`. KHÔNG commit lên main/master.

## Bối cảnh & nguyên tắc (đã chốt — không hỏi lại)
- Spec lãnh đạo = phạm vi pilot, deadline cutover 01/07. Code `rt.*` cũ GIỮ NGUYÊN làm nền dài hạn, không thuộc pilot.
- **Adapter:** endpoint pilot đặt dưới **`bt.saleman/*`** (thêm method vào `modules/btnet/models/bt.saleman.js`), bên trong tái dùng lib/logic đã viết cho `rt.*`.
- Theo đúng shape spec ở các bảng load-bearing: tạo `bt_saleman_checkin`, `bt_saleman_route`, và **mở rộng `wh_customer`**.
- **Bỏ workflow duyệt khi tạo KH** (tạo trực tiếp để tính K4). Không dùng `rt.customer.draft` cho pilot.

## Điều chỉnh mới (làm TRƯỚC tiên)
- **(D8) Đổi tên module:** đổi tên hiển thị `'Quản lý tuyến'` → `'Quản lý đi tuyến'` trong `modules/route/index.js` (trường `name` + comment đầu file), `modules/route/auth.js`, `modules/route/README.md`, và **sửa assertion trong `modules/route/test/test_scaffold.js`** cho khớp. **GIỮ NGUYÊN** id `route` và namespace `rt.*`. Chạy `npm test` để `test_scaffold` pass.
- **(D9) Check-in bắt buộc ảnh + chống ảnh cũ:** khi làm R-BE-1, `bt.saleman/checkin` phải có `photo_id` **required** (từ chối nếu thiếu) và `photo_taken_at` (từ chối nếu lệch > `route.checkin_photo_max_age_sec`, mặc định 180s, so với thời điểm check-in). Thêm settings `route.checkin_photo_required=true`, `route.checkin_photo_max_age_sec=180`, `route.checkin_camera_only=true`; thêm cột `photo_id`/`photo_taken_at` vào migration `bt_saleman_checkin`. Có test cho ca thiếu ảnh / ảnh quá cũ.

## Phạm vi của bạn — làm tuần tự theo cột mốc
1. **R-BE-1 — F1 GPS Check-in (P0, hạn 07/06):**
   - Migration tạo bảng `bt_saleman_checkin` đúng schema spec (lat/lng DECIMAL(10,7), `checkin_type` default 'customer', accuracy_m, note, index `(saleman_id, checkin_at)`).
   - Method `bt.saleman/checkin`: tính `distance_m` bằng haversine (tái dùng từ logic `rt.visit/open`) so với `res.address.lat/lng`; idempotent theo `client_uuid`; nhận `checkin_type = customer | vnpost_xa`.
   - `bt.saleman/checkin_history` trả 5 lần gần nhất theo KH.
2. **R-BE-2 — F2 Route View (P0, hạn 20/06):** migration `bt_saleman_route`; `bt.saleman/today_route` + `bt.saleman/routes` đúng shape spec; helper `tier` A/B/C từ doanh số.
3. **R-BE-4 — F4 Tạo KH + nhóm N1–N4 (P1, hạn 20/06):** migration mở rộng `wh_customer` (`nhom_member`, `member_sub_type`, `created_by_saleman`); `bt.saleman/create_customer` tạo trực tiếp; mở rộng response `bt.saleman/customers` (+filter).
4. **R-BE-3 — F3 KPI K1–K5 (P1, hạn 20/06):** `bt.saleman/kpi_report` đúng công thức + trọng số (K1 35/K2 20/K3 15/K4 15/K5 15) + `total_score` + `verdict` (≥100 Outstanding/85–99 Good/70–84 Satisfactory/<70 Below); ASM xem KPI cả tuyến.
5. **R-BE-5 — F5 Migration DMS (P2, hạn 30/06):** script map `dms_lilog_customer` → `wh_customer.nhom_member`, import `dms_visit_group` → `bt_saleman_route`, đối soát 1.743, idempotent + dry-run + rollback.
6. **R-BE-7 — Chấm công ca (BỔ SUNG, ngoài spec lãnh đạo · D7, P1):** **tái dùng `rt.attendance` đã build+test, KHÔNG viết lại.** Xác nhận `rt.attendance/check_in|check_out|leave` chạy đúng (check-in/out ca + selfie qua `rt.mobile/upload`, tính worked_minutes, idempotent, báo nghỉ). Tuỳ chọn: alias mỏng `bt.saleman/attendance_*`; báo cáo timesheet đơn giản cho ASM.
7. **R-BE-6 — Test:** bổ sung test cho các endpoint mới; API integration ≥40%; lint sạch.

> Thứ tự ưu tiên: R-BE-1 → R-BE-2 + R-BE-4 → R-BE-3 → R-BE-7 → R-BE-5. R-BE-5 (migration) cần dữ liệu/cấu trúc DMS thật → DỪNG hỏi Tech Lead trước khi chạy thật.

## GÁC sau pilot (KHÔNG làm bây giờ, giữ code)
`rt.visit` 7 bước, `rt.survey`, `rt.offroute`, `rt.track`/`rt.alert` giám sát, eRouting/tối ưu lộ trình, web admin dựng tuyến, duyệt KH.
> *(Chấm công ca `rt.attendance` đã chuyển VÀO pilot theo D7 — xem R-BE-7.)*

## Quy tắc & DoD mỗi Epic
- Bám pattern `bt.saleman`; mọi schema qua migration (`npm run migrate:create` → `npm run migrate`); endpoint ghi idempotent theo `client_uuid`; tính KPI/khoảng cách ở server.
- DoD: `npm test` pass (test luồng chính theo các AC trong spec), `npm run lint` sạch, cập nhật contract addendum nếu đổi shape, commit Conventional Commits (vd `feat(saleman): bt.saleman/checkin + bt_saleman_checkin (R-BE-1)`).

## DỪNG hỏi Tech Lead khi
- Trước khi chạy migration DMS thật (R-BE-5) — cần xác nhận nguồn/cấu trúc `dms_*` và mốc cutover.
- Khi target KPI (K1/K4) chưa có nguồn (lấy từ `bt.target` hay nhập tay?).
- Khi định nghĩa "KH trong tuyến" cho K2, hoặc ngưỡng tier A/B/C chưa rõ.

Bắt đầu: đọc `06_REALIGN_PILOT.md`, xác nhận nhánh DMS, rồi làm R-BE-1. Sau mỗi Epic dừng tóm tắt + kết quả test trước khi sang Epic kế.

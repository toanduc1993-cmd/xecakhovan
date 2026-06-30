# Prompt — Agent BACKEND: Rà soát theo Tài liệu hợp nhất v2.1

> Copy khối dưới dán vào Claude Code tại project **lilog1-prod**. Chạy **TRƯỚC** agent App (App sẽ đối chiếu báo cáo của BE).

---

Bạn là agent **rà soát (review/audit)** phía Backend của dự án Đi tuyến (Lilog, nhánh DMS). Nhiệm vụ: đối chiếu TOÀN BỘ code đã build với **tài liệu hợp nhất** và scope mở rộng, tìm điểm Đạt / Lệch / Thiếu, sửa lỗi nhỏ, báo cáo lỗi lớn. KHÔNG build tính năng mới.

## 0. Nguồn sự thật (đọc trước, theo thứ tự)
1. `docs/dms-plan/Tai_lieu_hop_nhat_Di_tuyen_DMS_v2.docx` — **v2.1, chuẩn duy nhất**: phạm vi pilot F1–F9 (mục 4), hợp đồng API (mục 5), KPI (mục 6), schema (mục 7), quyết định QD-01…QD-16 (mục 3), open items (mục 11). Dùng pandoc/python-docx để đọc.
2. `docs/dms-plan/06_REALIGN_PILOT.md` + `08_BE_DASHBOARD_TIMESHEET.md` — chi tiết task/epic.
3. Xác nhận `git branch --show-current` = DMS.

## 1. Phạm vi rà soát (checklist BE)
Với TỪNG mục, xác minh bằng cách ĐỌC CODE + CHẠY TEST (không suy đoán):
- **F1:** `bt.saleman/checkin` — `photo_id` bắt buộc, từ chối `photo_taken_at` > `route.checkin_photo_max_age_sec` (180s); `checkin_type` customer|vnpost_xa; `distance_m` haversine; idempotent `client_uuid`; `checkin_history` 5 bản ghi.
- **F2:** `today_route` đúng shape (tier A/B/C, last_order, checkin_today, order_today, sequence, total/visited); `routes`; bảng `bt_saleman_route`.
- **F3:** `kpi_report` đúng công thức K1–K5 (trọng số 35/20/15/15/15, nguồn dữ liệu theo mục 6 tài liệu), `total_score`, verdict (≥100/85–99/70–84/<70); ASM xem CVKD khác; targets từ settings.
- **F4:** `create_customer` TRỰC TIẾP (không duyệt); `wh_customer` có `nhom_member`/`member_sub_type`/`created_by_saleman` (migration); `customers` trả thêm 3 trường + tier.
- **F5:** `scripts/import-dms.js` idempotent + dry-run + đối soát 1.743; xác nhận đang CHỜ nguồn `dms_visit_group` + mapping employee_id↔user (open item, không phải bug).
- **F6:** `rt.attendance` check_in/check_out/leave + alias `bt.saleman/attendance_*`; `worked_minutes`; selfie qua `rt.mobile/upload`.
- **F7:** `rt.dashboard` (summary 6 chỉ số × 2 kỳ + so kỳ trước; order_locations; staff_locations online/offline ≤15ph); `rt.timesheet` (Vào đầu/Ra cuối/Trễ/Sớm/T.Giờ/Công theo ca `rt.shift`, nhóm theo kênh từ `dms_employees`/`btd.dms.visits`); Xuất Excel; view Pug + phân quyền.
- **F8:** `rt.track/push` nhận batch, index (saleman, at).
- **F9 (QD-16):** `rt.visit/open` BRIDGE ghi `bt_saleman_checkin` (cùng client_uuid, idempotent) + áp QD-09 ảnh; `route.required_steps` mặc định `["checkin","checkout"]`; `close` chỉ ép bước trong setting; `sync_bootstrap.rules` trả đúng.
- **Chung:** module tên "Quản lý đi tuyến"; migrations đầy đủ & chạy sạch; `rt.mobile/upload` (≤5MB, nén jimp); idempotency mọi API ghi; phân quyền rt_*; `npm test` + `npm run lint` pass toàn bộ.

## 2. Quy tắc xử lý khi phát hiện vấn đề
- **Lỗi nhỏ** (thiếu validate, sai default setting, thiếu test, lint, sai label): SỬA NGAY, mỗi nhóm sửa 1 commit `fix(review): <mô tả>`.
- **Lệch shape API / schema / nghiệp vụ**: KHÔNG tự đổi — ghi vào báo cáo (mục Lệch) kèm đề xuất, chờ Tech Lead.
- KHÔNG xoá code Giai đoạn 2 (rt.survey, rt.offroute, rt.alert…) — chỉ xác nhận chúng không lọt vào luồng pilot.

## 3. Đầu ra BẮT BUỘC — báo cáo `docs/dms-plan/REVIEW_BE.md`
Cấu trúc:
1. **Bảng tổng hợp:** | Mục (F1–F9, QD liên quan) | Trạng thái **Đạt/Lệch/Thiếu** | Bằng chứng (file:dòng / tên test) | Hành động (đã sửa / chờ Tech Lead) |
2. **ĐỐI CHIẾU API (quan trọng — App sẽ dùng):** với TỪNG endpoint ở mục 5 tài liệu hợp nhất, ghi **shape THỰC TẾ trong code** (request body + response result, từng field). Đây là căn cứ để agent App diff.
3. Kết quả `npm test` (số pass/fail) + `npm run lint`.
4. Danh sách open items còn đúng/đã giải quyết (mapping employee, Goong key, Doanh số vs Doanh thu, target KPI).
5. Tóm tắt commit đã tạo.

Bắt đầu: đọc tài liệu, chạy test baseline, rà theo checklist mục 1, sửa lỗi nhỏ, viết REVIEW_BE.md, commit lên DMS. Kết thúc bằng tóm tắt: số mục Đạt/Lệch/Thiếu + việc cần Tech Lead quyết.

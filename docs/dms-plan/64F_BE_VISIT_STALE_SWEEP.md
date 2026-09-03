# 64F — Tự đóng lượt viếng thăm bỏ quên (stale sweep) · KẾT QUẢ BE

> Follow-up 64A (guard chặn open khi còn IN_PROGRESS) · 64C (structured visit_in_progress + open_visit) · 64E (close store_closed + idempotent). Sự cố 2026-09-03 PROD: sale Hoàng Thị Lanh (0978207133) treo lượt tại KH018140 "Trần Thị Hảo (Quốc Hảo)" → guard 64A chặn cả tuyến hôm nay.

## Việc 1 — Gỡ kẹt PROD (⚠ CHỜ USER CHẠY — máy dev không có kết nối PROD DB)

Đã kiểm DB lab (db.lab.liberico.com.vn/lilog1): KHÔNG có ca này (chỉ 1 visit test cũ id 8) → sự cố nằm trên PROD DB. Script `scripts/fix_visit_stuck.js` đã nâng cấp thêm 2 lệnh `close` / `close-stale` (DONE + outcome='auto_closed' — VẪN tính đã thăm, khác `cancel` status 9). Chạy trên server PROD (code nhánh này phải có mặt, hoặc copy riêng file script):

```bash
# 1. Gỡ ca sale Lanh — tìm id rồi đóng:
node scripts/fix_visit_stuck.js list --hours 12
node scripts/fix_visit_stuck.js close --visit <id> --reason "64F: quên check-out 2026-09-02, gỡ kẹt tuyến" --yes

# 2. Quét + đóng TẤT CẢ lượt treo quá 12h (dry-run trước, --yes để ghi):
node scripts/fix_visit_stuck.js close-stale --hours 12
node scripts/fix_visit_stuck.js close-stale --hours 12 --yes
```

Output lệnh list/close-stale chính là danh sách (user, KH, opened_at) cho báo cáo. Lưu ý: `close-stale` cần cột `outcome` đã có trên PROD (migration 1786000000001 — đã lên prod từ đợt 64E).

## Việc 2 — Cơ chế lâu dài: LAZY auto-close trong open() (chọn phương án a)

- **Config:** `route.visit_stale_hours` (res.setting, category route) — mặc định **N=12**, `0` = tắt (trở về chặn cứng 100%). Phơi qua `buildRules().visit_stale_hours`.
- **open()** ([rt.visit.js](../../modules/route/models/rt.visit.js)): có lượt IN_PROGRESS →
  - treo **> N giờ** → tự `write` DONE + `outcome='auto_closed'`, `checkout_at` = thời điểm xử lý (`arg.at` hoặc now), `duration_minutes` = từ check-in tới lúc đóng (KHÔNG null — chốt: có số thật để báo cáo thời gian treo), không có toạ độ check-out → open mới đi qua bình thường.
  - treo **≤ N giờ** → giữ nguyên 64A: từ chối + structured 64C (`error_code=visit_in_progress` + `open_visit`).
- **close idempotent (64E giữ nguyên, đã test thêm case auto_closed):** close vào visit đã đóng (kể cả auto_closed) → `ok:true` + `already_closed:true`, KHÔNG ghi đè closed_at/outcome — App còn phiên adopt check-out lại không SnackBar đỏ.
- **KHÔNG làm cron 23:59** (phương án b): lazy đã phủ đúng ca nghiệp vụ (sale kẹt khi mở lượt mới); cron đụng thêm hạ tầng Bull/Redis và đóng cả lượt của sale không quay lại — để ngỏ, cần thì thêm sau.

## Quyết định KPI/báo cáo cho auto_closed

- **VẪN TÍNH đã viếng thăm**: ảnh check-in đã bắt buộc từ open (QĐ-09) → sale chắc chắn đã đến điểm. `today_route` (cả bt.saleman lẫn rt.mobile) lọc `status=2` không xét outcome → `checkout_today=true`, `visited` +1 tự nhiên, KHÔNG đổi code (có test chốt hành vi).
- **Phân biệt được trên báo cáo:** Excel/web "Kết cục" = "Hệ thống tự đóng (quên check-out)" ([reports.js](../../modules/route/lib/reports.js)); panel điểm bán badge xám "Tự đóng (quên check-out)" ([points.pug](../../modules/route/views/points.pug)).
- `duration_minutes` của lượt auto_closed = thời gian treo thực (có thể rất lớn) — báo cáo "Số giờ" sẽ lộ rõ lượt quên check-out, coi như feature.

## Test (Việc 3) — unit mock, 553/553 route pass, lint 0 error

| # | Kịch bản | Kết quả |
|---|---|---|
| 1 | Lượt treo 13h (>12) → open mới | ✅ ok, lượt cũ DONE+auto_closed (checkout_at, duration>0), lượt mới IN_PROGRESS |
| 2 | Lượt treo 1h (<12) → open mới | ✅ chặn, `error_code=visit_in_progress` + `open_visit` (64C không vỡ) |
| 3 | close vào visit đã auto_closed | ✅ ok:true, outcome giữ auto_closed, không ghi đè |
| 4 | close store_closed luồng thường | ✅ không hồi quy (test 64A.3/64E cũ vẫn xanh) |
| 5 | today_route với lượt auto_closed | ✅ checkout_today=true, visited=true |
| + | N=0 (tắt) → treo 100h vẫn chặn | ✅ |

## Môi trường

Code trên nhánh `route/visit-stale-sweep` (base prod d217cee9) → FF vào `DMS_Update`, đã push. **CHƯA deploy prod/lab.** Deploy prod: merge nhánh → restart (không có migration mới; `install()` seed setting N=12) → chạy Việc 1 gỡ kẹt (hoặc để chính cơ chế lazy tự gỡ khi sale Lanh mở lượt mới — sau deploy, lượt treo >12h sẽ tự đóng ngay lần check-in đầu tiên).

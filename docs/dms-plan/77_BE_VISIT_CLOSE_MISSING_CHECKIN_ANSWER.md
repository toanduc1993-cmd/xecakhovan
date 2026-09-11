# 77 · Trả lời BE — `rt.visit/close` bị chặn "Thiếu bước bắt buộc: checkin"

Ngày: 11/09/2026 · Nhánh `route/visit-open-auto-checkin` (từ DMS_Update 3f59878e) · Commit `a082a3b1` (code) + `9549c70e` (contract).

## 1. Đã deploy ở đâu
- **Code**: xong trên nhánh, đã push origin. **Chưa merge / chưa deploy** — chờ duyệt merge DMS_Update → deploy lab; prod deploy theo lịch phát hành DMS_Update → prod.
- Không có migration, không đổi schema (`rt_visit_step` giữ nguyên; step `checkin` do open ghi có `payload {saved_at, source:"open"}`, `photos [photo_id]`).

## 2. `save_step` idempotent theo (visit, step)
- **Có, từ trước** (`rt.visit.save_step` đã `first([visit, step])` → có thì ghi đè `id`): gửi lại bước bất kỳ khi mất mạng → 1 bản ghi, `{ok:true}` cả 2 lần, lần sau cập nhật payload/photo_ids. 77 bổ sung docblock + test khẳng định.
- App vẫn gửi `save_step(checkin)` sau `open` như cũ → BE upsert lên bản open đã ghi, không lỗi.

## 3. Việc 1–3 đã làm
- **Việc 1** `open` → sau khi tạo visit IN_PROGRESS gọi `_ensure_checkin_step` (upsert; retry `open` cùng `client_uuid` trả sớm nên không trùng). Best-effort: ghi step lỗi không chặn check-in (Việc 2 lo phần còn lại).
- **Việc 2** `close`: bước `checkin` coi là **đã đạt** khi visit có `checkin_photo` hoặc `checkin_at` (lượt mở trước deploy, không có step, vẫn đóng được). Các bước khác + `checkout` kiểm như cũ; `store_closed` giữ theo 64E.
- **Việc 3** thiếu bước → `{ ok:false, message:"Thiếu bước bắt buộc: stock_check", error_code:"missing_steps", missing_steps:["stock_check"] }` (v1_adapter trải `err.details` lên top-level như 64C; `message` không đổi).
- Test mới `modules/route/test/test_visit_open_auto_checkin.js` (7): DoD 1 (open → save_step stock_check/checkout → close ok, không gọi save_step checkin), DoD 2 (lượt cũ không có step checkin → close ok), save_step 2 lần = 1 bản ghi, retry open không trùng step, lỗi máy-đọc. Toàn bộ: 1009 pass, 1 fail có sẵn (`test_auth`).

## 4. Gỡ kẹt lượt (Việc 4)
**Lab** (`db.lab.liberico.com.vn`, 11/09): trước khi xử lý có **2** visit IN_PROGRESS, **cả hai đều đã có step `checkin`** (không có visit nào thiếu step checkin → lỗi sale gặp 11/09 là lượt bị outbox App giữ `save_step(checkin)`, hoặc đã được App/64F xử lý trước khi tôi kiểm). Đã **đóng hộ** vì mở trước hôm nay (đều là lượt test cũ), `outcome='auto_closed'`, `checkout_at=now`, sys_log "77 đóng hộ lượt treo":

| visit | user | customer | checkin_at | xử lý |
|---|---|---|---|---|
| 8 | sale (id 605) | 3342 | 14/06/2026 22:20 | auto_closed |
| 41 | linhht (id 37) | 24304 | 07/09/2026 15:50 | auto_closed |

Sau xử lý: 0 visit IN_PROGRESS trên lab.

**Prod** (`app.liberico.vn`): máy dev **không có cấu hình DB prod** → chưa kiểm được. Lệnh để ops chạy trên server prod (chỉ liệt kê, không sửa):
```sql
SELECT v.id, a.username, v.customer, v.checkin_at,
       EXISTS(SELECT 1 FROM rt_visit_step s WHERE s.visit=v.id AND s.step='checkin') AS has_checkin_step
FROM rt_visit v LEFT JOIN account a ON a.id=v.saleman
WHERE v.status=1 ORDER BY v.checkin_at;
```
Visit thiếu step `checkin` → sau deploy 77 App gửi lại `close` sẽ qua (Việc 2), không cần ghi step tay. Lượt treo quá `visit_stale_hours` (mặc định 12h) → 64F tự đóng khi sale open điểm mới, hoặc đóng hộ bằng `node scripts/fix_visit_stuck.js close-stale` (64F).

## 5. Thay đổi contract (`01_API_CONTRACT.md` đã cập nhật ở commit 9549c70e)
- §4.1 `open`: server tự ghi bước `checkin`; App gửi `save_step(checkin)` sau đó vẫn hợp lệ (upsert).
- §4.2 `save_step`: idempotent theo `(visit, step)` — ghi rõ.
- §4.3 `close`: `checkin` coi đạt khi lượt mở hợp lệ; lỗi thiếu bước có `error_code:"missing_steps"` + `missing_steps:[]`.

## Ghi chú cho App
Không cần đổi gì để hết lỗi. Bản sau nên: dùng `error_code === 'missing_steps'` để tự xếp lại bước; outbox gửi theo chuỗi từng lượt (như đã nêu).

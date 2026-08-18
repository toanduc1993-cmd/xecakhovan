# Prompt — Agent BE: 64E · `rt.visit/close` với `outcome: store_closed` bị chặn "Thiếu bước bắt buộc: checkout"

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **BE (bridge rt.visit)**. Đây là bug nghiệp vụ của **64A** — hợp đồng nói "điểm bán đóng cửa thì bỏ qua bước bắt buộc" nhưng BE vẫn enforce.

---

Bạn là agent BE dự án Đi tuyến (Lilog — App Sale). Không đoán, khảo sát code thật trước khi sửa.

## Bug thực tế (App gặp 2026-08-18)

Sale check-in xong, điểm bán đóng cửa → bấm "Điểm bán đóng cửa" → App gửi:

```
POST /api/v1/rt.visit/close
{ "visit": <server_id>, "outcome": "store_closed", "lat": ..., "lng": ..., "at": "<ISO8601 UTC>", "client_uuid": "<uuid>" }
```

BE trả lời: `{ ok: false, error: "Thiếu bước bắt buộc: checkout" }`.
App hiện SnackBar đỏ: `❌ Check-out viếng thăm thất bại: Thiếu bước bắt buộc: checkout`.

### Hợp đồng 64A (đã thống nhất, App đã code theo)
- `close(outcome: 'store_closed')` → BE **BỎ QUA** kiểm bước bắt buộc (required_steps) **và** thời gian tối thiểu tại điểm; lượt vẫn tính **đã viếng thăm** (đếm vào `checkout_today` / KPI visited), không lên đơn.
- Với outcome này App **KHÔNG** gọi `save_step(checkout)` — chỉ gọi thẳng `close`.
- Ảnh check-in đã bắt buộc từ lúc `open` (QĐ-09) → điều kiện "đã có ảnh check-in" luôn thoả tại thời điểm close.

### Hậu quả hiện tại
- Local App đã đóng lượt (offline-first) nhưng **server vẫn IN_PROGRESS** → guard 64A **chặn sale check-in điểm kế tiếp**. Cơ chế 64C tự gửi lại `visit.close` → fail y hệt → sale kẹt cho tới khi BE sửa. **Blocking flow đi tuyến.**

## Việc 1 — Sửa `close()` (bắt buộc)
1. Tìm handler `rt.visit/close` (code 64A). Đọc thứ tự kiểm tra: required_steps → min-time → ghi outcome.
2. Khi `outcome == 'store_closed'`: không kiểm required_steps (kể cả `checkout`), không kiểm min-time; chỉ giữ: visit thuộc user, đang IN_PROGRESS, đã có ảnh check-in. Ghi `outcome='store_closed'`, `checkout_at = at`, toạ độ check-out = `lat/lng`. Lượt tính đã viếng thăm.
3. Nếu code 64A đã có skip nhưng nằm sau kiểm required_steps → đưa lên trước. Nếu 64A **chưa deploy** ở môi trường App đang test → deploy + migrate (xem lại 64D).
4. Idempotent: gọi lại `close` cùng visit đã đóng → `ok:true`, để App gửi lại (64C) không nổ.

**DoD 1:** `rt.visit/close {outcome:'store_closed'}` trên visit chỉ có bước checkin → `ok:true`, visit DONE, outcome lưu đúng.

## Việc 2 — Xác nhận môi trường
- Ghi rõ đã sửa/deploy ở **lab (`lilog1.lab.liberico.com.vn`)** hay **prod (`app.liberico.vn`)** hay cả hai. App release đang khoá cứng **prod**.
- `required_steps` trong rules trả App vẫn chứa `checkout` → luồng thường App vẫn gửi `save_step(checkout)` trước `close` (LỆCH #2), giữ nguyên; chỉ nhánh `store_closed` mới bỏ.

## Việc 3 — Gỡ kẹt lượt treo
- Tìm visit `IN_PROGRESS` đã bị từ chối close vì lỗi này (sale test 2026-08-18) → đóng `store_closed` hoặc cancel kèm lý do. Ghi danh sách visit_id / user.

## Việc 4 — Test end-to-end
1. `open` (có ảnh) → `close {outcome:'store_closed'}` không save_step → ok, `checkout_today=true`, `visited` +1.
2. `open` → `close` (không outcome, chưa save_step) → vẫn bị chặn "Thiếu bước bắt buộc".
3. `open` → `save_step` đủ → `close` → ok (regression).
4. Gọi lại `close {outcome:'store_closed'}` lần 2 cùng visit → ok, không đúp.
5. Sau test 1: `open` KH khác → không bị guard 64A chặn.

## Báo cáo
Nguyên nhân gốc · diff `close()` · môi trường đã áp dụng · kết quả 5 test · danh sách visit treo đã gỡ.

---

## KẾT QUẢ BE (2026-08-18, nhánh `DMS_Update`)

**Nguyên nhân gốc: 64A CHƯA LÊN PROD.** Nhánh `prod` (471d8281 — deploy app.liberico.vn) không có bất kỳ dòng `outcome`/`store_closed` nào trong `rt.visit.js`, thiếu guard 64A.4, thiếu migration `1786000000001_rt-visit-outcome.js`. 9 commit route (64A.1→64B-BE.3) chỉ có trên `dev`/`DMS_Update`. Trên prod, `outcome` bị bỏ qua → rơi vào kiểm `required_steps` → đúng lỗi App gặp.
Logic skip trên `DMS_Update` đã đúng thứ tự (kiểm ảnh check-in trước, không đụng required_steps/min-time).

**Bổ sung 64E (commit này):** `close()` idempotent — visit đã DONE → trả `{ok, status:2, outcome, duration_minutes, already_closed:true}` KHÔNG ghi đè; visit CANCELED → lỗi rõ. Test: 4 case mới, route 524/524 pass.

**Môi trường:** chỉ code trên `DMS_Update` (push origin). CHƯA prod, CHƯA lab. Để hết lỗi trên prod cần: merge `DMS_Update` → `prod` + chạy migration `1786000000001_rt-visit-outcome` (+ migration 64B nếu có) + restart. Team App: test được ngay khi prod deploy xong; lab cần deploy riêng.

**Việc 3 (user tự chạy trên server, dry-run mặc định):**
```
node scripts/fix_visit_stuck.js list --hours 6
node scripts/fix_visit_stuck.js cancel --visit <id> --reason "64E: close store_closed bị chặn trên prod chưa có 64A"        # dry-run
node scripts/fix_visit_stuck.js cancel --visit <id> --reason "..." --yes                                                    # ghi thật
```
Sau khi prod có code mới, 64C tự gửi lại `close` → visit treo còn lại tự thoát kẹt (không bắt buộc cancel).

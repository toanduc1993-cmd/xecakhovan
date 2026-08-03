# Prompt — Agent BE: 64C · Hoàn thiện chặn `open()` — lỗi structured + bootstrap lượt treo

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **BE (Odoo/bridge rt.visit)**. Follow-up của **64A** (field `outcome`, `close(outcome)`, `open()` chặn IN_PROGRESS — đã deploy, đang chạy đúng).
> Bối cảnh phát sinh: App test thực tế trên iPhone đã dính kẹt — xem "Bối cảnh & bug thực tế" bên dưới.

---

Bạn là agent BE dự án Đi tuyến (Lilog — App Sale). Không đoán, khảo sát code thật trước khi sửa.

## Bối cảnh & bug thực tế (đã xảy ra 2026-07-29)

Sale `linhht` có lượt `IN_PROGRESS` tại "KH Vinamilk" trên server (check-in từ trước, chưa check-out). Máy sale cài lại App → **DB local bị xoá sạch** (iOS xoá data khi gỡ app) → App không còn biết gì về lượt treo này:

1. App không thể chặn chủ động (guard client chỉ đọc DB local — trống).
2. Sale check-in điểm mới → `visit.open` bị 64A từ chối với message string *"Cần check-out điểm "KH Vinamilk" trước khi viếng thăm điểm mới."* — App chỉ hiện được snackbar, **không điều hướng được** về lượt treo vì message không mang id/định danh máy đọc được.
3. Sale **kẹt vĩnh viễn**: không mở được điểm nào (64A chặn mọi open), không check-out được lượt treo (App không có bản ghi local, không có server id). Chỉ admin sửa DB mới gỡ được.

App đã fix phần của mình (64B fix, đã lên nhánh `route/visit-close-checkout`): `visit.open` bị BE từ chối → tự huỷ phiên local + item outbox phụ thuộc, không còn "đã thăm ảo". Còn 3 việc dưới đây là của BE.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. Tách nhánh mới từ nhánh gốc BE đang dùng cho 64A (vd `route/visit-open-recovery`).
- KHÔNG commit thẳng nhánh chính. KHÔNG tự xóa nhánh.

## Bước 0.1 — Khảo sát (bắt buộc, báo lại trước khi sửa)
- Tìm handler `rt.visit/open`, `rt.visit/close` (code 64A vừa thêm: chặn IN_PROGRESS, field `outcome`).
- Tìm handler `rt.mobile/sync_bootstrap` — hiện trả `routes/customers/products/rules`.
- Xác định envelope lỗi hiện tại (`{ok:false, message}`) và chỗ App nhận (App đọc `ok != true` → lấy `message`).
- **Báo lại** file/handler tìm được trước khi sửa.

---

## Việc 1 — Lỗi chặn `open()` phải STRUCTURED (không chỉ message string)

Khi `open()` bị chặn vì còn visit `IN_PROGRESS`, response phải là:

```json
{
  "ok": false,
  "error_code": "visit_in_progress",
  "message": "Cần check-out điểm \"KH Vinamilk\" trước khi viếng thăm điểm mới.",
  "open_visit": {
    "id": 123,
    "customer": 456,
    "customer_name": "KH Vinamilk",
    "opened_at": "2026-07-25T02:10:00Z"
  }
}
```

- `message` giữ nguyên như 64A (App cũ vẫn hiện đúng — backward compatible).
- `error_code` + `open_visit` là phần MỚI để App máy-đọc: hiện dialog điều hướng thay vì snackbar chết.
- ⚠️ Giữ nguyên hành vi idempotent: cùng `client_uuid` của chính visit đang mở → vẫn trả `ok:true` như 64A (KHÔNG chặn retry).

**DoD 1:** open() khi bị chặn trả đủ `error_code` + `open_visit{id, customer, customer_name, opened_at}`; retry cùng client_uuid không bị ảnh hưởng.

## Việc 2 — `sync_bootstrap` trả lượt IN_PROGRESS của sale

Thêm vào result của `rt.mobile/sync_bootstrap`:

```json
"open_visit": {
  "id": 123,
  "client_uuid": "<uuid gốc nếu có lưu, else null>",
  "customer": 456,
  "customer_name": "KH Vinamilk",
  "opened_at": "2026-07-25T02:10:00Z",
  "lat": 21.0, "lng": 105.8
}
```

- `null` nếu sale không có lượt treo.
- Mục đích: App cài lại máy / đổi máy vẫn **thấy** lượt treo ngay sau đăng nhập → mirror vào DB local → sale resume/check-out/đóng cửa được, guard client chặn chủ động đúng.
- Chỉ trả lượt của CHÍNH sale đang đăng nhập (không lộ visit người khác).

**DoD 2:** bootstrap có `open_visit` (hoặc null); sale có lượt treo đăng nhập máy mới thấy được lượt để xử lý.

## Việc 3 — Xác nhận `close()` nhận server id + kiểm quyền

- App có thể gọi `close({visit: <server_id>, outcome?, lat, lng, at})` với id lấy từ Việc 1/Việc 2 (không có client_uuid gốc). Xác nhận đường này chạy được (64A có thể đã OK — chỉ cần verify + test).
- Kiểm quyền: **chỉ chính sale chủ visit** được close visit đó; sale khác → `{ok:false}`.
- `close(outcome:'store_closed')` theo id cũng phải hoạt động (sale đến nơi thấy điểm đóng cửa thì đóng lượt treo luôn).

**DoD 3:** close theo server id chạy được, đúng quyền, hỗ trợ outcome.

## Việc 4 — Dọn dữ liệu kẹt hiện tại (một lần)

- Trên môi trường App đang test: tìm visit `IN_PROGRESS` của user `linhht` (điểm "KH Vinamilk") → đóng/huỷ hợp lệ (ghi rõ cách xử lý: close với outcome phù hợp hoặc cancel, kèm lý do) để sale test tiếp được ngay.
- Báo lại có bao nhiêu sale khác cũng đang có lượt treo > 24h (nếu nhiều → cân nhắc job auto-close cuối ngày, ĐỀ XUẤT trước, không tự làm).

---

## Test + DoD chung
- Unit/integration test cho cả 3 việc (chặn structured, bootstrap open_visit, close theo id + quyền).
- Không phá hợp đồng 64A hiện có (App bản cũ đang chạy vẫn hoạt động — chỉ THÊM field).
- Commit tách theo việc, push nhánh + PR. Kết thúc: tóm tắt + báo rõ file đã sửa + xác nhận idempotent retry không đổi.

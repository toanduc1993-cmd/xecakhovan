# Prompt — Agent BACKEND: Hợp nhất tuyến về MỘT nguồn sự thật (rt.*), bỏ bt_saleman_route

> Copy khối dưới dán vào Claude Code tại project **lilog1-prod**. BE web admin + endpoint App pilot — KHÔNG đụng code Flutter (App đọc qua API như cũ, contract giữ nguyên). Bắt đầu bằng prompt `26_GIT_WORKFLOW_PROMPT.md` (tách nhánh mới từ `prod`, vd `route/single-source`).

---

## Bối cảnh lỗi (đã chẩn đoán)
App `bt.saleman/today_route` + `routes` đọc bảng **`bt_saleman_route`**, trong khi web admin gán tuyến ghi vào **`rt_route_assignment` + `rt_route_line`**. Có cầu nối `rt.route.line.syncBtRoute()` chiếu rt.* → bt_saleman_route, NHƯNG nó best-effort/nuốt lỗi và cần đủ cả assignment lẫn line → user (vd 589) ra **rỗng**. Ngoài ra `modules/btnet/scripts/import-dms.js` ghi **thẳng** vào `bt_saleman_route` → bảng này có 2 nguồn ghi, phân mảnh.

## Mục tiêu (chuẩn lâu dài, KHÔNG vá tạm)
**`rt.*` là nguồn sự thật DUY NHẤT** của tuyến. App `today_route`/`routes` **đọc thẳng** từ `rt_route_assignment × rt_route_line` (chiếu ngày tại query). **Bỏ hẳn** `bt_saleman_route` + cầu nối `syncBtRoute` + projection. Import DMS ghi vào rt.*. **Giữ nguyên contract API** với App (response shape của today_route/routes không đổi).

## Nguyên tắc
- KHÔNG đổi JSON trả về của `today_route`/`routes` (App không phải sửa).
- Tái dùng `lib/route_bridge.js` (`daysOf`, `projectRouteLines` logic chiếu ngày) cho việc đọc thẳng — chuyển từ "ghi sẵn" sang "tính tại query".
- Tôn trọng hiệu lực phân công: `rt_route_assignment.from_date/to_date` (chỉ tính assignment có hiệu lực vào ngày đang xét).
- Tôn trọng cờ tuyến `rt_route.unlimited` (mọi ngày đúng tuyến) + `visit_weekdays` cấp tuyến nếu có.

---

## Việc

### B1 · `today_route` đọc thẳng rt.* (bt.saleman.js)
Viết lại nguồn `lines` của `today_route(arg)`:
1. Lấy **route ids** mà user phụ trách & có hiệu lực vào `date`: `rt.route.assignment` where `saleman = this.user.id` AND (`from_date` null hoặc ≤ date) AND (`to_date` null hoặc ≥ date).
2. Lấy `rt.route` của các route đó (để biết `unlimited`, `visit_weekdays`, `active=true`).
3. Lấy `rt.route.line` (active) của các route đó → với mỗi line, tính tập ngày (`daysOf(line.weekdays)`; nếu route `unlimited` → mọi ngày) → giữ line nào áp dụng cho `dow` của `date`.
4. Map thành `customers` y như cũ (id, name, code, address, lat/lng, last_order, checkin_today, order_today, sequence…). Khử trùng customer (1 KH 2 tuyến cùng ngày → 1 dòng, giữ sequence nhỏ nhất).
5. Giữ nguyên `route_name`, `day_of_week`, `total`, `visited`.

### B2 · `routes()` đọc thẳng rt.* (bt.saleman.js)
- Đếm số KH theo từng `day_of_week` (2..8) cho user, suy từ rt.* như B1 (chiếu ngày), trả shape cũ `{ id, name, day_of_week, customer_count }`. `id` giữ format `${user.id}-${dow}` để App không đổi.

### B3 · Chuyển import DMS sang ghi rt.* (scripts/import-dms.js)
- Thay vì `bt.saleman.route.write`, dựng vào rt.*: đảm bảo có `rt.route` (theo CVKD/tuyến nguồn), ghi `rt.route.assignment` (saleman) + `rt.route.line` (customer, weekdays theo day_of_week nguồn, sequence). Idempotent theo khoá nguồn (external_id/mã DMS).
- Nếu mapping phức tạp (1 dòng DMS = saleman+customer+day) → gom theo (saleman, tuyến) tạo route + nhiều line; weekdays mỗi line từ day_of_week. Giữ `report`/đối soát số lượng như cũ.

### B4 · Di trú dữ liệu hiện có (script 1 lần, an toàn)
- Viết migration/script chuyển dữ liệu `bt_saleman_route` đang có → rt.* (route/assignment/line) **idempotent**, để KHÔNG mất tuyến pilot hiện tại. Chạy được nhiều lần không nhân đôi.
- In báo cáo: số tuyến/assignment/line tạo, số KH/ngày trước–sau (đối chiếu để chắc không lệch).

### B5 · Gỡ bt_saleman_route + cầu nối (BƯỚC CUỐI, sau khi B1–B4 xanh & verify)
- Bỏ `syncBtRoute` + `projectRouteLines`-để-ghi ở `rt.route.line.write` và `rt.route.assignment.write` (không còn ghi bt_saleman_route).
- Bỏ model `bt.saleman.route` khỏi luồng đọc. Migration **drop bảng `bt_saleman_route`** (đặt ở migration riêng, cuối cùng — sau khi B4 đã di trú).
- Dọn tham chiếu `bt.saleman.route` trong code/test.

## Thứ tự & an toàn pilot (01/07)
1. Làm B1–B2 (đọc thẳng) + giữ TẠM `bt_saleman_route`/bridge để có đường lùi → verify user 589 thấy tuyến.
2. B3 (import ghi rt.*) + B4 (di trú dữ liệu cũ) → verify số liệu khớp.
3. Chỉ khi 1–2 đã verify trên dev/staging mới làm **B5** (drop bảng + gỡ bridge). Drop bảng để **migration tách riêng, commit cuối**.

## Test + DoD
- Unit: `today_route`/`routes` đọc thẳng rt.* (mock assignment+line+route) trả đúng KH theo ngày; tôn trọng `unlimited`, `from_date/to_date`, khử trùng KH; shape JSON **y hệt contract cũ** (so khoá field).
- Di trú B4: chạy 2 lần → không nhân đôi (idempotent); số KH/ngày trước–sau khớp.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch; `npm run dev` kiểm: admin gán NV+KH cho tuyến → App `today_route` của đúng user **thấy ngay** KH theo ngày (không cần sync), `routes` đếm đúng.
- **Kiểm hồi quy contract:** so response `today_route`/`routes` trước–sau cho 1 user mẫu phải trùng cấu trúc (chỉ nguồn dữ liệu đổi).
- Commit tách bước (B1, B2, B3, B4, B5 riêng — đặc biệt **drop bảng ở commit cuối**). Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + kết quả test/lint + xác nhận user 589 (hoặc user test) thấy tuyến qua đường đọc thẳng + báo cáo đối soát di trú.

## Lưu ý
- Nếu phát hiện rt.* CHƯA có dữ liệu tuyến cho user test (vì trước đây chỉ nằm ở bt_saleman_route) → phải chạy B4 trước khi kết luận "đọc thẳng OK".
- Đừng đổi contract App. Nếu buộc phải đổi gì ở response → DỪNG, báo lại để đồng bộ với agent App.

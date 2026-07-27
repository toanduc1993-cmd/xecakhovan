# Prompt — Phản hồi user (6 mục): Đi tuyến, Lên đơn, Tồn kho

> Gồm **2 prompt**: phần BE (nhỏ — phơi tồn khả dụng) và phần APP (5 mục UI). **Làm BE trước**, App sau (App cần field tồn từ BE). Mỗi phiên mở đầu bằng `26_GIT_WORKFLOW_PROMPT.md` (tách nhánh mới từ `prod`, vd `route/ux-feedback`).

## Quyết định đã chốt (user)
| # | Điểm | Chốt |
|---|---|---|
| a | Số tồn hiển thị | **Tồn khả dụng** = `instock − pending` (đã trừ đơn đang chờ) |
| b | Tồn realtime hay sync | **Tồn từ bootstrap + refresh realtime khi có mạng**, kèm nhãn thời điểm cập nhật |
| c | Sort đã/chưa viếng | **Chia 2 nhóm**: chưa viếng (theo sequence) ở trên, đã viếng (theo sequence) ở dưới. **Giữ nguyên số thứ tự gốc** trên badge |
| d | "Hoàn tất viếng thăm" | Tính khi **CHECK-OUT** xong. Nút có **3 trạng thái**: chưa viếng → đang viếng (đã check-in, chưa out) → đã xong (đã check-out) |
| e | Lịch sử KH | Tạm **10 đơn + 5 viếng thăm** gần nhất (đúng như `customer_360` đang trả) — KHÔNG cần phân trang |
| — | Layout | **3 nút NẰM NGANG** một hàng (icon + chữ ngắn) để card gọn, danh sách 28 KH đỡ dài |

---

# PHẦN 1 — PROMPT AGENT BACKEND (lilog1-prod)

Bạn là agent Backend dự án Đi tuyến (Lilog). Phơi **tồn khả dụng** của sản phẩm cho App Sale (màn chọn SP khi lên đơn). Bám code sẵn có, KHÔNG dựng logic tồn mới.

## Hạ tầng đã có (TÁI DÙNG)
- `sale.order.check_availability(orderId, owner, product_ids)` → `{ [product]: { instock, pending } }`.
- `bt.saleman.js` (preview/read_order) **đã tính sẵn khả dụng**: `availability[p].instock -= availability[p].pending`.
- View `vw_product_instock` (SUM `qty_instock` theo product từ `wh_inventory_line`).
- Catalog App: `rt.mobile._salable_products()` (dùng bởi `sync_bootstrap`/`sync_delta`) — hiện chỉ trả `id, code, name, list_price` + `units`.

## Việc
1. **Catalog offline** — `rt.mobile._salable_products()`: thêm field **`available`** (tồn khả dụng) + **`stock_at`** (timestamp tính tồn) cho mỗi sản phẩm. Nguồn: `vw_product_instock` trừ lượng đang giữ (pending) — **tái dùng đúng công thức của `check_availability`**, đừng viết lại. Nếu tồn theo **chủ hàng (owner)**: lấy theo owner mặc định của user/đơn; nếu không xác định được owner → trả tổng và ghi chú rõ.
2. **Endpoint refresh realtime** — thêm method `products_stock({ products?: int[] })` (quyền `MOBILE`) trả `{ items: [{ product, available }], stock_at }`. App gọi khi mở màn chọn SP **và có mạng**. Không truyền `products` → trả toàn bộ SP salable.
3. **Giữ contract cũ**: chỉ THÊM field, không đổi/bỏ field hiện có (App cũ vẫn chạy).

## Test + DoD
- Test: `_salable_products` có `available`/`stock_at`; `available` = instock − pending (mock `check_availability`); `products_stock` lọc đúng theo `products`, không truyền → trả hết.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit: `feat(route): phơi tồn khả dụng cho App (catalog + products_stock)`. PR vào `prod`.

---

# PHẦN 2 — PROMPT AGENT APP (btnet-saleman)

Bạn là agent App Sale (Flutter). Làm 5 mục phản hồi user ở màn **Hôm nay** (đi tuyến), **Lên đơn**, **Tồn kho**. **Dữ liệu hầu hết ĐÃ CÓ** ở BE — ưu tiên tái dùng, đừng thêm endpoint mới.

## APP-1 · Tìm kiếm KH ở danh sách đi tuyến (`lib/screens/route/route_screen.dart`)
- Thêm ô **tìm kiếm** trên đầu danh sách, lọc **client-side** trên list `today_route` đã nạp (không gọi BE): khớp theo **tên KH / mã KH / SĐT**, không phân biệt hoa thường + bỏ dấu tiếng Việt (gõ "hien thoi" ra "Hiền Thời").
- Giữ header tuyến (Thứ 3 — NV — N KH — Đã thăm x/N) và tiến độ khi lọc.

## APP-2 · Sắp xếp: chưa viếng lên trên (`route_screen.dart`)
- **Chia 2 nhóm**: (1) chưa hoàn tất viếng thăm — sort theo `sequence` tăng dần; (2) **đã hoàn tất (đã check-out)** — sort theo `sequence`, xếp **xuống dưới**.
- **Giữ nguyên số thứ tự gốc** trên badge tròn (không đánh số lại). Có thể thêm dải phân cách nhỏ giữa 2 nhóm.

## APP-3 · 3 nút ngang + màu theo trạng thái (`route_screen.dart`)
- Thay 2 nút xếp dọc bằng **3 nút NẰM NGANG** (icon + nhãn ngắn), card gọn lại: **Viếng thăm · Tạo đơn · Lịch sử** — 3 màu khác nhau, rõ ràng, tương phản đủ (a11y).
- **Nút Viếng thăm có 3 trạng thái** (theo quyết định (d)):
  - *Chưa viếng*: màu mặc định, nhãn "Viếng thăm".
  - *Đang viếng* (đã check-in, chưa check-out): màu nhấn/cảnh báo, nhãn "Đang viếng" → bấm vào tiếp tục phiên viếng thăm.
  - *Đã xong* (**đã check-out**): màu khác biệt rõ (vd xanh lá/xám hoàn thành) + icon tick, nhãn "Đã viếng".
- Suy trạng thái từ dữ liệu `today_route` (`checkin_today`) + trạng thái phiên viếng thăm local (đã check-out hay chưa). **Nếu BE chưa trả cờ "đã check-out"** → suy từ visit session local (status closed) và **báo lại** để BE bổ sung cờ nếu cần.

## APP-4 · Nút "Lịch sử" → lịch sử đơn + lịch sử viếng thăm
- Bấm **Lịch sử** → mở màn lịch sử KH. **Tái dùng `rt.mobile/customer_360`** — nó đã trả sẵn `orders` (10 đơn gần nhất) + `last_visits` (5 viếng thăm gần nhất). **KHÔNG thêm endpoint.**
- Màn 2 tab (hoặc 2 mục): **Đơn hàng** (mã đơn, ngày, giá trị, trạng thái) · **Viếng thăm** (ngày, giờ vào/ra).
- Có thể tái dùng/rút gọn `customer_360_screen.dart` sẵn có thay vì dựng mới.
- Phạm vi pilot: **10 đơn + 5 viếng thăm**, KHÔNG cần phân trang/lọc kỳ.

## APP-5 · Click đơn trong lịch sử → chi tiết đơn
- Ở tab Đơn hàng, chạm 1 đơn → mở **`order_details_screen.dart`** (đã có) với đơn đó. BE đã có **`bt.saleman/read_order`** — chỉ **nối dây**, không viết endpoint mới.

## APP-6 · Hiện tồn khi chọn sản phẩm (`create_order_screen.dart`)
- Ở danh sách/ô chọn sản phẩm: hiển thị **tồn khả dụng** cạnh mỗi SP (field `available` BE mới trả trong catalog).
- **Refresh realtime khi có mạng**: mở màn chọn SP → gọi `products_stock` để cập nhật; **offline** → dùng số từ bootstrap. Hiển thị **nhãn thời điểm cập nhật** (`stock_at`, vd "Tồn cập nhật 10:15") để sale biết số có thể cũ.
- Tồn ≤ 0 → hiển thị rõ (vd "Hết hàng", chữ đỏ). KHÔNG tự chặn đặt (BE vẫn là nơi validate cuối).

## APP-7 · Màn tồn kho: tồn cao lên trên (`inventory_screen.dart`)
- Mặc định **sort giảm dần theo số lượng tồn**. Giữ tìm kiếm hiện có.

## DoD (App)
- `flutter analyze` 0 error/warning + `flutter test` pass.
- Kiểm tay: tìm kiếm lọc đúng (kể cả gõ không dấu); KH đã check-out tụt xuống dưới nhưng **số thứ tự gốc không đổi**; 3 nút nằm ngang, nút Viếng thăm đổi màu đúng 3 trạng thái; Lịch sử hiện 10 đơn + 5 viếng thăm; chạm đơn → mở chi tiết; màn chọn SP hiện tồn khả dụng + nhãn thời điểm; màn tồn kho sort tồn cao trước.
- Commit tách theo mục. PR vào nhánh chính của App.

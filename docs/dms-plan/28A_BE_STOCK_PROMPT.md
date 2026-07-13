# Prompt — Agent BACKEND (lilog1-prod): Phơi tồn khả dụng cho App Sale

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **Làm trước** prompt App (App cần field tồn từ BE).

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Việc: **phơi tồn khả dụng của sản phẩm cho App Sale** (để sale thấy tồn khi chọn SP lên đơn). Bám code sẵn có, **KHÔNG dựng logic tồn mới**.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — nếu có thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/stock-for-app` — xác nhận `git branch --show-current` đúng và tách từ đỉnh `prod`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

## Quyết định đã chốt (user)
- Số hiển thị = **TỒN KHẢ DỤNG** = `instock − pending` (đã trừ lượng đang bị đơn khác giữ). KHÔNG dùng tồn thô.
- App sẽ dùng **tồn từ bootstrap (offline) + refresh realtime khi có mạng** → BE phải cấp cả 2 đường.

## Hạ tầng đã có — TÁI DÙNG, đừng viết lại
- `sale.order.check_availability(orderId, owner, product_ids)` → `{ [product]: { instock, pending } }`.
- `modules/btnet/models/bt.saleman.js` (preview/read_order) **đã tính sẵn khả dụng**: `availability[p].instock -= availability[p].pending`.
- View `vw_product_instock` (SUM `qty_instock` theo product từ `wh_inventory_line`).
- Catalog App: `modules/route/models/rt.mobile.js` → `_salable_products()` (dùng bởi `sync_bootstrap`/`sync_delta`) — hiện chỉ trả `id, code, name, list_price` + `units`.

## Việc

### 1. Catalog offline — `rt.mobile._salable_products()`
- Thêm cho mỗi sản phẩm: **`available`** (tồn khả dụng) + **`stock_at`** (timestamp thời điểm tính tồn).
- Nguồn: `vw_product_instock` trừ lượng pending — **tái dùng đúng công thức của `check_availability`**, KHÔNG tự viết công thức mới.
- Tồn có thể theo **chủ hàng (owner)**: lấy theo owner mặc định của user; nếu không xác định được owner → trả tổng và ghi chú rõ trong code + phần tóm tắt cuối.

### 2. Endpoint refresh realtime — `products_stock`
- Thêm method `products_stock({ products?: int[] })`, quyền **`MOBILE`** (như các method App khác).
- Trả `{ items: [{ product, available }], stock_at }`.
- Không truyền `products` → trả toàn bộ SP `salable = true`.
- App gọi khi mở màn chọn SP **và có mạng**.

### 3. Giữ contract cũ
- **CHỈ THÊM field mới**, không đổi/bỏ field hiện có → App bản cũ vẫn chạy bình thường.

## Test + DoD
- Test: `_salable_products` trả `available`/`stock_at`; `available` = instock − pending (mock `check_availability`); `products_stock` lọc đúng theo `products`, không truyền → trả hết; SP hết hàng → `available` ≤ 0 (không âm-hoá sai).
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit: `feat(route): phơi tồn khả dụng cho App (catalog + products_stock)`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt thay đổi + kết quả test/lint + **nêu rõ tên field App cần dùng** (`available`, `stock_at`) và endpoint `products_stock` để agent App nối đúng.

# Prompt — Agent BACKEND (lilog1-prod): Sắp xếp tồn kho SAI — tồn phải tính TRONG truy vấn

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. Sau khi xong, App cần một chỉnh nhỏ (xem cuối).

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Sửa lỗi **màn Tồn kho trên App sắp xếp sai**.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/inventory-sort` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Triệu chứng (user test thật)
Màn **Tồn kho** trên App, mặc định *"tồn cao lên trên"*:
- Mở lên chỉ thấy **3 sản phẩm có tồn** (57.533 · 10.680 · 1.272), rồi toàn **"Tồn: 0"**.
- Nhưng **gõ tìm "mì"** thì lòi ra **hàng loạt sản phẩm có tồn** (2.100 · 1.641 · 682 · 540 · 150…) — lẽ ra chúng **phải nằm trên** các sản phẩm tồn 0.

## Nguyên nhân gốc (đã xác minh) — **SORT TRÊN DỮ LIỆU ĐÃ BỊ CẮT TRANG**

`modules/btnet/models/bt.product.js` → `search()`:
```js
const products = await ...search(...);              // ① Lấy MỘT TRANG sản phẩm (limit/offset)
if (opts.get_instock) {
    for (let product of products) {                  // ② RỒI MỚI tính tồn cho từng SP trong trang đó
        product.instock = await Inventory.count_instock(product.id, owner, warehouses);
    }
}
```
**Tồn được tính SAU KHI đã phân trang** ⇒ CSDL **KHÔNG THỂ `ORDER BY` theo tồn** — lúc chọn ra 20 sản phẩm, nó **chưa biết** cái nào có tồn.

Phía App (`inventory_screen.dart`) sort ở client:
```dart
_products = _sortByStockDesc(products);   // ← chỉ sắp được ĐÚNG TRANG ĐÃ NẠP
```
⇒ Sản phẩm có tồn nằm ở **trang 3, trang 10** thì **KHÔNG BAO GIỜ nổi lên**.

> ⚠️ **Đây CÙNG MỘT LỚP BUG với "129 đơn · 0 đ"**: **cộng/sắp xếp trên TRANG HIỆN TẠI thay vì trên TOÀN BỘ tập dữ liệu.** Sort/aggregate mà làm sau phân trang thì **luôn sai**, và **sai một cách trông có vẻ hợp lý** nên rất khó phát hiện.

**Bonus:** vòng lặp `for` kia còn là **N+1 query** — 20 sản phẩm = 20 lượt truy vấn tồn riêng lẻ.

---

## Việc

### BE-1 · Tính tồn NGAY TRONG truy vấn (không phải sau)
- Đưa `instock` vào **chính câu truy vấn** lấy sản phẩm (JOIN / subquery / LATERAL trên `wh_inventory_line`), lọc theo **`owner`** + **các kho user được xem** (`wh.warehouse.user.mine()`, và `warehouse` nếu có lọc).
- Khi đó **`ORDER BY instock DESC` chạy TRƯỚC `LIMIT/OFFSET`** ⇒ phân trang đúng, sản phẩm có tồn **luôn nổi lên đầu** dù nằm ở đâu trong tập dữ liệu.
- **Giết luôn N+1**: một truy vấn cho cả trang, thay vì mỗi sản phẩm một lượt.
- ⚠️ **Giữ nguyên công thức tồn** đang dùng trong `Inventory.count_instock` (cùng bộ lọc kho/owner/`qty_instock > 0`). **KHÔNG tự nghĩ ra công thức mới** — số phải **khớp y hệt** trước và sau khi sửa.

### BE-2 · Thêm tuỳ chọn sắp xếp
- `bt.product/search` nhận thêm `sort` (vd `'instock_desc'` · `'name'` · mặc định như hiện tại).
- ⚠️ **KHÔNG đổi thứ tự MẶC ĐỊNH.** `bt.product/search` còn được **màn chọn sản phẩm khi tạo đơn** dùng — đổi mặc định là làm xáo trộn màn đó. Chỉ **thêm tuỳ chọn**, App Tồn kho truyền `sort='instock_desc'`.
- Tồn **bằng nhau** → sắp thứ cấp theo **tên** cho ổn định (tránh thứ tự nhảy lung tung giữa các trang).

### BE-3 · Chống tái diễn (ghi comment vào code)
> **Sắp xếp / tổng hợp PHẢI làm ở tầng truy vấn, TRƯỚC phân trang.** Làm sau khi đã cắt trang thì chỉ đúng trên trang đó — và **sai một cách trông rất hợp lý**. *(Đã từng gây bug "tổng đơn hàng 0đ" và bug này.)*

---

## Việc kèm theo cho App (chỉnh nhỏ — có thể giao agent App sau)
- `lib/screens/inventory/inventory_screen.dart`: **BỎ `_sortByStockDesc`** (sort client-side vô nghĩa trên danh sách phân trang), truyền **`sort: 'instock_desc'`** lên BE và **giữ nguyên thứ tự server trả về**.
- Thứ tự khi **tìm kiếm** cũng phải theo tồn giảm dần (BE lo).

---

## Test + DoD
- 🔺 **Test tái hiện bug (quan trọng nhất):** tập dữ liệu **> 20 sản phẩm**, trong đó sản phẩm có tồn cao **nằm ở cuối** theo thứ tự mặc định → gọi `search(sort='instock_desc', limit=20, offset=0)` → **trang đầu PHẢI chứa các sản phẩm tồn cao nhất**. *(Trước khi sửa: chúng nằm ở trang sau, không bao giờ nổi lên.)*
- **Số tồn KHÔNG đổi** trước/sau khi sửa: so `instock` của cùng một sản phẩm giữa code cũ (`count_instock`) và code mới (trong query) → **phải bằng nhau**. Đây là phép thử bắt buộc.
- Phân trang đúng: trang 1 + trang 2 **không trùng, không sót** sản phẩm nào.
- Tồn bằng nhau → thứ tự **ổn định** giữa các lần gọi.
- **Không N+1**: 20 sản phẩm → **1 truy vấn** (không phải 20).
- **Regression — quan trọng:** màn **chọn sản phẩm khi tạo đơn** (dùng cùng endpoint) **KHÔNG bị đổi thứ tự** (vì mặc định giữ nguyên).
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit: `fix(saleman): tồn kho tính trong truy vấn — sort instock đúng trên toàn tập (hết N+1)`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **xác nhận số tồn không đổi** so với công thức cũ + xác nhận thứ tự mặc định của `bt.product/search` không đổi.

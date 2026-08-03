# Prompt — Agent BACKEND (lilog1-prod): Tồn khi chọn SP lúc lên đơn — theo owner + chỉ SP hiển thị + TÍNH TỒN COMBO

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **Làm TRƯỚC** prompt App `63B`.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Sửa endpoint tồn kho dùng ở **màn chọn sản phẩm lúc lên đơn** (`rt.mobile.products_stock`).

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/order-stock-combo` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## 3 vấn đề cần sửa (đã chẩn đoán, user đã chốt)

### VĐ-1 · `products_stock` gửi body RỖNG → trả 76.082 SP
Log thật: App gửi `[{}]` → BE không biết cần tồn SP nào → trả **toàn bộ catalog** về điện thoại. Thảm hoạ hiệu năng.
→ **App sẽ gửi danh sách id các SP ĐANG HIỂN THỊ** (vài chục). BE **chỉ tính tồn cho đúng các id đó**.

### VĐ-2 · Tồn tính theo `storers[0]`, không theo chủ hàng đang chọn
`products_stock` → `_sale_price_ctx()` tự lấy `storers[0]`. Cùng bẫy với bug bảng giá.
→ **App sẽ gửi `owner`** (chủ hàng đang chọn). BE tính tồn theo owner đó.

### VĐ-3 · 🔴 Combo luôn "Hết hàng" (phần chính)
Combo có **đơn vị ẢO** — kho không nhập "combo" như mặt hàng vật lý → tồn của mã combo = 0 → App hiện "Hết hàng".
→ **Tính tồn combo TỪ tồn các sản phẩm lẻ.**

---

## Quyết định đã chốt (user)
- Tồn = **KHẢ DỤNG** (`instock − pending`), cả SP thường lẫn SP lẻ trong combo.
- **KHÔNG có combo lồng combo** (combo chỉ chứa SP lẻ) — không cần đệ quy.
- Combo → thay "Hết hàng" bằng **"Tồn: X"**. Màn chi tiết combo **GIỮ NGUYÊN**, không đụng.

---

## Việc

### BE-1 · `products_stock` nhận `owner` + danh sách `products`
```js
// Body mới (App gửi): { owner, products: [id, ...] }
async products_stock(arg) {
    const owner = arg.owner || (await this._sale_price_ctx()).owner;   // ưu tiên owner App gửi; fallback cũ để tương thích
    const ids = Array.isArray(arg.products) && arg.products.length
        ? [...unique ids hợp lệ...]
        : /* KHÔNG còn trả toàn bộ catalog — nếu rỗng thì trả [] */ [];
    ...
}
```
- ⚠️ **KHÔNG còn nhánh "rỗng → trả tất cả 76k".** Rỗng → trả `{ items: [], stock_at }`.
- Fallback `_sale_price_ctx().owner` khi App cũ không gửi owner → **giữ tương thích**, đừng vỡ App cũ.

### BE-2 · Tồn khả dụng cho SP thường
- Giữ cơ chế hiện có: `_stock_available(ids, owner)` = `instock − pending` (đã đúng).

### BE-3 · 🔴 Tính tồn COMBO từ SP lẻ
Viết helper `comboAvailable(db, comboIds, owner)`:
```
Với mỗi combo:
  items = product_combo WHERE product = comboId   // [{ item, quantity, unit/qty_unit }]
  Với mỗi item:
     avail_item = tồn KHẢ DỤNG của item (instock − pending), theo owner
     can_make   = floor( avail_item / quantity_mỗi_combo )   // quy về CÙNG đơn vị
  tồn_combo = MIN(can_make của mọi item)      // sản phẩm lẻ thiếu nhất là nút thắt
  Combo không có item / item thiếu toạ độ tồn → tồn_combo = 0
```
- **Đơn vị:** `product_combo.quantity` và tồn của item **phải so cùng đơn vị cơ bản** (`qty_base`). Tái dùng đúng cách quy đổi mà `check_product_availability` / `_do_write` đang dùng — **KHÔNG tự chế công thức quy đổi**.
- **Gom tồn 1 lần:** lấy tất cả `item` của mọi combo → **một** lần `check_availability(0, owner, allItemIds)`, rồi tính từng combo. **KHÔNG** query tồn từng item lẻ (tránh N+1).
- `floor` — không bán được combo lẻ khi thiếu thành phần.

### BE-4 · Ghép kết quả
- Trong `products_stock`: phân loại id nào là **combo** (có trong `product_combo.product`), id nào **thường**.
  - Thường → `available` = tồn khả dụng (BE-2).
  - Combo → `available` = `comboAvailable` (BE-3).
- Trả `{ items: [{ product, available, is_combo }], stock_at }`. Thêm cờ **`is_combo`** để App biết (không bắt buộc App dùng, nhưng tiện).

---

## 🔴 BE-7 · RỦI RO TRANH CHẤP SP LẺ DÙNG CHUNG — vá Mức 1 + Mức 2 (user yêu cầu bổ sung)

### Vấn đề (đã xác minh trong code)
Một SP lẻ nằm trong **nhiều combo**. Tồn combo tính ở BE-3 là **độc lập từng combo**, nhưng tồn SP lẻ là **TÀI NGUYÊN DÙNG CHUNG**:
> Dầu tồn 100. Combo A=2 dầu → "50 combo". Combo B=4 dầu → "25 combo". Cả hai hiện đúng khi xem riêng. Nhưng sale bỏ 50 combo A (ngốn 100 dầu) rồi thêm 1 combo B → **thiếu**, dù màn báo còn 25.

⚠️ **`check_product_availability` hiện có LỖ HỔNG** (dòng ~940):
```js
for (let line of lines) {
    const data = avai[line.product];   // ← kiểm theo MÃ COMBO (đơn vị ảo → instock=0/undefined)
    if (line.qty_base > (data.instock - data.pending)) return false;
}
```
- Kiểm theo `line.product` (mã combo) — **KHÔNG thực sự kiểm SP lẻ bên trong** (chỉ tách item để lấy id đưa vào query, rồi so sai đối tượng).
- **KHÔNG cộng dồn** nhu cầu SP lẻ khi nhiều dòng dùng chung → đúng kịch bản tranh chấp.

### Helper LÕI dùng chung — quy giỏ về nhu cầu SP LẺ, cộng dồn
Viết `explodeToBaseItems(db, lines)`:
```
Với mỗi dòng trong giỏ (product, quantity):
  nếu là COMBO → nở ra các SP lẻ: mỗi item cần (quantity_dòng × quantity_mỗi_combo), quy về qty_base
  nếu là SP THƯỜNG → chính nó (qty_base)
→ CỘNG DỒN theo từng SP lẻ (gộp mọi dòng, kể cả từ nhiều combo khác nhau + SP thường trùng)
→ trả Map { itemId: tổng_qty_base_cần }
```

### Mức 1 · Vá `check_product_availability` (LƯỚI AN TOÀN — bắt buộc)
- Thay vòng lặp per-line bằng: `demand = explodeToBaseItems(lines)` → so **từng SP lẻ**: `tổng_cầu ≤ (instock − pending)` (theo owner, gộp cả pending đơn khác qua `count_former_pending`).
- Thiếu bất kỳ SP lẻ nào → `false`, và (khuyến nghị) trả **SP lẻ nào thiếu + thiếu bao nhiêu** để App báo rõ.
- `create_order` cũng phải đi qua kiểm này (kiểm lần cuối khi tạo đơn) — xác nhận đường đó dùng chung logic.

### Mức 2 · `products_stock` nhận GIỎ HIỆN TẠI → tồn combo trừ theo giỏ
- `products_stock` nhận thêm **`cart`** (các dòng đang có trong giỏ): `[{ product, quantity }]` (tuỳ chọn, rỗng = giỏ trống).
- Tính **tồn lẻ CÒN LẠI** = `(instock − pending) − đã_dùng_trong_giỏ` (từ `explodeToBaseItems(cart)`).
- `comboAvailable` (BE-3) tính trên **tồn lẻ còn lại** này, KHÔNG phải tồn gốc.
- ⇒ Sau khi sale bỏ 50 combo A vào giỏ, mở lại danh sách → Combo B hiện **0** (đúng thực tế), không còn 25.
- `cart` rỗng → hành vi như BE-3 (tồn theo kho, chưa trừ giỏ).

### ⚠️ Lưu ý
- Mức 2 làm **con số đúng theo giỏ**; Mức 1 là **chốt chặn cuối** (phòng lệch giữa lúc xem và lúc tạo đơn, hoặc giỏ thay đổi ở thiết bị khác). **Cần CẢ HAI.**
- Cùng một `explodeToBaseItems` dùng cho cả 2 mức — **một nguồn logic, không viết 2 lần**.

### BE-5 · (Tùy chọn — báo lại, KHÔNG tự làm) màn Tồn kho cũng bị combo = 0
- Màn **Tồn kho** dùng endpoint khác (`bt.product/search` + `get_instock`) → combo ở đó **cũng** hiện 0/hết hàng.
- **KHÔNG sửa trong đợt này** (user chỉ yêu cầu màn lên đơn). Nhưng **helper `comboAvailable` viết cho tái dùng được** + **ghi TODO** để đợt sau áp cho màn Tồn kho.
- ⛔ Việc **sort tồn cao lên trên ở màn Tồn kho** đã có prompt riêng (`54`) — **KHÔNG làm lại ở đây**.

---

## Test + DoD
- 🔺 **VĐ-1:** `products_stock({ products:[a,b,c], owner })` → trả **đúng 3 items**, KHÔNG phải 76k. `products` rỗng → `items: []`.
- 🔺 **VĐ-2:** đổi `owner` → tồn đổi theo owner (SP thường).
- 🔺 **Combo (VĐ-3):** combo = 2×A + 3×B; A khả dụng 100, B khả dụng 60 → `available = min(floor(100/2), floor(60/3)) = min(50,20) = 20`.
- 🔺 Một item của combo **hết** (avail 0) → tồn combo = **0** (đúng "hết hàng").
- 🔺 **Khả dụng, không phải tồn thô:** A instock 100, pending 20 → dùng 80 để tính combo (min trên 80/2=40…).
- **Không N+1:** nhiều combo → gom item tính 1 lần.
- 🔺 **Tranh chấp SP lẻ (Mức 1):** dầu tồn 100; giỏ có 50×Combo A(2 dầu)=100 dầu; thêm 1×Combo B(4 dầu) → `check_product_availability` **trả false** (thiếu 4 dầu), nêu rõ SP lẻ thiếu. *(Trước khi vá: lọt.)*
- 🔺 **Tồn combo trừ theo giỏ (Mức 2):** dầu tồn 100, giỏ có 50×Combo A → `products_stock(cart=[50×A])` → Combo B available = **0** (không còn 25).
- 🔺 **Cộng dồn nhiều combo:** giỏ có Combo A(2 dầu) + Combo B(4 dầu), mỗi cái 1 → tổng cầu dầu = 6, so với tồn 1 lần (không kiểm rời từng dòng).
- `create_order` đi qua đúng kiểm Mức 1 (tạo đơn vượt tồn lẻ → chặn).
- Tương thích: App cũ (không gửi owner) → fallback `storers[0]`, không vỡ.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit tách: `fix(route): products_stock nhận owner + chỉ SP hiển thị (bỏ trả 76k)`, `feat(route): tính tồn combo từ SP lẻ (min theo thành phần)`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **nêu rõ contract** (`products_stock` body `{owner, products[]}`, trả `{items:[{product,available,is_combo}],stock_at}`) + ví dụ số combo để agent App hiển thị đúng + xác nhận helper combo tái dùng được cho màn Tồn kho (TODO).

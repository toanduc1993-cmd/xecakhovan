# Spec — Bảng giá: Ẩn/hiện sản phẩm + Giá bậc thang (kể cả combo)

## Bối cảnh
Bảng giá hiện tại (`modules/sale`):
- `sale_price` (header) — tên, hiệu lực, VAT, `opt_exclusive` (SP ngoài bảng giá),
  `opt_change_price` (quyền sửa giá). Gắn chủ hàng qua `sale_price_storer`.
- `sale_price_item` — `{product, sale_price, price}`, **unique `[product, sale_price]`**:
  mỗi SP đúng **1 giá** trong 1 bảng giá. `price` hiện là `FLOAT`.
- Combo — `product.is_combo` + `product_combo{product(combo), item, quantity, unit, price}`.
  `product_combo.price` = giá 1 đơn vị **thành phần**. Bất biến hiện hữu: khi xuất kho
  tách combo (`sale.order.js` `_issue`/decompose, dòng ~1565–1601) hệ enforce
  **Σ(giá thành phần × SL) == giá dòng combo** → nếu không khớp ném
  *"Giá của combo không khớp với giá của từng thành phần"*.

Nơi giá bảng giá được đọc (đã trace toàn bộ — ảnh hưởng của thay đổi):
1. `sale.price.js` `products()` (dòng 154–205) — **catalog gốc** cho mọi màn (đặt đơn web
   `com-row-edit`, app CVKD `rt.mobile`, `bt.product.search_by_sale_price`). `LEFT JOIN
   sale_price_item ... p.price as price`.
2. `sale.order.js:675–697` `_do_write` — **validate** `line.price` client so bảng giá
   (theo `opt_change_price`), không gán giá.
3. `sale.order.js:1565–1601` decompose — reconciliation combo (dùng `product_combo.price`).
4. `loyalty/lib/redeem.js:77–95` `_resolve_unit_price` — định giá quà (đọc `sale.price.item`
   → fallback `list_price`).
5. `com-row-edit.pug` — UI đặt đơn: chọn SP → `base_price = p.price || list_price`,
   `item.price = base_price × unit_factor`. `quantity_change` (dòng 107) **hiện KHÔNG**
   tính lại giá theo số lượng.

**Quyết định phạm vi (đã chốt với người yêu cầu):**
- **App thành viên = `bt.member`** (nhánh khác, CHƯA merge vào repo này). ⇒ Ở đây chỉ
  **phơi dữ liệu + cờ lọc** trên đường đọc để `bt.member` tiêu thụ. **KHÔNG** tạo
  endpoint member mới trong repo này.
- SP "ẩn" **chỉ** ẩn với app thành viên. **Mọi luồng staff** (đặt đơn back office, app
  CVKD `rt.mobile`, đổi quà loyalty) **vẫn thấy tất cả**.
- Combo bậc thang = **khai giá từng thành phần theo bậc**; giá combo = **Σ giá thành
  phần × SL thành phần** ⇒ tự khớp reconciliation khi xuất kho.

## Mục tiêu (Scope)
1. **Ẩn/hiện** từng SP trong bảng giá (cho app thành viên `bt.member`).
2. **Giá bậc thang** theo số lượng cho SP trong bảng giá; với combo, bậc thang khai theo
   **từng thành phần** (giá combo = tổng).

Ngoài scope: không đổi data zone; không thêm integration pattern; không xây UI/endpoint
cho `bt.member` (nhánh khác); không đụng `product_combo.price` mặc định (giữ nguyên làm
breakdown "bậc 1" khi bảng giá không cấu hình bậc thang combo).

## Quy ước tuân theo repo (lưu ý lệch global rule)
Repo dùng đồng nhất **SERIAL integer PK** + FK integer (xem `sale_price_item`,
`product_combo`, migration `product-image`). Bảng mới **theo convention repo (SERIAL)**
để nhất quán, KHÔNG dùng UUID (khác global rule — repo là nguồn sự thật, không có
CLAUDE.md). Tiền dùng `numeric` (money-safe) như `product_combo.price` — **không** dùng
`FLOAT` (reconciliation so sánh `!==`, float dễ lệch).

## Thiết kế dữ liệu

### F1 — Ẩn/hiện: cột mới trên `sale_price_item`
Migration thêm:
```
sale_price_item.hidden  boolean NOT NULL DEFAULT false
```
- `false` = hiện (mặc định, giữ nguyên hành vi cũ). `true` = ẩn khỏi app thành viên.
- Khai thêm field `hidden` vào model `SalePriceItem` (đọc/ghi qua CRUD sẵn có).

### F2 — Bậc thang: 2 bảng mới
**`sale_price_tier`** — một bậc giá của 1 dòng bảng-giá (SP thường **và** combo):
```
id               serial PK
sale_price_item  integer NOT NULL REFERENCES sale_price_item ON DELETE CASCADE
min_qty          numeric  NOT NULL           -- ngưỡng SL theo ĐVCB: mua >= min_qty
price            numeric                      -- giá 1 ĐVCB của SP (SP thường).
                                              -- Combo: để NULL, giá = Σ tier item (xem dưới)
UNIQUE (sale_price_item, min_qty)
INDEX (sale_price_item)
```
**`sale_price_tier_item`** — breakdown giá **thành phần** theo bậc (chỉ combo):
```
id               serial PK
sale_price_tier  integer NOT NULL REFERENCES sale_price_tier ON DELETE CASCADE
item             integer NOT NULL REFERENCES product          -- SP thành phần (product_combo.item)
price            numeric NOT NULL                             -- giá 1 ĐVCB thành phần tại bậc này
UNIQUE (sale_price_tier, item)
INDEX (sale_price_tier)
```

**Ngữ nghĩa giá bậc thang (chốt):**
- `sale_price_item.price` = **giá cơ sở = bậc ngầm định `min_qty = 1`**. Bảng giá chưa
  cấu hình bậc nào ⇒ hành vi y hệt hiện tại (mọi reader cũ đọc `price` vẫn đúng).
- Áp giá **theo tổng số lượng, toàn bộ đơn giá** (không marginal): chọn bậc có `min_qty`
  lớn nhất mà `min_qty <= qty_base`; không bậc nào khớp ⇒ dùng `sale_price_item.price`.
- Combo tại bậc T: `giá_combo_T = Σ (tier_item.price × product_combo.quantity)` (ĐVCB).
  Bậc cơ sở (qty=1) tiếp tục dùng `product_combo.price` (giữ bất biến cũ).

## Thiết kế code

### Model
- `sale.price.tier.js` (mới) — `permissions {read: VIEW_ORDER, write: PRICE, delete: MANAGE}`.
- `sale.price.tier.item.js` (mới) — cùng quyền.
- Đăng ký 2 model vào `modules/sale/index.js` `models[]` (cạnh `sale.price.item`).
- `sale.price.item.js`: thêm field `hidden`. Cân nhắc method `write_tiers(item_id, tiers)`
  giao dịch hoá (xoá + ghi lại bậc + breakdown trong 1 transaction, validate combo).

### Hàm phân giải giá (nguồn sự thật duy nhất)
Thêm helper **server-side** để MỌI nơi dùng chung (chống lệch giữa UI và validate):
- `SalePrice.resolve_tier_price(sale_price_item_row, qty_base)` → `{price, tier_id|null,
  breakdown: [{item, price}]|null}`. Trả giá 1 ĐVCB đã chọn bậc.
- `products()` (dòng 154–205): trả thêm cho mỗi SP mảng `tiers: [{min_qty, price,
  items?}]` (kèm breakdown combo). Giữ nguyên field `price` (bậc cơ sở) để reader cũ
  không đổi. Thêm **tuỳ chọn** `opts.member_visible === true` ⇒ thêm điều kiện SQL
  `AND p.sale_price IS NOT NULL AND COALESCE(p.hidden,false) = false` (chỉ `bt.member`
  truyền cờ này; mặc định KHÔNG lọc ⇒ staff thấy tất cả).

### Luồng đặt đơn (web `com-row-edit.pug`)
- `products()` đã trả `tiers` ⇒ khi `quantity_change` (dòng 107): tính `qty_base`, chọn
  bậc, đặt lại `item.base_price` = giá bậc, `item.price = base_price × unit_factor`
  (trừ khi user đã tự sửa giá `_user_price` — tôn trọng như hiện tại).
- Combo: giá dòng combo = giá bậc combo (Σ breakdown). Không đổi cấu trúc dòng combo.

### Validate ghi đơn (`sale.order.js:675–697`)
- Thay `sale_price_item.price` bằng `resolve_tier_price(item, qty_base).price` khi so
  `opt_change_price` (DISALLOW/ALLOW_HIGHER) ⇒ validate theo **giá bậc đúng số lượng**,
  không phải giá cơ sở.

### Decompose combo (`sale.order.js:1565–1601`)
- Khi tách combo, xác định bậc áp dụng (theo `line.qty_base` + `sale_price` của đơn).
  Có bậc combo (`sale_price_tier_item`) ⇒ dùng `tier_item.price` cho thành phần; không có
  ⇒ giữ `product_combo.price` (đường cũ). Reconciliation `Σ item.price × SL == line.price
  × line.quantity` vẫn giữ (giờ khớp theo breakdown của bậc).

### Loyalty (`redeem.js:77–95`)
- `_resolve_unit_price` nhận thêm `qty` (đã có sẵn ở caller `_priced_lines`) ⇒ dùng
  `resolve_tier_price` thay vì đọc thẳng `spi.price`. Không có bậc ⇒ y như cũ.

## UI back office (`modules/sale/views/price/`)
- **F1**: `form.pug` (danh sách SP trong bảng giá) thêm cột **"Hiển thị"** (toggle) +
  bulk action Ẩn/Hiện SP đã chọn; `dl-add-product.pug` thêm checkbox `hidden`. Thêm
  `hidden` vào `options.fields`.
- **F2**: mỗi dòng SP thêm nút **"Bậc thang"** → modal quản lý bậc (`min_qty`, `price`).
  - SP thường: bảng bậc `[SL từ | Giá]`.
  - Combo (`is_combo`): mỗi bậc hiện lưới **thành phần × giá**; giá combo của bậc = Σ
    (giá thành phần × SL thành phần) tính **read-only** cho người nhập thấy, gửi
    breakdown lên `write_tiers`.
  - Lưu qua `execute('sale.price.item','write_tiers', [...])`.

## Migration (Expand → Migrate → Contract)
- **Expand** (PR này): 1 migration `..._sale-price-hidden-and-tiers.js`
  - `addColumn sale_price_item.hidden` (IF NOT EXISTS, default false).
  - `createTable sale_price_tier`, `sale_price_tier_item` + index FK.
  - Idempotent (`IF NOT EXISTS`). `down`: drop 2 bảng + drop column.
- Không backfill/patch dữ liệu (không dùng migration vá data). Bậc cơ sở lấy ngầm từ
  `sale_price_item.price` sẵn có — không cần seed.

## Tính đúng đắn / lưu ý
- **Tương thích ngược tuyệt đối**: chưa cấu hình bậc nào ⇒ mọi reader đọc `price` như cũ;
  `member_visible` mặc định tắt ⇒ staff không bị lọc; combo chưa có tier breakdown ⇒
  decompose dùng `product_combo.price` như cũ.
- **Một nguồn giá**: UI + validate đơn + decompose + loyalty đều gọi
  `resolve_tier_price` ⇒ không lệch giá giữa lúc chọn và lúc ghi.
- **Reconciliation combo** phải khớp theo bậc — validate lúc `write_tiers`: bậc combo bắt
  buộc đủ breakdown cho **mọi** thành phần của combo (khớp `product_combo`), và
  `min_qty >= 1`, tăng dần, không trùng.
- **Đơn vị**: mọi ngưỡng/giá bậc theo **ĐVCB** (qty_base) — thống nhất với cách
  `sale_price_item.price` và `product_combo` đang lưu; UI quy đổi `× unit_factor` khi hiển thị.
- **Số học tiền**: dùng `numeric` + `core.utils.round`; decompose so khớp nên làm tròn
  nhất quán (2 chữ số) 2 vế trước khi so `!==` (giảm rủi ro lệch float sẵn có).
- **Event/cache**: `sale.price.item.write` đã `_publish_change`; `write_tiers` phát cùng
  event để `bt.member`/cache đồng bộ.
- **ADR?**: 2 bảng mới là **bảng chi tiết của entity bảng-giá sẵn có** (không phải
  canonical entity mới, không đổi zone/pattern) ⇒ đánh giá **không cần ADR**; nếu Arch
  Lead xem là "thêm entity" thì bổ sung ADR ngắn trước merge.

## Test
- **F1 ẩn/hiện**:
  - `products({member_visible:true})` KHÔNG trả SP `hidden=true`; mặc định (staff) trả đủ.
  - Toggle 1 SP → chỉ SP đó đổi; bulk Ẩn/Hiện đúng tập chọn.
  - rt.mobile / đặt đơn web / loyalty vẫn thấy SP ẩn (regression: không lọc nhầm).
- **F2 bậc thang SP thường**:
  - `resolve_tier_price`: qty dưới bậc nhỏ nhất → giá cơ sở; đúng bậc; trên bậc cao nhất
    → giá bậc cao nhất; biên `qty == min_qty`.
  - Đặt đơn: đổi số lượng → giá dòng nhảy bậc; validate `opt_change_price` theo giá bậc.
- **F2 combo**:
  - `write_tiers` combo: reject nếu thiếu breakdown thành phần / min_qty trùng / giảm dần.
  - Decompose theo bậc: Σ breakdown × SL == giá dòng combo (pass); cố tình lệch → ném
    đúng lỗi reconciliation.
  - Combo không cấu hình tier → decompose dùng `product_combo.price` (regression pass).
- **Regression bug-fix**: mỗi lỗi phát hiện kèm test reproduce (fail trước, pass sau).

## Done / Next / Handoff
- **Done (spec)**: chốt data model (2 bảng + cột `hidden`), điểm tích hợp giá (5 nơi),
  ngữ nghĩa bậc thang + combo, migration Expand, bộ test.
- **Next**: Arch Lead review spec → implement theo thứ tự: migration → model/`resolve_tier_price`
  → `products()` + validate/decompose/loyalty → UI → test.
- **Handoff**: app thành viên `bt.member` (nhánh khác) chỉ cần gọi
  `sale.price.products([...], {sale_price, owner, member_visible:true})` để lấy danh mục
  đã lọc ẩn + kèm `tiers` — không đổi gì thêm phía repo này.

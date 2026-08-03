# Prompt — Agent BACKEND (lilog1-prod): Bảng giá theo CHỦ HÀNG ĐANG CHỌN (Phương án B)

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **Làm TRƯỚC** prompt App `59B`.
> 📄 Bối cảnh đầy đủ: `docs/dms-plan/58_BAO_CAO_LOI_BANG_GIA.md`.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Triển khai **Phương án B**: bảng giá suy từ **chủ hàng ĐANG CHỌN** (`owner` App gửi lên), **KHÔNG phải** `storers[0]`.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/sale-price-by-owner` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Bug (đã chẩn đoán xong bằng log chạy thật trên PROD)

CVKD có 2 chủ hàng `[81 Đà Nẵng, 73 Phú Thọ]`, **chọn Phú Thọ (73)** trên App → nhưng nhận **bảng giá 84 (Đà Nẵng)**.

**Nguyên nhân:** bảng giá được suy từ **`storers[0]`** — chủ hàng **ĐẦU TIÊN** trong danh sách (một thứ tự **tình cờ**) — chứ **KHÔNG phải** chủ hàng CVKD đang chọn. **Chủ hàng đang chọn chưa bao giờ được đưa vào công thức.**

### Cấu hình thực tế trên PROD (đã xác minh)
```
bt.saleman.sale_price.81  = 84    (Đà Nẵng — có override riêng)
bt.saleman.sale_price     = 65    (bảng giá CHUNG/mặc định — chính là bảng giá Phú Thọ)
bt.saleman.sale_price.73  = KHÔNG TỒN TẠI
```

### Vì sao ADMIN đúng còn SALEMAN sai (cùng chọn Phú Thọ 73)
| | `storers[0]` | Tra khoá | Kết quả |
|---|---|---|---|
| **ADMIN** | 95 (BTCom Home) | `.95` không có → rơi về global | **65** ✅ đúng **do may mắn** |
| **SALEMAN** | 81 (Đà Nẵng) | `.81` = **84** → chặn mất đường rơi về global | **84** ❌ **sai** |

⇒ **Cơ chế fallback KHÔNG sai. Đầu vào của nó sai** (`storers[0]` thay vì owner đang chọn).

### 🔴 Nặng nhất — KHÔNG chỉ sai hiển thị, ĐƠN HÀNG THẬT cũng sai
`create_order` chỉ ghi đè bảng giá **khi setting của owner > 0**. Phú Thọ chưa có setting ⇒ **giữ nguyên `sale_price` App gửi (84)** ⇒ **đơn hàng thật được tạo bằng bảng giá Đà Nẵng.**

> **Code KHÔNG đổi** — logic có từ commit cũ `a2ed4121`. Trước nay mỗi CVKD chỉ có **1 chủ hàng** nên `storers[0]` **luôn trùng** chủ hàng đang chọn → đúng **một cách tình cờ**. Gán chủ hàng thứ 2 đã kích hoạt bug.

---

## ✅ Quyết định đã chốt (user)
1. **Phương án B**: giữ cơ chế setting, nhưng **lấy theo `owner` đang chọn**.
2. **GIỮ fallback về bảng giá chung** (`bt.saleman.sale_price`) khi chủ hàng chưa có setting riêng — **KHÔNG chặn cứng**.
   ⇒ **Không cần cấu hình gì thêm**: `owner=73` → `.73` không có → rơi về global **65** = **đúng bảng giá Phú Thọ**.
3. **NHƯNG fallback phải KÊU TO** — xem BE-1. (Hiện nó im lặng, và chính sự im lặng đó đốt cả ngày điều tra.)
4. **Phạm vi: CHỈ bảng giá.** ⛔ KHÔNG đụng `products_stock`, catalog offline, các chỗ nuốt lỗi khác.

---

## Bản đồ 5 chỗ (đã rà kỹ — KHÔNG cần rà lại)
| Vị trí | Hiện tại | Cần thành |
|---|---|---|
| `modules/btnet/models/bt.saleman.js:~598-602` — `profile()` | global → override theo **`storers[0]`** | ❌ **Bỏ logic này** |
| `modules/btnet/models/bt.product.js:~30` — `search_by_sale_price()` | đọc `.{opts.owner}` **chỉ để CHẶN** | ✅ Dùng để **QUYẾT ĐỊNH** |
| `modules/btnet/models/bt.saleman.js:~1016` — `create_order()` | `if (sale_price_by_storer > 0) order.sale_price = …` | ✅ **LUÔN** set theo `order.owner` |
| `modules/route/models/rt.mobile.js:~523-528` — `_sale_price_ctx()` | global → override theo **`storers[0]`** | ⚠️ Xem BE-5 (ngoài phạm vi, chỉ thêm TODO) |
| `modules/btnet/index.js:38` | khai báo setting global | Giữ nguyên |

---

## Việc

### BE-1 · Helper dùng chung — **một nguồn duy nhất quyết định bảng giá**
`modules/btnet/lib/sale_price.js`:
```js
/**
 * Bảng giá của một chủ hàng.
 *   1) Setting riêng của chủ hàng: bt.saleman.sale_price.{owner}
 *   2) Không có → bảng giá CHUNG: bt.saleman.sale_price   (+ LOG CẢNH BÁO)
 *   3) Cả hai đều không có → NÉM LỖI (không đoán)
 */
async function salePriceForOwner(db, owner, log) {
    if (!owner) throw new Error('Thiếu chủ hàng (owner)');
    const Setting = db.getModel('res.setting');

    const own = await Setting.readInt('bt.saleman.sale_price.' + owner, 0);
    if (own > 0) return own;

    const fallback = await Setting.readInt('bt.saleman.sale_price', 0);
    if (!fallback) {
        throw new Error(`Chủ hàng "<tên>" chưa có bảng giá, và hệ thống chưa có bảng giá mặc định — liên hệ quản trị viên`);
    }
    // 🔊 KHÔNG IM LẶNG: đây chính là cái bẫy đã đốt cả ngày điều tra.
    if (log) log.warn({ owner, fallback },
        `Chủ hàng "<tên>" (${owner}) CHƯA có bảng giá riêng — đang dùng BẢNG GIÁ MẶC ĐỊNH (${fallback})`);
    return fallback;
}
```
- Lấy **TÊN chủ hàng** cho thông báo (không chỉ id) — người vận hành đọc là biết phải gán gì.
- **Mọi chỗ cần bảng giá đều gọi helper này.** Không chỗ nào tự đọc setting nữa.
- ⚠️ **Cảnh báo cho tương lai** (ghi vào comment đầu file): bảng giá CHUNG hiện là **65 = bảng giá Phú Thọ**. Mở chủ hàng mới mà quên tạo setting riêng → **lặng lẽ bán bằng giá Phú Thọ**. Log cảnh báo ở trên chính là để bắt tình huống đó.

### BE-2 · `bt.product.search_by_sale_price` — BE tự quyết, KHÔNG tin App
```js
// TRƯỚC: chỉ dùng để chặn, rồi vẫn xài opts.sale_price do App gửi
const sale_price_by_storer = await Setting.readInt('bt.saleman.sale_price.' + opts.owner, 0);
if (sale_price_by_storer > 0 && opts.sale_price != sale_price_by_storer) throw ...

// SAU: BE TỰ QUYẾT theo owner
const sale_price = await salePriceForOwner(this.db, opts.owner, this.log);
// dùng `sale_price` này — BỎ QUA opts.sale_price hoàn toàn
```
- ⚠️ **Tương thích ngược:** App bản cũ **vẫn gửi `sale_price`** → **BỎ QUA, ĐỪNG ném lỗi**. Ném lỗi sẽ làm **App cũ đang chạy trên máy sale chết ngay**. Bảng giá của owner **luôn đúng hơn** thứ App gửi.

### BE-3 · `bt.saleman.create_order` — LUÔN set theo owner (🔴 quan trọng nhất)
```js
// TRƯỚC — chỉ ghi đè KHI CÓ setting ⇒ Phú Thọ (chưa setting) giữ nguyên bảng giá Đà Nẵng App gửi
const sale_price_by_storer = await Setting.readInt('bt.saleman.sale_price.' + order.owner, 0);
if (sale_price_by_storer > 0) { order.sale_price = sale_price_by_storer; }

// SAU — LUÔN quyết theo owner của đơn
order.sale_price = await salePriceForOwner(this.db, order.owner, this.log);
```
🔴 **Đây là chỗ chặn "đơn hàng sai giá".** Hiện đơn thật đang được ghi bằng bảng giá của chủ hàng khác.

### BE-4 · `bt.saleman.profile` — bỏ `storers[0]`
- **Bỏ hẳn** đoạn `sale_price = readInt('bt.saleman.sale_price.' + storers[0].id, …)`.
- **Giữ field `sale_price` trong response** (App bản cũ parse không vỡ) nhưng trả **`null`/`0`** + comment **DEPRECATED**: *bảng giá nay do BE quyết theo `owner` ở từng lời gọi; App KHÔNG được dùng field này.*
- Vẫn trả **đủ danh sách `storers`** như cũ.

### BE-5 · `rt.mobile._sale_price_ctx()` — NGOÀI PHẠM VI, chỉ ghi TODO
- Hàm này phục vụ **catalog offline** (`sync_bootstrap`) + **`products_stock`** → **KHÔNG sửa trong đợt này** (user đã chốt phạm vi).
- **Thêm comment TODO rõ ràng**: *vẫn dùng `storers[0]` → sẽ sai bảng giá khi CVKD có nhiều chủ hàng, đặc biệt khi OFFLINE. Xử lý đợt sau — xem `58_BAO_CAO_LOI_BANG_GIA.md` §8.*

### BE-6 · Rà setting global
- Sau BE-1..BE-4, **grep toàn repo** xem còn ai đọc `'bt.saleman.sale_price'` (không có hậu tố `.{id}`) ngoài helper → **liệt kê trong tóm tắt**.
- **KHÔNG xoá** khai báo setting (`btnet/index.js:38`).

---

## Test + DoD
- 🔺 **Test bug gốc:** CVKD có `storers = [81, 73]`, gọi `search_by_sale_price(owner=73)` → trả bảng giá của **73** (rơi về global **65**), **KHÔNG phải 84** của `storers[0]`.
- 🔺 **Test bỏ qua sale_price App gửi:** App gửi kèm `sale_price=84` sai → BE **vẫn dùng bảng giá của owner**, **KHÔNG ném lỗi**.
- 🔺 **Test đơn hàng (quan trọng nhất):** `create_order(owner=73)` → `order.sale_price` = bảng giá của **73** (= 65), **bất kể** App gửi gì. Trước khi sửa: đơn ghi **84**.
- 🔺 **Test fallback KÊU TO:** owner chưa có setting riêng → **có log cảnh báo** kèm **tên chủ hàng** + id bảng giá mặc định. Cả setting riêng lẫn global đều không có → **ném lỗi** (không đoán).
- 🔺 **Regression — BẮT BUỘC:** CVKD chỉ có **1 chủ hàng** → **kết quả y hệt trước khi sửa**. Đây là đa số người dùng hiện tại, **không được làm hỏng**.
- Chọn owner=81 (có setting riêng 84) → nhận **84** ✅ (đúng, vì đang bán cho Đà Nẵng).
- `profile` vẫn trả đủ `storers`; `sale_price` = null/0 + comment DEPRECATED.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit tách: `feat(saleman): helper salePriceForOwner — bảng giá theo chủ hàng + cảnh báo khi dùng mặc định`, `fix(saleman): search_by_sale_price + create_order quyết bảng giá theo owner (bỏ storers[0])`, `fix(saleman): profile deprecate sale_price`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **xác nhận KHÔNG cần cấu hình thêm để deploy** (fallback global 65 đã đúng cho Phú Thọ) + liệt kê chỗ còn đọc setting global + xác nhận đã ghi TODO ở `_sale_price_ctx`.

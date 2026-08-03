# Prompt — Agent BACKEND (lilog1-prod): Khôi phục hành vi cũ — CVKD lấy được bảng giá (hết Access denied)

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **THUẦN BE** — không đụng App.
> ⚠️ Đây là **REGRESSION do commit `455157e8` gây ra**, không phải lỗi cấu hình. Đọc kỹ phần nguyên nhân.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). **Khôi phục hành vi bản cũ**: tài khoản CVKD lấy được **bảng giá + danh sách sản phẩm theo chủ hàng** trên App.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/restore-price-access` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Triệu chứng (PROD)
Cùng **một chủ hàng**, nhưng:
| | Tài khoản **CVKD** (sai) | Tài khoản **admin** (đúng) |
|---|---|---|
| Danh sách SP | Bia, Coca, Redbull — **sản phẩm thô** | **COMBO…** — đúng bảng giá |
| Giá | **0 đ** | **2.785.000 đ** (giá thật) |
| Tồn kho | Hiện đúng ✅ | Hiện đúng ✅ |

⚠️ **Tồn kho hiện ĐÚNG** ⇒ `owner` (chủ hàng) **resolve thành công**. Vấn đề **KHÔNG phải chủ hàng**, mà đúng ở khâu **lấy bảng giá**.

## Nguyên nhân gốc (đã xác minh bằng `git show`) — REGRESSION

**BẢN CŨ** (`_sale_price_map`, trước commit `455157e8`) — **chạy tốt với mọi CVKD**:
```js
const Item = this.db.getModel('sale.price.item');      // ← KHÔNG truyền user context
const items = await Item.search([['sale_price','=',salePrice], ['product','IN',productIds]], …);
```
→ Không có user context ⇒ **ORM KHÔNG kiểm quyền** ⇒ CVKD lấy được giá bình thường.

**BẢN MỚI** (commit `455157e8`) — **gây lỗi**:
```js
const SalePrice = this.db.getModel('sale.price', this.context || { user: this.user });   // ← CÓ user context
rows = await SalePrice.products([], { sale_price, owner, … });
```
→ Có user context ⇒ ORM **kiểm quyền** ⇒ `sale.price.permissions().products = auth.VIEW_ORDER.id` ⇒ CVKD **không có `VIEW_ORDER`** ⇒ ném **`Access denied!`** (`core/auth.js:162`) ⇒ **bị `catch` NUỐT** ⇒ rơi xuống fallback ⇒ **sản phẩm thô + `list_price` = 0đ**.

**Nghịch lý:** commit đó nhằm *"đồng nhất với luồng đặt đơn"*. Nhưng luồng đặt đơn thật (`bt.product.search_by_sale_price`) chạy dưới quyền **`MOBILE`**, còn gọi **thẳng** `sale.price` **kèm user context** thì đòi **`VIEW_ORDER`** — **một cánh cửa khác, ổ khoá khác**.

## Quyết định user
> **KHÔI PHỤC HÀNH VI BẢN CŨ.** **KHÔNG** cấp `VIEW_ORDER` cho CVKD — làm vậy là **nới quyền cho sale đọc bảng giá của MỌI chủ hàng**, sai về bảo mật.

---

## Việc

### BE-1 · Bỏ user context ở lời gọi model NỘI BỘ (`rt.mobile.js:~400`)
```js
// TRƯỚC (gây Access denied cho CVKD):
const SalePrice = this.db.getModel('sale.price', this.context || { user: this.user });

// SAU:
const SalePrice = this.db.getModel('sale.price');   // không user context — như bản cũ
```
**Vì sao AN TOÀN — quyền đã được gác ở CỬA VÀO rồi:**
- Đây là endpoint **`MOBILE`** (`sync_bootstrap`/`sync_delta`) — chỉ CVKD đã xác thực mới gọi được.
- `owner` lấy từ **chính chủ hàng của sale** (`StorerUser.mine()`) — sale **KHÔNG THỂ** lấy bảng giá của chủ hàng khác dù có cố.
- ⇒ Kiểm quyền lần nữa ở tầng model là **thừa và đặt SAI CHỖ**: nó **chặn nhầm chính người dùng hợp lệ**, không chặn được kẻ xấu nào.

⚠️ **Vẫn phải giữ `owner` + `sale_price` truyền vào `SalePrice.products()`** — đó mới là thứ giới hạn phạm vi dữ liệu. **Đừng bỏ**.

### BE-2 · 🔴 THÔI NUỐT LỖI — đây mới là lý do bug này khó tìm
```js
} catch (e) {
    this.log.warn({ err: e.message }, 'sale.price.products soft-fail → fallback salable');   // ← WARN, im lặng
    rows = null;   // → fallback: SP thô + 0đ
}
```
Lỗi **`Access denied`** là **lỗi cấu hình/phân quyền nghiêm trọng, cần người xử lý NGAY**. Nhưng code **nuốt nó** rồi lặng lẽ trả **giá 0đ** — một mức giá **trông hoàn toàn hợp lệ**. Sale thật sẽ **báo giá 0đ cho khách và chốt đơn** mà không ai biết.

- **Nâng log lên `error`**, kèm đủ ngữ cảnh (`user`, `owner`, `sale_price`, message gốc).
- **Trả cờ trong response** cho App biết bảng giá **KHÔNG áp được** (vd `price_source: 'fallback'` + `price_error`), để App còn hiển thị/xử lý. *(App dùng cờ này thế nào là việc của App — chỉ cần BE trả ra.)*
- ⛔ **KHÔNG tự sửa logic giá / chặn lên đơn** — đó là **việc của bên kinh doanh**, ngoài phạm vi. Chỉ **THÔI GIẤU lỗi**.

### BE-3 · Rà các chỗ CÙNG BẪY
Các endpoint **MOBILE** đang truyền user context vào model nội bộ — **cùng nguy cơ đâm vào bức tường quyền**:
```
rt.mobile.js:400   getModel('sale.price', this.context || { user: this.user })   ← đang sửa
rt.mobile.js:501   getModel('res.setting', ctx)
rt.mobile.js:503   getModel('wh.storer.user', ctx)
bt.saleman.js:87   getModel('rt.dashboard', this.context || { user: this.user })
bt.saleman.js:98   getModel('rt.attendance', this.context || { user: this.user })
bt.saleman.js:593  getModel('wh.warehouse.user', this.context)
bt.saleman.js:595  getModel('wh.storer.user', this.context)
bt.saleman.js:597  getModel('res.setting', this.context)
```
- Với **từng chỗ**: kiểm quyền `read`/method của model đó — **CVKD (chỉ có `rt_mobile`) có qua được không?**
- Chỗ nào CVKD **không qua được** → **bỏ user context** (guard đã ở endpoint) hoặc **báo lại** nếu cần user context vì lý do nghiệp vụ thật.
- **Lập bảng báo cáo**: vị trí · model · quyền yêu cầu · CVKD có không · xử lý.
- ⚠️ **Đừng bỏ user context bừa bãi.** Chỉ bỏ khi **guard đã được gác ở endpoint** (phạm vi dữ liệu do tham số quyết định, không do quyền user). Nếu model **dựa vào user context để lọc dữ liệu** (vd `StorerUser.mine()` cần biết user là ai) → **PHẢI GIỮ**.

### BE-4 · Nguyên tắc chống tái diễn (ghi vào comment code)
> **Endpoint `MOBILE` đã gác quyền ở cửa vào.** Model gọi **nội bộ** bên trong **KHÔNG truyền user context** — trừ khi model cần biết user để **lọc dữ liệu** (vd `mine()`).
> Truyền user context vào model nội bộ = **kiểm quyền hai lần bằng hai bộ quyền khác nhau** ⇒ chặn nhầm chính người dùng hợp lệ.

---

## Test + DoD
- 🔺 **Test tái hiện regression:** giả lập user **CHỈ có `rt_mobile`** (không có `VIEW_ORDER`) → `_salable_products()` **PHẢI trả đúng danh sách bảng giá + giá thật**, **KHÔNG** rơi vào fallback. *(Trước khi sửa: ném Access denied → fallback → 0đ.)*
- Vẫn giới hạn đúng phạm vi: `owner` + `sale_price` vẫn được truyền → sale **KHÔNG** lấy được bảng giá của chủ hàng khác. **Test riêng điều này.**
- `SalePrice.products()` lỗi vì lý do khác → log mức **`error`** + response có cờ `price_source: 'fallback'`.
- **Bảng rà soát BE-3** (8 vị trí) — vị trí · model · quyền · CVKD có không · xử lý.
- Regression: admin vẫn chạy đúng như trước.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit tách: `fix(route): CVKD lấy được bảng giá — bỏ user context ở lời gọi sale.price nội bộ (regression 455157e8)`, `fix(route): thôi nuốt lỗi Access denied ở luồng bảng giá`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **bảng rà soát BE-3** + xác nhận **KHÔNG cấp thêm quyền nào cho CVKD** và **KHÔNG đụng logic giá/chặn đơn**.

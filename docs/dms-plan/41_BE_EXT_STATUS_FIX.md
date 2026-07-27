# Prompt — Agent BACKEND (lilog1-prod): Vá lỗi `Trường "Trạng thái" là bắt buộc` khi ghi `rt_customer_ext`

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **THUẦN BE** — không đụng App.
> ⚠️ Có **1 bug đang nuốt lỗi im lặng làm MẤT DỮ LIỆU** — đọc kỹ chỗ #3.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Vá lỗi **thiếu `status` khi INSERT `rt_customer_ext`**.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/ext-status-fix` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Bug user gặp
Sale bấm **"Cập nhật toạ độ điểm bán"** → App hiện lỗi đỏ: **`Trường "Trạng thái" là bắt buộc`**.

## Nguyên nhân (đã xác minh)
`rt_customer_ext.status` khai báo **`required`**:
```js
status: { datatype: DATATYPES.SHORT_STRING, required, default: "'active'", label: 'Trạng thái' },
```
ORM **kiểm `required` TRƯỚC khi insert** và **KHÔNG tự áp `default`** → mọi lệnh **INSERT** thiếu `status` đều bị ném lỗi.

`save_full` làm **ĐÚNG** (mẫu để noi theo):
```js
const data = Object.assign({ customer, status: 'active' }, existingExt || {}, ext, { customer });
```
Nhưng **3 chỗ khác quên**, và đều chỉ hỏng khi KH **CHƯA có** bản ghi `rt_customer_ext` (tức lần ghi đầu tiên → INSERT).

## 3 chỗ phải sửa
| # | Vị trí | Hậu quả |
|---|---|---|
| 1 | `modules/route/models/rt.mobile.js:~144` — `update_customer_coords` | ❌ **Lỗi đỏ user đang gặp** — sale không cập nhật được toạ độ |
| 2 | `modules/route/models/rt.customer.ext.js` — `set_coords` (admin) | ❌ Admin sửa toạ độ KH chưa có ext → **lỗi y hệt** |
| 3 | `modules/btnet/models/bt.saleman.js:~488` — `create_customer` ghi ext | 🔴 **NGHIÊM TRỌNG — NUỐT LỖI IM LẶNG** |

### 🔴 Chỗ #3 — nguy hiểm nhất, đọc kỹ
```js
const data = Object.assign({}, ext, { customer: full.id });   // ← ext KHÔNG có status
...
await Ext.write(data);
} catch (e) {
    this.log.warn({ err: e.message }, 'create_customer ghi hồ sơ ext soft-fail');   // ← NUỐT LỖI
}
```
App **không gửi `status`** khi tạo KH → `ext` không có `status` → **INSERT thất bại** → nhưng lỗi bị **`catch` nuốt mất**.

**Hậu quả:** sale tạo KH mới điền đủ **Chủ cửa hàng · Loại KH · Zalo · Facebook** → hàng `rt_customer_ext` **KHÔNG được ghi** → **toàn bộ các trường đó BIẾN MẤT**, mà KH vẫn tạo "thành công", **không báo lỗi gì**. Chỉ phát hiện khi mở Quản lý điểm bán thấy trống trơn.

---

## Việc

### 1. Sửa cả 3 chỗ — chỉ set `status` khi TẠO MỚI
```js
const data = { customer, lat, lng, /* ... */ };
if (existed) {
    data.id = existed.id;          // UPDATE → KHÔNG đụng status hiện có
} else {
    data.status = 'active';        // INSERT → phải có status
}
await Ext.write(data);
```
⚠️ **TUYỆT ĐỐI KHÔNG** set `status: 'active'` vô điều kiện — sẽ **ghi đè** KH đang ở trạng thái **`inactive`** (đã ngừng hoạt động) và **hồi sinh KH đã bị ngừng**.

### 2. Chỗ #3 — KHÔNG nuốt lỗi nữa
- Ghi ext thất bại khi **tạo KH** = **mất dữ liệu** (chủ cửa hàng, phân khúc, zalo, fb) → **KHÔNG được `catch` rồi bỏ qua**.
- Đổi thành: **ném lỗi ra** (để App biết và sale nhập lại), hoặc tối thiểu **log mức `error`** + trả cờ cảnh báo trong response. **Đừng để sale tưởng đã lưu.**
- Rà lại các `catch` khác trong luồng tạo/sửa KH: chỗ nào đang nuốt lỗi **ghi dữ liệu người dùng** → **báo lại** trong tóm tắt.

### 3. Chống tái diễn
- Tạo **một helper dùng chung** để ghi `rt_customer_ext` (vd `upsertExt(db, customer, fields)`) — tự lo `status` khi INSERT, giữ nguyên khi UPDATE. **Thay TẤT CẢ chỗ ghi ext sang dùng helper này** (kể cả `save_full`, `create_full`, `import_points`).
- Sau khi sửa: `grep -rn "Ext.write(\|this.write({" modules/` → **mọi lệnh ghi ext đều qua helper**.

---

## Test + DoD
- 🔺 **Test tái hiện bug (bắt buộc):** KH **CHƯA có** bản ghi `rt_customer_ext` → gọi `update_customer_coords` → **THÀNH CÔNG**, hàng ext được tạo với `status = 'active'` + toạ độ đúng. (Trước khi sửa: ném `Trường "Trạng thái" là bắt buộc`.)
- Test `set_coords` (admin): KH chưa có ext → tạo được, `status = 'active'`.
- 🔺 **Test chỗ #3:** `create_customer` với `contact_name` + `zalo_phone` + `facebook_url` cho KH mới → hàng `rt_customer_ext` **THỰC SỰ được ghi** với đủ các trường đó (trước khi sửa: mất sạch, không báo lỗi).
- 🔺 **Test KHÔNG hồi sinh KH ngừng hoạt động:** KH có ext `status = 'inactive'` → cập nhật toạ độ → `status` **VẪN LÀ `inactive`** (không bị đè về `active`).
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit: `fix(route): ghi rt_customer_ext thiếu status khi INSERT (update_customer_coords + set_coords)`, `fix(saleman): create_customer mất trường ext do nuốt lỗi — không catch im lặng nữa`, `refactor(route): helper upsertExt dùng chung`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **xác nhận mọi chỗ ghi `rt_customer_ext` đều qua helper** + liệt kê các `catch` nuốt lỗi ghi dữ liệu người dùng còn sót (nếu có).

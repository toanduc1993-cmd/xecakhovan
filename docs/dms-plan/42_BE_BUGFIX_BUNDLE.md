# Prompt — Agent BACKEND (lilog1-prod): GÓI VÁ 4 BUG (từ test thực địa)

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**.
> ⚠️ **THAY THẾ file `41`.** Làm **PHẦN A TRƯỚC** — nó đang **che giấu** nguyên nhân của PHẦN B.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Vá **4 bug** user báo khi test thật.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/bugfix-bundle` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

# PHẦN A — 🔴 BÁO THÀNH CÔNG GIẢ ở web admin (LÀM TRƯỚC TIÊN)

## Triệu chứng
Admin bấm **Duyệt** ở Hàng đợi phê duyệt → hiện toast xanh **"Đã duyệt"** → nhưng **F5 lại thì yêu cầu VẪN CÒN**, và KH **không hề thay đổi**.

## Nguyên nhân (đã xác minh)
`modules/system/common.js` → `ctrl.execute` — handler của **mọi** lệnh `common-model-execute`:
```js
res.json({ ok: true,  message: "Thành công!", result });   // OK
} catch (error) {
    res.json({ ok: false, message: error.message });        // LỖI → nhưng VẪN là HTTP 200!
}
```
**Lỗi cũng trả HTTP 200**, chỉ khác cờ `ok`.

Còn `modules/route/views/approvals.pug`:
```js
this.$http.post(url, {...}).then(
  function(res){ toastr.success('Đã duyệt'); vm.reload(ref); },  // ← CHẠY, vì HTTP 200
  function(res){ toastr.error(...); }                            // ← chỉ chạy khi HTTP 4xx/5xx
);
```
Frontend **chỉ kiểm mã HTTP, KHÔNG kiểm `res.body.ok`** → lệnh **thất bại** vẫn hiện **toast xanh**, và **thông báo lỗi thật bị nuốt hoàn toàn**.

## Việc A-1 · Sửa TẤT CẢ view của module route
- Rà **toàn bộ** `modules/route/views/*.pug` (approvals, points, route-list, route-line, assignment, customer-segments, coords-audit…).
- **Mọi** chỗ gọi `common-model-execute` / `common-model-write` / `common-model-delete`: **PHẢI kiểm `res.body.ok`**:
```js
.then(function(res){
    if (!res.body || res.body.ok === false) {
        toastr.error((res.body && res.body.message) || 'Thao tác thất bại');
        return;                                   // ← KHÔNG reload, KHÔNG báo thành công
    }
    toastr.success('Đã duyệt');
    vm.reload(ref);
}, function(res){ toastr.error(...); });
```
- **Viết một helper dùng chung** (vd `callModel(model, method, args)`) trả promise đã chuẩn hoá — **thay tất cả lời gọi rải rác** sang dùng helper. Không để mỗi chỗ tự kiểm một kiểu (sẽ lại sót).

## Việc A-2 · Sau khi A-1 xong → LỖI THẬT của `approve()` sẽ hiện ra
- Bấm Duyệt lại → **đọc thông báo lỗi thật** → **vá tiếp nguyên nhân đó**.
- Bối cảnh: `rt.customer.draft.approve()` (nhánh sửa) gọi `Ext.save_full({customer, ...changes})` với `changes = { contact_name: 'Hehe', segment: 'N3' }`. Draft **status vẫn = 0** sau khi bấm duyệt ⇒ `approve()` **ném lỗi ở đâu đó** trước khi ghi.
- **Nghi phạm hàng đầu: chính là PHẦN B bên dưới** (`rt_customer_ext` thiếu `status` khi INSERT) — KH này **chưa có dòng ext** (panel hiện Chủ cửa hàng/Zalo/FB trống + "Chưa có toạ độ"). **Làm PHẦN B rồi thử lại Duyệt.**
- Nếu vá xong PHẦN B mà `approve()` vẫn lỗi → **báo lại thông báo lỗi cụ thể**, đừng đoán.
- **Bổ sung test `approve()` chạm DB thật hơn** (không chỉ mock): KH **chưa có dòng ext** → duyệt yêu cầu sửa `contact_name` + `segment` → **phải áp được** + draft `status = 1`.

---

# PHẦN B — 🐛 `Trường "Trạng thái" là bắt buộc` khi ghi `rt_customer_ext`

## Nguyên nhân
`rt_customer_ext.status` khai báo **`required`**:
```js
status: { datatype: DATATYPES.SHORT_STRING, required, default: "'active'", label: 'Trạng thái' },
```
ORM **kiểm `required` TRƯỚC khi insert** và **KHÔNG tự áp `default`** → mọi lệnh **INSERT** thiếu `status` đều bị ném lỗi.

⚠️ **Chỉ hỏng với KH CHƯA CÓ dòng ext** (KH import từ DMS / KH cũ): lúc đó là **INSERT**. KH đã có dòng → **UPDATE** → không sao. Đây là lý do lỗi "lúc có lúc không".

`save_full` làm **ĐÚNG** (mẫu để noi theo):
```js
const data = Object.assign({ customer, status: 'active' }, existingExt || {}, ext, { customer });
```

## 3 chỗ QUÊN
| # | Vị trí | Hậu quả |
|---|---|---|
| 1 | `rt.mobile.js` — `update_customer_coords` | ❌ Lỗi đỏ khi sale cập nhật toạ độ |
| 2 | `rt.customer.ext.js` — `set_coords` (admin) | ❌ Admin sửa toạ độ KH chưa có ext → lỗi y hệt |
| 3 | `bt.saleman.js` — `create_customer` ghi ext | 🔴 **NUỐT LỖI → MẤT DỮ LIỆU** |

### 🔴 Chỗ #3 — nghiêm trọng nhất
```js
try {
    await Ext.write(data);          // ← thiếu status → THẤT BẠI
} catch (e) {
    this.log.warn({ err: e.message }, 'create_customer ghi hồ sơ ext soft-fail');   // ← NUỐT LỖI
}
```
Sale tạo KH mới điền đủ **Chủ cửa hàng · Loại KH · Zalo · Facebook** → dòng ext **ghi hỏng** → **toàn bộ trường đó BIẾN MẤT** → KH vẫn tạo "thành công", **không cảnh báo gì**. (Đúng như panel "KH TH True Milk" của user: các ô đó trống trơn.)

## Việc B-1 · Sửa cả 3 chỗ — chỉ set `status` khi TẠO MỚI
```js
if (existed) {
    data.id = existed.id;      // UPDATE → KHÔNG đụng status hiện có
} else {
    data.status = 'active';    // INSERT → phải có status
}
```
⚠️ **TUYỆT ĐỐI KHÔNG** set `status: 'active'` vô điều kiện — sẽ **hồi sinh KH đã Ngừng hoạt động** (`inactive`).

## Việc B-2 · Chỗ #3 — THÔI nuốt lỗi
- Ghi ext hỏng khi tạo KH = **mất dữ liệu người dùng** → **KHÔNG được `catch` rồi bỏ qua**. Ném lỗi ra để App biết.
- Rà các `catch` khác trong luồng **tạo/sửa KH** đang nuốt lỗi **ghi dữ liệu** → **báo lại** trong tóm tắt.

## Việc B-3 · Chống tái diễn
- Viết **helper dùng chung** `upsertExt(db, customer, fields)` — tự lo `status` khi INSERT, giữ nguyên khi UPDATE.
- **Thay TẤT CẢ chỗ ghi `rt_customer_ext`** sang helper (kể cả `save_full`, `create_full`, `import_points`).
- Sau khi sửa: `grep -rn "Ext.write(\|this.write({" modules/` → mọi lệnh ghi ext đều qua helper.

---

# PHẦN C — 🐛 Chi tiết đơn báo `Lỗi: Exception: Thành công!`

## Nguyên nhân
`bt.saleman.read_order(order_id)` lọc:
```js
["created_by", "=", this.user.username]     // ← CHỈ đơn do CHÍNH sale đó tạo
```
Nhưng **lịch sử đơn của KH** (từ `customer_360`) chứa **cả đơn do người khác lên** (admin, back-office, sale khác). Chạm vào đơn đó → không tìm thấy → hàm **rơi ra ngoài, KHÔNG trả gì** → envelope thành `{ok: true, message: "Thành công!", result: undefined}` → App lấy `message` làm thông báo lỗi → hiện **"Exception: Thành công!"**.

## Việc
- **Không tìm thấy đơn → NÉM LỖI RÕ RÀNG**: `throw new Error('Không tìm thấy đơn hàng')`. **KHÔNG được trả về `undefined` lặng lẽ.**
- **Mở rộng phạm vi `read_order`**: sale phải xem được **mọi đơn của KH thuộc tuyến mình**, không chỉ đơn do mình tạo — vì lịch sử đơn KH vốn hiển thị cả đơn của người khác. Thay điều kiện `created_by = username` bằng: **đơn của KH đó** + **KH thuộc tuyến của sale** (tái dùng `isCustomerInSalemanRoute` trong `lib/route_membership.js`).
- ⚠️ Vẫn phải **chặn sale xem đơn của KH KHÔNG thuộc tuyến mình** → giữ kiểm soát dữ liệu.
- Rà các method khác của `bt.saleman`/`rt.mobile` có kiểu **"không tìm thấy → trả undefined"** → đổi thành ném lỗi rõ. Đây là **cùng một lớp bug** với PHẦN A.

---

## Test + DoD
**PHẦN A:**
- 🔺 Giả lập `approve()` ném lỗi → BE trả `{ok:false}` HTTP 200 → giao diện **PHẢI hiện toast ĐỎ kèm message**, **KHÔNG** hiện "Đã duyệt", **KHÔNG** reload.
- Grep xác nhận **mọi** lời gọi model trong `modules/route/views/` đều đi qua helper có kiểm `ok`.

**PHẦN B:**
- 🔺 KH **CHƯA có** dòng `rt_customer_ext` → `update_customer_coords` → **THÀNH CÔNG**, dòng ext tạo mới với `status='active'` + toạ độ đúng.
- `set_coords` (admin): KH chưa có ext → tạo được.
- 🔺 `create_customer` với `contact_name` + `zalo_phone` + `facebook_url` → dòng ext **THỰC SỰ được ghi** đủ các trường (trước đây mất sạch, không báo lỗi).
- 🔺 **KHÔNG hồi sinh KH ngừng hoạt động:** ext `status='inactive'` → cập nhật toạ độ → `status` **VẪN `inactive`**.
- 🔺 **Duyệt yêu cầu sửa cho KH CHƯA có dòng ext** → **áp được**, draft `status = 1`.

**PHẦN C:**
- `read_order` với id đơn **không tồn tại** → **ném lỗi rõ** "Không tìm thấy đơn hàng" (không trả undefined).
- Sale xem được đơn của KH thuộc tuyến mình **dù đơn do người khác tạo**.
- Sale **KHÔNG** xem được đơn của KH ngoài tuyến mình.

**Chung:**
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit tách theo phần. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **nêu rõ nguyên nhân thật của `approve()`** (sau khi PHẦN A phơi lỗi ra) + liệt kê các `catch` nuốt lỗi còn sót.

# Prompt gửi App — Đồng nhất luồng ĐẶT ĐƠN App Đi tuyến = App Saleman

> Repo App: **btnet-saleman** (Flutter). Từ: BE lilog1. Trạng thái BE: **đã đồng nhất catalog + order
> methods sẵn quyền MOBILE** (nhánh DMS_Update).
> Mục tiêu: App Đi tuyến đặt đơn y HỆT App Saleman (cùng sản phẩm, cùng giá, cùng cách tính đơn).

---

## 0. Tóm tắt 1 dòng
BE đã làm xong phần backend (danh sách SP + giá + method đặt đơn dùng CHUNG). App Đi tuyến chỉ cần
**gọi đúng các API `bt.saleman.*`** (đã mở quyền MOBILE) và **không tự tính giá** — là khớp 100%.

## 1. BE đã làm (App KHÔNG cần lo)
- **Catalog (sync_bootstrap)**: `products` nay lấy **danh sách + giá theo BẢNG GIÁ của chủ hàng**
  (giống hệt màn đặt đơn Saleman). Field giữ nguyên: `{ id, code, name, list_price, units }` —
  trong đó **`list_price` = giá theo bảng giá** (không còn giá phẳng).
- **Method đặt đơn**: `bt.saleman/preview`, `bt.saleman/create_order`, `cancel_order`, `orders`,
  `read_order` — tất cả **đã mở quyền MOBILE** → App Đi tuyến gọi được như App Saleman. KHÔNG có
  method đặt đơn riêng cho App Đi tuyến.

## 2. App CẦN làm / kiểm tra (để khớp 100%)

### 2.1. Lấy hồ sơ bán hàng → `owner` + `sale_price` (KHÔNG hardcode)
```jsonc
{ "model": "bt.saleman", "method": "profile", "args": [{}] }
// → { name, mobile, email, warehouses, storers:[{id,...}], sale_price }
```
- **`owner`** = id chủ hàng (lấy `storers[0].id`).
- **`sale_price`** = id bảng giá trả về. **Dùng đúng 2 giá trị này** khi tạo đơn (mục 2.4).

### 2.2. Danh sách SP + giá → lấy từ catalog (sync), KHÔNG hardcode giá
- Dùng `products` từ `sync_bootstrap` (hoặc `sync_delta`). Giá mỗi SP = `list_price` (đã là giá bảng
  giá theo chủ hàng). Đơn vị tính trong `units`.

### 2.3. Tính đơn → GỌI `bt.saleman/preview` (KHÔNG tự tính giá/KM/VAT ở App)
Trước khi hiển thị tổng tiền / cho user xác nhận, gọi preview để BE tính khuyến mãi, chiết khấu, VAT:
```jsonc
{ "model": "bt.saleman", "method": "preview", "args": [{
  "customer": <id KH>,
  "owner": <storer id>,
  "sale_price": <sale_price từ profile>,
  "lines": [
    { "product": <id>, "unit": <id đơn vị>, "quantity": 2, "price": <giá từ catalog> }
  ]
}] }
// → trả về total_cost, các dòng KM, discount, total_receivable, weight...
```
→ **Hiển thị tổng theo kết quả preview** (đừng cộng giá thủ công ở App — sẽ lệch khuyến mãi).

### 2.4. Tạo đơn → `bt.saleman/create_order`
```jsonc
{ "model": "bt.saleman", "method": "create_order", "args": [{
  "customer": <id KH>,         // bắt buộc
  "owner": <storer id>,         // bắt buộc (BE tự ép bảng giá theo chủ hàng)
  "sale_price": <sale_price>,   // bắt buộc
  "lines": [
    { "product": <id>, "unit": <id đơn vị>, "quantity": 2, "price": <giá từ catalog>, "issue_code": 0 }
  ],
  "address": "<tuỳ chọn, mặc định địa chỉ KH>",
  "mobile": "<tuỳ chọn>",
  "notes": "<tuỳ chọn>"
}] }
```
**Lưu ý quan trọng:** `create_order` **tin `line.price` do App gửi** (BE không tự tra lại giá từng dòng).
→ **`line.price` PHẢI lấy từ catalog** (mục 2.2) để khớp bảng giá. Nếu App tự đặt giá khác → đơn sẽ
sai giá. (BE tự đổi `sale_price` theo chủ hàng nếu chủ hàng có bảng giá riêng.)

## 3. Việc App cần CHECK lại trong code hiện tại
- [ ] Có đang **hardcode giá** ở App không? → bỏ, dùng `list_price` từ catalog.
- [ ] Khi tạo đơn có gửi đủ **`owner` + `sale_price`** (từ `profile`) không?
- [ ] `line.price` có lấy từ catalog không (không tự nhập/tự tính)?
- [ ] Có **gọi `preview`** trước khi chốt tổng tiền không (để đúng KM/CK/VAT)?
- [ ] Đơn vị tính (`unit`) gửi lên có nằm trong `units` của SP không?

## 4. Kiểm chứng (so App Đi tuyến vs App Saleman)
Tạo 1 đơn **cùng KH + cùng SP + cùng số lượng** trên cả 2 App → **giá từng dòng, khuyến mãi và tổng
tiền phải KHỚP**. Nếu lệch → kiểm lại: `owner`/`sale_price` gửi đúng chưa, `line.price` có lấy từ
catalog chưa, có gọi `preview` chưa.

## 5. Tóm tắt
| Phần | BE | App |
|---|---|---|
| Danh sách SP + giá | ✅ đồng nhất (theo bảng giá chủ hàng) | dùng catalog, **không hardcode giá** |
| Tính đơn (KM/CK/VAT) | ✅ `bt.saleman/preview` | **gọi preview**, không tự tính |
| Tạo đơn | ✅ `bt.saleman/create_order` (MOBILE) | gửi `customer/owner/sale_price/lines` |
| `line.price` | tin giá App gửi | **lấy từ catalog** |

→ Làm đúng 4 mục trên là **đặt đơn App Đi tuyến = App Saleman**.

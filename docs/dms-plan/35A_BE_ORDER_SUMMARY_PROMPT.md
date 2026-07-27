# Prompt — Agent BACKEND (lilog1-prod): Tổng giá trị đơn + số đơn trong buổi đi tuyến

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **BẮT BUỘC làm TRƯỚC** prompt App `35B`.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Việc: cấp **số liệu tổng hợp đơn hàng** cho App (màn Đơn hàng + card tuyến).

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/order-summary` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Yêu cầu user
> 1. Màn **Đơn hàng** trên App: sale xem được **tổng giá trị đơn hàng** đã lên, **lọc theo trạng thái** và **theo thời gian**.
> 2. Card tuyến ở màn Hôm nay: thêm **số lượng đơn đã lên trong lần đi tuyến đó**.

## Quyết định đã chốt (user)
| # | Điểm | Chốt |
|---|---|---|
| 1 | Tổng giá trị | **Tổng tiền đơn (`total_cost`), LOẠI TRỪ đơn huỷ** (`status <> STATUS.CANCELED`) |
| 2 | Card tuyến | Hiện **SỐ ĐƠN + TỔNG GIÁ TRỊ** |
| 3 | Lọc thời gian | Mốc nhanh (Hôm nay/Tuần này/Tháng này) + tự chọn khoảng ngày → BE chỉ cần nhận `from`/`to` |

---

## ⚠️ VẤN ĐỀ CỐT LÕI — đọc kỹ
`bt.saleman.orders(domains, opts)` hiện chỉ trả **danh sách CÓ PHÂN TRANG** (`Order.search`). **KHÔNG có hàm tính tổng.**

Nếu để App tự cộng các đơn đang hiển thị → **chỉ cộng được trang hiện tại**. Sale lọc ra 200 đơn nhưng màn chỉ nạp 20 đơn đầu → **tổng hiện ra SAI hoàn toàn mà không ai biết**. Vì vậy **BẮT BUỘC BE phải tính tổng**, độc lập với phân trang.

---

## Việc

### BE-1 · `bt.saleman.orders_summary(arg)` (quyền `MOBILE`)
Body: `{ status?, from?, to?, q? }` → trả:
```js
{ count, total_value, currency: 'VND', from, to }
```
- **Phạm vi: đơn của chính sale** — dùng **CÙNG domain gốc** với `orders()`: `['created_by', '=', this.user.username]`. (Nếu `orders()` có gắn thêm điều kiện nào khác, phải khớp y hệt.)
- **LOẠI TRỪ đơn huỷ**: `['status', '<>', Order.STATUS.CANCELED]`.
- `status` (nếu có) → lọc theo trạng thái đơn.
- `from`/`to` → lọc theo **`created_at`** (ngày lên đơn). Chuẩn hoá: `from` = đầu ngày, `to` = **cuối ngày** (đừng cắt mất đơn của chính ngày `to`).
- `q` → giữ đúng logic tìm kiếm của `orders()` (code / shipping_mobile / shipping_name) để **tổng khớp với danh sách**.
- Tính bằng **aggregate SQL** (`COUNT` + `SUM(total_cost)`), **KHÔNG** nạp hết đơn về rồi cộng trong JS.

### BE-2 · `orders()` — bổ sung lọc thời gian
- Cho `orders()` nhận thêm `from`/`to` (qua `domains` hoặc `opts`) với **cùng quy ước** như `orders_summary`.
- ⚠️ **Danh sách và tổng phải dùng CHUNG một bộ lọc** — nếu lệch nhau, sale sẽ thấy tổng không khớp danh sách và mất niềm tin vào số. Tách helper dựng domain dùng chung cho cả 2 method.

### BE-3 · `today_route` — thêm số đơn + giá trị của buổi đi tuyến
Hiện trả: `route_name`, `day_of_week`, `customers[]`, `total` (số điểm bán), `visited`.
Bổ sung 2 field:
```js
orders_today,        // SỐ ĐƠN đã lên trong ngày (KHÔNG phải số KH)
orders_value_today,  // TỔNG GIÁ TRỊ các đơn đó (loại trừ đơn huỷ)
```
- ⚠️ **SỐ ĐƠN ≠ SỐ KH.** Cờ `order_today` hiện có là **theo từng KH** (KH đó đã có đơn hay chưa). Một KH có thể lên **2–3 đơn** → đếm cờ đó sẽ ra **số KH**, không phải số đơn. **Phải đếm ĐƠN.**
- Phạm vi: đơn của sale đó, **trong ngày đang xem** (`arg.date`), loại trừ đơn huỷ.
- Tái dùng truy vấn đơn trong ngày sẵn có (`_orders_today_set`) — nâng nó lên trả cả count + sum thay vì chỉ trả Set, để **không thêm truy vấn thừa**.
- **Chỉ THÊM field, KHÔNG đổi field cũ** → App bản cũ vẫn chạy.

---

## Test + DoD
- Test `orders_summary`: tổng **đúng trên toàn bộ đơn khớp lọc**, KHÔNG phụ thuộc `limit`/`offset` (tạo 30 đơn, `limit=10` → tổng vẫn của cả 30).
- Test **loại trừ đơn huỷ**: có đơn huỷ trong kỳ → không được cộng vào `total_value`, không đếm vào `count`.
- Test lọc: `status` lọc đúng; `from`/`to` lấy trọn **cả ngày `to`** (đơn tạo 23:50 ngày `to` vẫn được tính).
- Test **tổng khớp danh sách**: cùng bộ lọc → `orders_summary.count` == số dòng `orders()` trả về (khi bỏ phân trang).
- Test `today_route`: 1 KH có **2 đơn** → `orders_today = 2` (KHÔNG phải 1); đơn huỷ không được tính; `orders_value_today` cộng đúng.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit tách: `feat(saleman): orders_summary (tổng giá trị + số đơn theo lọc)`, `feat(saleman): orders lọc theo khoảng thời gian`, `feat(saleman): today_route trả số đơn + giá trị buổi đi tuyến`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **liệt kê chính xác tên method + tham số + field trả về** để agent App nối đúng.

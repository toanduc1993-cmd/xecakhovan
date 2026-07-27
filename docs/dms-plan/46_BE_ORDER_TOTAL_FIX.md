# Prompt — Agent BACKEND (lilog1-prod): Sửa "tổng giá trị đơn = 0đ" (giá trị đơn hàng)

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**.
> ⚠️ **BƯỚC 1 LÀ CHẨN ĐOÁN — KHÔNG SỬA MÙ.** Nguyên nhân gốc chưa được xác minh trên DB thật.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Sửa lỗi **tổng giá trị đơn hàng hiển thị 0đ**.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/order-total-fix` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Triệu chứng (user test thật)
App màn **Đơn hàng**: thanh tổng hiện **"129 đơn · 0 đ (không tính đơn huỷ)"** — **số đơn ĐÚNG (129), tổng tiền SAI (0đ)**.
Nhưng **thẻ đơn ngay bên dưới** hiện **"Tổng cộng: 8.748.000 đ"**.

Cùng hiện tượng 0đ còn thấy ở: **"Đơn gần nhất: 0đ"** trên thẻ KH, và card tuyến **"Đã lên X đơn · 0 đ"**.

## Điều ĐÃ XÁC MINH (đọc từ code — chắc chắn)
**Hai chỗ đọc HAI CỘT KHÁC NHAU:**
| Chỗ | Cột |
|---|---|
| **Thẻ đơn** (App `order_list_screen`) hiển thị "Tổng cộng" | **`total_receivable`** (Phải thu) |
| **Thanh tổng** (`bt.saleman.orders_summary`) | **`SUM(total_cost)`** (Giá trị) |

→ Hai cột này **khác nhau đúng bằng chiết khấu + phụ thu** ⇒ **không bao giờ khớp**. Đây là bug chắc chắn, phải sửa.

Cột **`total_cost`** còn được `SUM` ở **4 chỗ** — nếu nó sai thì **cả 4 đều sai**:
1. `bt.saleman.orders_summary` — thanh tổng đơn hàng
2. `bt.saleman.js:~149` — **KPI K1 (doanh số)**
3. `bt.saleman.js:~254` — `_last_order_map` → **"Đơn gần nhất"** trên thẻ KH
4. `bt.saleman.js:~575` — báo cáo

## Điều CHƯA XÁC MINH (agent PHẢI kiểm trước khi sửa)
`bt.saleman.create_order` **CÓ** truyền `lines` vào `Order.write()`, và core `sale.order._do_write()` **CÓ** tính:
```js
data.total_cost = this._calc_cost(lines);
data.total_receivable = total_cost + phụ_thu - chiết_khấu;
```
⇒ Trên lý thuyết `total_cost` **phải được điền**. **Chưa rõ vì sao tổng ra 0.**

---

# BƯỚC 1 — 🔍 CHẨN ĐOÁN (làm TRƯỚC, báo cáo số liệu, ĐỪNG sửa gì)

Chạy trên DB dev (chỉ đọc), báo lại kết quả:

```sql
-- 1) total_cost có thực sự = 0 không? (đơn của App: meta->>'channel' = 'bt.saleman')
SELECT COUNT(*)                                             AS tong_don,
       COUNT(*) FILTER (WHERE total_cost IS NULL)           AS cost_null,
       COUNT(*) FILTER (WHERE total_cost = 0)               AS cost_bang_0,
       COUNT(*) FILTER (WHERE total_receivable > 0)         AS receivable_co_tien,
       SUM(total_cost)                                      AS sum_cost,
       SUM(total_receivable)                                AS sum_receivable
FROM sale_order
WHERE status <> 90;

-- 2) So sánh riêng đơn tạo từ APP vs đơn tạo trên WEB
SELECT COALESCE(meta->>'channel', 'web')                    AS nguon,
       COUNT(*)                                             AS so_don,
       SUM(total_cost)                                      AS sum_cost,
       SUM(total_receivable)                                AS sum_receivable
FROM sale_order WHERE status <> 90 GROUP BY 1;

-- 3) Vài đơn mẫu để đối chiếu với màn hình
SELECT code, total_cost, total_receivable, discount, status, meta->>'channel' AS nguon
FROM sale_order WHERE status <> 90 ORDER BY id DESC LIMIT 10;
```

**Kết luận theo số liệu:**
- **`total_cost` = 0 / NULL trên đơn App** → đúng như nghi ngờ ⇒ làm **BƯỚC 2A** (sửa gốc).
- **`total_cost` CÓ giá trị đúng** → vấn đề nằm ở **truy vấn aggregate** của `orders_summary` ⇒ làm **BƯỚC 2B**, và **BÁO LẠI** (giả thuyết ban đầu sai).

---

# BƯỚC 2A — Sửa gốc: đơn App phải ghi đúng `total_cost`
*(chỉ làm nếu BƯỚC 1 xác nhận `total_cost` = 0/NULL)*

## Quyết định user: **HƯỚNG A — sửa ở gốc**
> `total_cost = 0` là **DỮ LIỆU SAI**, không phải chuyện chọn cột. Sửa nguồn thì cả 4 chỗ tự đúng, KPI doanh số cũng đúng theo.
> **KHÔNG** chuyển các chỗ SUM sang `total_receivable` — đó là **"phải thu"**, khác nghĩa với **"giá trị đơn"**, và sẽ làm lệch số của đơn tạo trên web (vốn đang đúng).

- Tìm **chính xác vì sao** `_do_write()` không tính được `total_cost` cho đơn App. Nghi phạm:
  - `lines` App gửi lên **thiếu field** mà `_calc_cost` cần (`price`, `quantity`, `vat`, `discount`, `discount_rate`) → `_calc_cost` ra 0.
  - `lines` bị **filter loại hết** ở đầu `_do_write` (`quantity > 0 && is_combo_item !== true`).
  - Có nhánh ghi khác (update sau khi tạo) **ghi đè** `total_cost` về 0.
- **Sửa để đơn App đi đúng đường tính của core** — **KHÔNG tự viết công thức tính tiền riêng cho App** (sẽ lệch với web + kế toán).
- Thêm **guard**: đơn có dòng hàng mà `total_cost = 0` → **ném lỗi/cảnh báo**, không lưu lặng lẽ. (Đơn có hàng mà giá trị 0 là **vô lý** — phải chặn ngay từ đầu, đừng để tích thành dữ liệu rác.)

## Script backfill đơn cũ
- Script tính lại `total_cost` cho các đơn đã tạo sai (từ `sale_order_line`), **dùng đúng `_calc_cost` của core** — không viết công thức riêng.
- **Dry-run trước**: in ra số đơn sẽ sửa + tổng tiền trước/sau. **Xác nhận rồi mới ghi.**
- ⚠️ **KHÔNG đụng `total_receivable`** (có thể đã đúng, và liên quan công nợ/kế toán). Chỉ sửa `total_cost`. Nếu thấy `total_receivable` cũng sai → **BÁO LẠI, đừng tự sửa** (chạm vào công nợ là chuyện lớn).

---

# BƯỚC 2B — Sửa `orders_summary` (làm trong MỌI trường hợp)
- **Tổng phải khớp với thứ danh sách hiển thị.** Sau khi thống nhất cột (theo kết luận BƯỚC 1), đảm bảo `orders_summary` **SUM đúng cột mà thẻ đơn đang hiển thị**.
- Nếu chốt "giá trị đơn" = `total_cost` → **App phải sửa thẻ đơn hiển thị `total_cost`** (báo lại cho agent App).
- Nếu số vẫn lệch → kiểm truy vấn aggregate: `COUNT` + `SUM` trong cùng một `search()` có ra đúng không (thử tách 2 truy vấn để loại trừ lỗi ORM).

---

## Test + DoD
- 🔺 **Test giá trị đơn:** tạo đơn qua `bt.saleman.create_order` với 2 dòng hàng có giá → `total_cost` **BẰNG** tổng tiền các dòng (đúng `_calc_cost`), **KHÔNG bằng 0**.
- 🔺 **Guard:** đơn có dòng hàng mà `total_cost` tính ra 0 → **bị chặn**, không lưu lặng lẽ.
- **Tổng khớp danh sách:** `orders_summary.total_value` = tổng cột mà thẻ đơn hiển thị, trên **cùng bộ lọc**.
- **4 chỗ SUM `total_cost`** đều ra số đúng sau khi sửa (thanh tổng · KPI K1 · "Đơn gần nhất" · báo cáo).
- Backfill: dry-run in đúng số đơn + tổng trước/sau; chạy 2 lần → **idempotent**; **`total_receivable` KHÔNG bị đụng**.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit tách: `fix(saleman): đơn App tính đúng total_cost (giá trị đơn)`, `fix(saleman): orders_summary tổng khớp danh sách`, `chore(saleman): script backfill total_cost đơn cũ`. Push nhánh + PR vào `prod`.
- Kết thúc: **BÁO CÁO SỐ LIỆU BƯỚC 1 trước tiên** (đây là phần quan trọng nhất) + tóm tắt sửa gì + test/lint + xác nhận `total_receivable` không bị đụng.

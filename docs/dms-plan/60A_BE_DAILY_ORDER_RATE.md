# Prompt — Agent BACKEND (lilog1-prod): 2 chỉ số hiệu quả viếng thăm cho Daily KPI

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **Làm TRƯỚC** prompt App `60B`.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Thêm **2 chỉ số** vào `rt.mobile.daily_kpi` (màn Daily KPI của App).

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/daily-order-rate` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Yêu cầu (user đã chốt)
Thêm **2 chỉ số**, **chung một mẫu số** = số KH đã viếng thăm trong ngày:

| Chỉ số | Công thức | Ý nghĩa | Giá trị |
|---|---|---|---|
| **Tỷ lệ đậu đơn** | `KH_vừa_thăm_vừa_có_đơn / KH_đã_thăm` | Thăm có chốt được đơn không | 0–100% |
| **Số đơn TB / KH thăm** | `tổng_đơn_của_KH_đã_thăm / KH_đã_thăm` | Chốt được bao nhiêu đơn/KH | ≥ 0, có thể > 1 |

## Định nghĩa CHÍNH XÁC (đã chốt 3 điểm)
- **Mẫu số** `KH_đã_thăm` = **số KHÁCH HÀNG DISTINCT** đã **CHECK-OUT** hôm nay (`rt.visit`, `status = 2`, `checkin_at` trong ngày). ⚠️ **`COUNT(DISTINCT customer)`**, KHÔNG phải đếm số phiên viếng thăm (1 KH thăm 2 lần vẫn là 1).
- **Chỉ tính đơn của KH ĐÃ VIẾNG THĂM** (điểm 1 user chốt "đồng ý"): đơn của KH **không nằm trong tập đã check-out** thì **KHÔNG tính** vào cả 2 chỉ số. ⇒ tỷ lệ đậu đơn **luôn ≤ 100%**.
- **Đơn "phát sinh"** = đơn **đã xác nhận, chưa huỷ**: `status >= CONFIRMED (20)` AND `status <> CANCELED (90)` — **giống hệt** điều kiện `orders`/`revenue` hiện có trong `daily_kpi` (để nhất quán).
- **Viếng thăm** = **CHECK-OUT** (`status = 2`) — nhất quán với `visits`/`coverage_pct` hiện tại. ⚠️ Hệ quả: 2 chỉ số này **chỉ ổn định vào cuối ngày** (giữa buổi sale chưa check-out hết → mẫu số còn nhỏ).

---

## Việc — sửa `rt.mobile.daily_kpi` (`modules/route/models/rt.mobile.js:~242`)

### BE-1 · Lấy TẬP KH đã check-out hôm nay (distinct)
- Từ `doneVisits` đã có sẵn (đang query `rt.visit status=2`), lấy **`Set` các `customer` distinct** → gọi là `visitedCustomerIds`.
- `visited_customers = visitedCustomerIds.size` ← **mẫu số chung**.
- ⚠️ Hiện code có `visits = doneVisits.length` (số PHIÊN). **Giữ nguyên `visits`** (đừng đổi — màn khác dùng), chỉ **thêm** `visited_customers` mới.

### BE-2 · Đếm đơn theo TẬP KH đã thăm
Một truy vấn `sale.order` trong ngày, của sale này (`created_by = username`), `status >= CONFIRMED AND <> CANCELED`, **và `customer IN visitedCustomerIds`**:
```js
fields: [
  { col: 'customer', func: 'COUNT_DISTINCT', as: 'customers_ordered' },   // KH vừa thăm vừa có đơn
  { col: 'id',       func: 'COUNT',          as: 'orders_from_visited' }, // tổng đơn của các KH đó
]
```
- Nếu ORM **không hỗ trợ `COUNT(DISTINCT)`** → lấy danh sách `customer` của các đơn rồi lọc giao với `visitedCustomerIds` + đếm distinct trong JS. (Kiểm ORM trước; ưu tiên SQL.)
- `visitedCustomerIds` **rỗng** (chưa thăm KH nào) → **bỏ qua truy vấn**, trả 0 cho cả hai tử số.

### BE-3 · Tính 2 chỉ số + trả về (CHỈ THÊM field, không đổi field cũ)
```js
const order_hit_rate_pct  = visited_customers > 0
    ? Math.round(customers_ordered / visited_customers * 100) : 0;   // ≤ 100
const orders_per_visit    = visited_customers > 0
    ? Math.round(orders_from_visited / visited_customers * 100) / 100 : 0;  // 2 chữ số thập phân

return {
  ...(field cũ giữ NGUYÊN: revenue, visits, orders, coverage_pct, target, track_distance_m),
  visited_customers,          // mẫu số (để App hiển thị "x/y" nếu muốn)
  customers_ordered,          // tử số chỉ số 1
  orders_from_visited,        // tử số chỉ số 2
  order_hit_rate_pct,         // CHỈ SỐ 1: tỷ lệ đậu đơn (%)
  orders_per_visit,           // CHỈ SỐ 2: số đơn TB / KH thăm
};
```
- **Chỉ THÊM** — App bản cũ không đọc field mới, vẫn chạy bình thường.
- Mẫu số = 0 → cả 2 chỉ số = 0 (tránh chia cho 0).

---

## ⚠️ Cạm bẫy phải tránh
- **KHÔNG tái dùng `orders` (COUNT id) làm tử số** — đó là số ĐƠN không lọc theo KH đã thăm. Sai định nghĩa.
- **KHÔNG dùng `visits` (số phiên) làm mẫu số** — phải là **DISTINCT customer**.
- **KHÔNG đếm đơn của KH chưa thăm** — nếu không, tỷ lệ đậu đơn có thể > 100% (vô lý).

## Test + DoD
- 🔺 KH A thăm+2 đơn, KH B thăm+0 đơn, KH C **không thăm** nhưng có 1 đơn → `visited_customers=2`, `customers_ordered=1` (chỉ A), `orders_from_visited=2` → **hit_rate=50%**, **orders_per_visit=1.0**. (KH C **không** được tính.)
- 🔺 1 KH thăm **2 lần** + 1 đơn → `visited_customers=1` (không phải 2), `hit_rate=100%`.
- Chưa thăm KH nào → cả 2 chỉ số = 0, không lỗi.
- `hit_rate_pct` **luôn ≤ 100**.
- Field cũ (`visits`, `orders`, `coverage_pct`, `revenue`) **không đổi giá trị** so với trước.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit: `feat(route): daily_kpi thêm tỷ lệ đậu đơn + số đơn/KH thăm (distinct, chỉ KH đã thăm)`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **nêu rõ tên 5 field mới** để agent App hiển thị đúng.

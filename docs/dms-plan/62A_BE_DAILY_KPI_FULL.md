# Prompt — Agent BACKEND (lilog1-prod): Daily KPI — 2 chỉ số mới + xem LŨY KẾ theo kỳ

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **Làm TRƯỚC** prompt App `62B`.
> ⚠️ File này **HỢP NHẤT + THAY THẾ** `60A` và `61A` — chỉ cần làm file này. Sửa **cùng một hàm** `rt.mobile.daily_kpi` cho cả hai việc.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Nâng cấp `rt.mobile.daily_kpi` (màn Daily KPI của App): **(A) thêm 2 chỉ số hiệu quả viếng thăm** và **(B) cho xem lũy kế theo kỳ** (khoảng ngày từ–đến, hoặc theo tháng).

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/daily-kpi-full` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

## Hiện trạng (đã xác minh)
`rt.mobile.daily_kpi({date})` — `modules/route/models/rt.mobile.js:~242`. Đang tính cho **1 ngày**, trả: `revenue`, `visits` (số phiên check-out), `orders` (số đơn), `coverage_pct`, `target`, `track_distance_m`. Field `customer` có ở cả `rt.visit` và `sale.order`. STATUS: `CONFIRMED=20`, `CANCELED=90`; visit check-out = `status=2`.

---

# PHẦN A — 2 chỉ số hiệu quả viếng thăm

## Định nghĩa (user đã chốt)
| Chỉ số | Công thức | Giá trị |
|---|---|---|
| **Tỷ lệ đậu đơn** (`order_hit_rate_pct`) | `KH_vừa_thăm_vừa_có_đơn / KH_đã_thăm` | 0–100% |
| **Số đơn TB / KH thăm** (`orders_per_visit`) | `tổng_đơn_của_KH_đã_thăm / KH_đã_thăm` | ≥ 0, có thể > 1 |

**Quy tắc chốt:**
- **Mẫu số** `visited_customers` = **`COUNT(DISTINCT customer)`** đã **CHECK-OUT** (`rt.visit status=2`) trong kỳ. ⚠️ KHÔNG đếm số phiên (1 KH thăm 2 lần = 1 KH).
- **Chỉ tính đơn của KH ĐÃ THĂM**: đơn của KH **không thuộc tập đã check-out** → **KHÔNG tính** (⇒ tỷ lệ đậu đơn luôn ≤ 100%).
- **Đơn "phát sinh"** = `created_by=user`, `status>=CONFIRMED(20)`, `<>CANCELED(90)` — giống điều kiện `orders`/`revenue` hiện có.
- **Viếng thăm = CHECK-OUT** (`status=2`) — nhất quán với `coverage`. Hệ quả: 2 chỉ số này **chỉ ổn định cuối ngày/cuối kỳ**.

## Việc A
- Lấy **tập KH distinct đã check-out** trong kỳ → `visitedCustomerIds` (Set), `visited_customers = size`.
- ⚠️ **Giữ nguyên `visits`** (số phiên, màn khác dùng) — chỉ **thêm** `visited_customers`.
- Đếm đơn của KH trong `visitedCustomerIds`: `customers_ordered` = COUNT(DISTINCT customer), `orders_from_visited` = COUNT(id). ORM không hỗ trợ `COUNT(DISTINCT)` → lấy list rồi lọc giao + đếm distinct trong JS.
- `order_hit_rate_pct = visited>0 ? round(customers_ordered/visited*100) : 0` (≤100).
- `orders_per_visit = visited>0 ? round(orders_from_visited/visited*100)/100 : 0`.

---

# PHẦN B — Xem LŨY KẾ theo kỳ

## 🔑 Nguyên tắc CỐT LÕI
> ⚠️ **TUYỆT ĐỐI KHÔNG** tính KPI từng ngày rồi cộng/trung bình lại. Chỉ số **distinct** cộng kiểu đó **phồng lên SAI**. Tính **một lần trên toàn kỳ**.

| Chỉ số | Cách gộp |
|---|---|
| Doanh số · số đơn · quãng đường | **CỘNG thẳng** cả kỳ |
| `visited_customers`, `customers_ordered`, `orders_from_visited` | **DISTINCT / đếm trên TOÀN kỳ** (1 query, không lặp ngày) |
| Tỷ lệ đậu đơn · số đơn/KH thăm | tính từ các số distinct trên |
| **Độ phủ lũy kế** | `KH distinct đã ghé / UNION KH lịch tuyến cả kỳ` — xem B-3 |
| Target | **chia theo tỷ lệ ngày** — xem B-4 |

## B-1 · Tham số kỳ
- Body mới: `{ date?, from?, to?, mode? }`.
  - `mode='day'` (mặc định / chỉ có `date`) → **giữ NGUYÊN hành vi cũ 100%**.
  - `mode='range'` → dùng `from`/`to`. `mode='month'` → App gửi from=đầu tháng, to=cuối tháng.
- `start=startOf(from)`, `end=endOf(to)` — **giờ VN** (TZ hệ thống = Asia/Ho_Chi_Minh).
- `from>to` → lỗi rõ; kỳ tương lai / quá dài (>366 ngày) → chặn.
- **Trả kèm `from`, `to`, `mode`**.

## B-2 · Các chỉ số PHẦN A + doanh số/đơn/quãng đường → nới khung ngày thành khung kỳ
- Đổi filter thời gian sang `start`/`end` của **cả kỳ**. Tất cả query distinct/aggregate chạy **1 lần cho cả kỳ**.

## B-3 · 🔴 Độ phủ lũy kế — mẫu số = UNION KH lịch tuyến (khó nhất)
User chốt phương án **(b)**: `KH distinct đã ghé ít nhất 1 lần / TỔNG KH cần phủ trong kỳ`.
- **Tử số** = `visited_customers` (đã có ở B-2).
- **Mẫu số** = **UNION các KH có trong lịch tuyến của MỌI ngày trong kỳ** (distinct):
  - Tuyến theo tần suất (F1/F2/F4) → mỗi ngày tập KH khác → phải **gộp KH mọi ngày** trong kỳ.
  - ⚠️ **KHÔNG gọi `today_route()` từng ngày** (31 ngày = 31 query nặng + enrich thừa). **Tái dùng `_rt_route_context` / `lib/route_bridge`** (`selectLinesForDay`/`daysOf`): lấy `rt_route_line` của tuyến sale phụ trách (assignment hiệu lực trong kỳ), chiếu ngày, **union customer id distinct**. Không cần enrich tên/địa chỉ.
  - Tuyến `unlimited` → KH vào mọi ngày → vào union.
- `coverage_pct = round(visited_distinct / union_scheduled * 100)`; union rỗng → 0.

## B-4 · Target theo kỳ — CHIA THEO TỶ LỆ NGÀY
User chốt: **target kỳ × (số ngày xem / số ngày kỳ target)**.
- `bt.target`: kỳ có sẵn (`from_date`→`to_date`, `amount`).
- Với mỗi target **giao** với [from,to]: `phần = amount × overlap_days / target_days`. **Cộng** phần của mọi target giao kỳ.
- Ví dụ: target tháng 7 = 100tr (31 ngày), xem 1–15/7 (15 ngày) → `100tr×15/31 ≈ 48.4tr`.
- Áp cho cả target doanh số lẫn target điểm thăm (nếu có). Không target giao kỳ → 0.

---

## Response (CHỈ THÊM, giữ tương thích)
Giữ **nguyên tên field cũ**, chỉ đổi ý nghĩa khung thời gian theo kỳ. Field mới:
```
visited_customers, customers_ordered, orders_from_visited,   // PHẦN A
order_hit_rate_pct, orders_per_visit,                        // PHẦN A
from, to, mode                                               // PHẦN B
```
App bản cũ gọi `{date}` → `mode='day'` → **kết quả y hệt trước**.

## Cạm bẫy phải tránh
- KHÔNG tái dùng `orders` (số đơn) làm tử số đậu đơn; KHÔNG dùng `visits` (số phiên) làm mẫu số.
- KHÔNG đếm đơn của KH chưa thăm (tỷ lệ > 100% là sai).
- KHÔNG cộng kết quả distinct từng ngày (phồng sai).
- KHÔNG gọi `today_route` N lần cho độ phủ kỳ.

## Test + DoD
- 🔺 **Regression:** gọi `{date}` (không from/to) → kết quả **BẰNG HỆT** `daily_kpi` cũ + đúng 2 chỉ số mới của ngày đó.
- 🔺 **Đậu đơn (ngày):** A thăm+2 đơn, B thăm+0 đơn, C **không thăm**+1 đơn → `visited=2`, `customers_ordered=1`, `orders_from_visited=2` → hit=50%, per_visit=1.0. C **không** tính.
- 🔺 **Distinct (kỳ):** A thăm **3 ngày** + có đơn → `visited_customers=1` (không phải 3), hit không phồng.
- 🔺 **Độ phủ (b):** union lịch kỳ = {A,B,C,D}, ghé {A,B} → 50%; KH E ghé nhưng ngoài lịch kỳ → không tăng mẫu số.
- 🔺 **Target chia tỷ lệ:** target tháng 100tr, xem 15/31 ngày → ≈48.4tr; xem cả tháng → 100tr; kỳ vắt 2 tháng → cộng 2 target giao.
- `hit_rate_pct` luôn ≤ 100; mẫu số 0 → chỉ số 0, không chia-cho-0.
- Field cũ (`visits`, `orders`, `revenue`) không đổi giá trị ở chế độ ngày.
- **Hiệu năng:** kỳ 31 ngày không tạo 31 lần query today_route.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit tách: `feat(route): daily_kpi thêm tỷ lệ đậu đơn + số đơn/KH thăm`, `feat(route): daily_kpi xem lũy kế theo kỳ (union độ phủ + target chia tỷ lệ)`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **contract đầy đủ** (tham số + mọi field + ý nghĩa từng chỉ số ở chế độ ngày vs kỳ) cho agent App.

## Ghi chú tiện tay
- `coverage_pct: 80` **hard-code** trong `_kpi_target` là **code chết** (không màn nào dùng — đã xác minh). Nếu đụng `_kpi_target` → **xoá luôn** dòng đó.

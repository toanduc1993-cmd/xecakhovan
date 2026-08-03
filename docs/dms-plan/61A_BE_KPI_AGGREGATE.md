# Prompt — Agent BACKEND (lilog1-prod): KPI xem theo KỲ (lũy kế: range / tháng)

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **Làm TRƯỚC** prompt App `61B`.
> 🔗 Nối tiếp `60A` (đã thêm tỷ lệ đậu đơn + số đơn/KH thăm vào `daily_kpi`).

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Cho màn KPI xem **lũy kế theo kỳ** (khoảng ngày từ–đến, hoặc theo tháng), bên cạnh xem theo ngày như hiện tại.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/kpi-aggregate` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Yêu cầu
Màn Daily hiện tính cho **1 ngày** (`daily_kpi({date})`). Thêm khả năng xem **lũy kế**: khoảng ngày `from–to` hoặc theo tháng.

## 🔑 Nguyên tắc CỐT LÕI — mỗi chỉ số cộng dồn KHÁC NHAU
> ⚠️ **TUYỆT ĐỐI KHÔNG** tính KPI từng ngày rồi cộng/trung bình lại. Chỉ số **distinct** cộng kiểu đó sẽ **phồng lên sai**. Phải tính **một lần trên toàn kỳ**.

| Chỉ số | Cách gộp | Ghi chú |
|---|---|---|
| Doanh số, số đơn, quãng đường | **CỘNG thẳng** cả kỳ | Query 1 lần với `created_at`/`at` ∈ [from,to] |
| KH đã thăm (`visited_customers`) | **DISTINCT customer** đã check-out trong cả kỳ | 1 query, KHÔNG cộng theo ngày |
| KH có đơn (`customers_ordered`) | DISTINCT KH **vừa check-out trong kỳ vừa có đơn trong kỳ** | giao 2 tập của cả kỳ |
| Tỷ lệ đậu đơn, số đơn/KH thăm | tính từ 2 số distinct trên | ≤ 100% / trung bình |
| **Độ phủ lũy kế** | `KH distinct đã ghé / UNION KH theo lịch tuyến cả kỳ` | xem BE-3 — đây là phần khó nhất |
| Target | **chia theo tỷ lệ ngày** | xem BE-4 |

---

## Việc

### BE-1 · Tham số kỳ — `daily_kpi` nhận thêm `from`/`to`
- Body mới: `{ date?, from?, to?, mode? }`.
  - `mode = 'day'` (mặc định, hoặc khi chỉ có `date`) → **giữ NGUYÊN hành vi cũ 100%**.
  - `mode = 'range'` → dùng `from`/`to`.
  - `mode = 'month'` → App gửi `from` = đầu tháng, `to` = cuối tháng (BE không cần biết "tháng", chỉ cần from/to).
- `start = startOf(from)`, `end = endOf(to)` — **giờ VN** (TZ hệ thống = Asia/Ho_Chi_Minh).
- Chặn: `from > to` → lỗi rõ; kỳ tương lai/quá dài (vd > 366 ngày) → chặn, báo rõ.
- **Trả kèm `from`, `to`, `mode`** trong response để App hiển thị "đang xem kỳ nào".

### BE-2 · Doanh số / đơn / quãng đường / KH thăm / đậu đơn — nới khung ngày thành khung kỳ
- Đổi mọi filter `>= start AND <= end` sang dùng `start`/`end` của **cả kỳ** (đã là vậy về mặt code — chỉ cần start/end rộng ra).
- `visited_customers` = **DISTINCT `customer`** từ `rt.visit` (`status=2`, `checkin_at ∈ kỳ`). ⚠️ **1 query cho cả kỳ**, không lặp ngày.
- `customers_ordered` / `orders_from_visited`: đơn (`created_by=user`, `status>=CONFIRMED`, `<>CANCELED`, `created_at ∈ kỳ`, `customer IN visited_set`) — như `60A` nhưng khung **cả kỳ**.

### BE-3 · 🔴 Độ phủ lũy kế (phần khó nhất) — mẫu số = UNION KH theo lịch tuyến
Bạn đã chốt phương án **(b)**: `KH distinct đã ghé ít nhất 1 lần / TỔNG KH cần phủ trong kỳ`.

**Tử số** = `visited_customers` (KH distinct đã check-out trong kỳ) — dùng lại ở BE-2.

**Mẫu số** = **UNION các KH có trong lịch tuyến của TẤT CẢ các ngày trong kỳ** (distinct).
- Tuyến theo tần suất (F1/F2/F4…) → mỗi ngày lịch có tập KH khác nhau → phải **gộp KH của mọi ngày** trong kỳ.
- ⚠️ **KHÔNG gọi `today_route()` cho từng ngày** (kỳ 31 ngày = 31 lần query nặng + enrichment thừa). **Tái dùng logic chiếu ngày** trong `_rt_route_context` / `lib/route_bridge` (`selectLinesForDay`/`daysOf`): lấy `rt_route_line` của các tuyến sale phụ trách (assignment hiệu lực trong kỳ), rồi với mỗi ngày trong kỳ chiếu ra KH, **union lại**. Chỉ cần **danh sách customer id distinct**, không cần enrich tên/địa chỉ.
- Tuyến `unlimited` → KH áp dụng mọi ngày → vào union.
- `coverage_pct = round(visited_distinct / union_scheduled * 100)`; union rỗng → 0.

### BE-4 · Target theo kỳ — CHIA THEO TỶ LỆ NGÀY
Bạn đã chốt: **target kỳ × (số ngày xem / số ngày của kỳ target)**.

- `bt.target` lưu theo kỳ có sẵn (`from_date`→`to_date`, `amount`), thường theo tháng.
- **Thuật toán:** với mỗi bản ghi target **giao** với [from,to]:
  - `overlap_days` = số ngày giao giữa [target.from_date, target.to_date] và [from, to].
  - `target_days` = tổng số ngày của bản ghi target đó.
  - phần đóng góp = `target.amount × overlap_days / target_days`.
  - **Cộng** phần đóng góp của mọi target giao với kỳ → ra target của kỳ đang xem.
- Ví dụ: target tháng 7 = 100tr (31 ngày); xem 1/7–15/7 (15 ngày) → `100tr × 15/31 ≈ 48.4tr`.
- Áp cho cả **target doanh số** lẫn **target số điểm thăm** (nếu có).
- Không có target giao kỳ → target = 0.

### BE-5 · Response — CHỈ THÊM, giữ tương thích
- Giữ **nguyên tên field cũ** (`revenue`, `visits`, `orders`, `coverage_pct`, `order_hit_rate_pct`, `orders_per_visit`, `target`, `track_distance_m`…) — chỉ đổi **ý nghĩa khung thời gian** theo kỳ.
- Thêm `from`, `to`, `mode`.
- App bản cũ gọi `{date}` → `mode='day'` → **kết quả y hệt trước**.

---

## Test + DoD
- 🔺 **Regression:** gọi `{date}` (không from/to) → **kết quả BẰNG HỆT** `daily_kpi` cũ. Không được đổi hành vi ngày.
- 🔺 **Distinct đúng:** KH A thăm **3 ngày** trong kỳ + có đơn → `visited_customers` đếm **1**, không phải 3. Tỷ lệ đậu đơn không phồng.
- 🔺 **Độ phủ (b):** kỳ có lịch tuyến gồm {A,B,C,D} (union các ngày), sale ghé {A,B} → coverage = **50%**. KH E được ghé nhưng **không thuộc lịch kỳ** → không làm mẫu số tăng.
- 🔺 **Target chia tỷ lệ:** target tháng 100tr, xem nửa tháng (15/31 ngày) → target kỳ ≈ 48.4tr. Xem đúng cả tháng → 100tr.
- Kỳ vắt 2 tháng có 2 target → cộng phần giao của cả hai.
- `from > to` → lỗi; kỳ quá dài → chặn.
- **Hiệu năng:** kỳ 31 ngày → **KHÔNG** gọi `today_route` 31 lần (kiểm số truy vấn hợp lý).
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit tách: `feat(route): daily_kpi nhận kỳ from/to (range/month)`, `feat(route): độ phủ lũy kế theo union KH lịch tuyến`, `feat(route): target chia tỷ lệ theo ngày trong kỳ`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **nêu rõ contract**: tham số (`from`/`to`/`mode`) + toàn bộ field trả về + ý nghĩa từng chỉ số khi ở chế độ kỳ, để agent App hiển thị đúng.

## Ghi chú (tiện tay, nếu đụng `_kpi_target`)
- Dòng `coverage_pct: 80` **hard-code** trong `_kpi_target` là **code chết** (không màn nào dùng — đã xác minh). Nếu có sửa `_kpi_target` → **xoá luôn** dòng đó cho sạch.

# Prompt — Agent BACKEND (lilog1-prod): Phơi KPI thật (module KPI) cho App Sale

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **BẮT BUỘC làm TRƯỚC** prompt App `44B`.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Việc: **nối App Sale vào module KPI thật** — App lấy **chỉ tiêu** và **thực đạt realtime** của chính sale đó.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/app-kpi` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Bối cảnh — HAI hệ KPI đang chạy song song (đã xác minh)
| Hệ | Nguồn | Ai dùng |
|---|---|---|
| **KPI cứng của App** | `bt.saleman/kpi_report` (K1–K5 tính thẳng trong code) + `rt.mobile/daily_kpi`; chỉ tiêu từ `bt.target` | App Sale |
| **Module KPI thật** | `modules/kpi`: `kpi.definition` · `kpi.assignment` (gán KPI + chỉ tiêu cho NVKD) · `kpi.actual` · `lib/auto_metrics.js` | Web admin |

→ **KHÔNG có một dòng code nào** ở `modules/btnet`/`modules/route` đọc `kpi.assignment`/`kpi.actual`. Admin gán KPI cho NVKD → **sale KHÔNG thấy trên App**.

## Yêu cầu user
> App **chỉ lấy CHỈ TIÊU và KẾT QUẢ THỰC ĐẠT realtime** từ module KPI. (Chỉ ĐỌC — App **không nhập, không sửa** KPI.)

---

## ✅ Tin tốt: hàm cần dùng ĐÃ CÓ SẴN — chỉ cần phơi ra
`modules/kpi/lib/results.js` → **`saleman_scorecard(db, { period, saleman })`** trả đúng thứ App cần:
```js
{
  period, saleman, saleman_name, role,
  items: [{
    code,            // mã KPI (REVENUE_COLLECTED, CUST_REPEAT, COMBO_KEY…)
    kpi,             // tên hiển thị
    unit,            // đơn vị (VNĐ, khách hàng, combo…)
    target,          // CHỈ TIÊU (từ kpi.assignment)
    actual,          // THỰC ĐẠT (tính realtime qua auto_metrics)
    revenue,         // doanh số sau chiết khấu (null nếu KPI không phải doanh số)
    pct,             // % hoàn thành
    missing,         // KPI chưa có số (chưa nhập / chưa có công thức)
    source,          // 'auto' | 'manual'
    lines,           // breakdown (combo / loại hàng) — có thể null
  }]
}
```
**TÁI DÙNG NGUYÊN HÀM NÀY. KHÔNG viết lại logic tính KPI.**

---

## Việc

### BE-1 · Endpoint `bt.saleman.my_kpi(arg)` — quyền `MOBILE`
Body: `{ period?: 'YYYY-MM' }` (không truyền → **tháng hiện tại**, theo giờ VN).

```js
const results = require('../../kpi/lib/results');
const data = await results.saleman_scorecard(this.db, { period, saleman: this.user.id });
```
- `saleman` = **`this.user.id`** — sale **chỉ xem được KPI của CHÍNH MÌNH** (không truyền được id người khác). **Guard bắt buộc.**
- Trả thêm `computed_at` (thời điểm tính) để App hiển thị "cập nhật lúc …".
- **Sale chưa được gán KPI nào** → trả `{ items: [] }` + `message` thân thiện (vd *"Bạn chưa được gán KPI cho kỳ này"*), **KHÔNG ném lỗi**.
- **Lỗi tính 1 KPI** → **KHÔNG được làm sập cả bảng**: KPI đó trả `missing: true`, các KPI khác vẫn hiện.

### BE-2 · Cho phép chọn kỳ
- `period` hợp lệ dạng `YYYY-MM`. Cho xem **kỳ hiện tại + các kỳ trước**. **Chặn kỳ tương lai** (vô nghĩa).

### BE-3 · Hiệu năng — KPI tính realtime khá nặng
- `auto_metrics` chạy SQL tổng hợp cho **từng KPI** → gọi liên tục sẽ nặng.
- Thêm **cache ngắn** (vd 60–120 giây) theo khoá `(saleman, period)`; có tham số `refresh: true` để bỏ cache khi sale bấm "Làm mới".
- Truy vấn tham số hoá, KHÔNG nối chuỗi.

### BE-4 · KHÔNG đụng phần cũ
- **GIỮ NGUYÊN** `bt.saleman/kpi_report` (K1–K5) và `rt.mobile/daily_kpi` — đó là **chỉ số vận hành hằng ngày** (viếng thăm, độ phủ, check-in), **khác bản chất** với KPI đánh giá (doanh số, KH mua lại, combo). App sẽ hiển thị **cả hai, tách riêng**.
- **KHÔNG** cho App ghi/sửa KPI — chỉ đọc.

---

## ⚠️ Điểm nghiệp vụ PHẢI ghi rõ trong response (để App hiển thị đúng)
KPI **Doanh số** (`REVENUE_COLLECTED`) tính theo **TIỀN THỰC THU** (`vw_bt_collection_detail`, theo **ngày thu tiền**), **KHÔNG phải giá trị đơn đã chốt**.

→ Sale vừa chốt đơn 10 triệu sẽ **KHÔNG thấy doanh số tăng ngay** (phải tới khi khách trả tiền). Nếu không nói rõ, sale sẽ tưởng hệ thống sai.

- Trả kèm mỗi item một **nhãn giải thích cách tính** (vd `basis: 'collected'` + `basis_label: 'Tính theo tiền đã thu'`), để App hiển thị chú thích cho sale.

---

## Test + DoD
- Test `my_kpi`: trả đúng `items` (code/kpi/unit/target/actual/pct) từ `saleman_scorecard`.
- 🔺 **Guard bảo mật:** sale **KHÔNG** xem được KPI của người khác (dù truyền `saleman` trong body → bị bỏ qua, luôn dùng `this.user.id`).
- Sale **chưa được gán KPI** → `items: []` + message thân thiện, **không ném lỗi**.
- 1 KPI lỗi khi tính → KPI đó `missing: true`, **các KPI khác vẫn trả bình thường** (không sập cả bảng).
- `period` không truyền → **tháng hiện tại (giờ VN)**; kỳ tương lai → chặn.
- Cache: gọi 2 lần liên tiếp → chỉ tính 1 lần; `refresh: true` → tính lại.
- `node --test modules/route/test/*.js modules/btnet/test/*.js modules/kpi/test/*.js` xanh + `npm run lint` sạch.
- Commit: `feat(saleman): endpoint my_kpi — chỉ tiêu + thực đạt realtime từ module KPI`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **liệt kê chính xác tên endpoint, tham số, và toàn bộ field trả về** để agent App nối đúng.

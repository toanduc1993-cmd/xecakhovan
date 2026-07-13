# Prompt thực thi — KPI "Doanh số kênh" gán cho giám đốc (tham chiếu chỉ tiêu kênh)

> Dán vào Claude Code (VSCode), repo `lilog1-prod`, nhánh **`KPI_Update`**.
> ĐÃ CÓ SẴN: module `kpi` (KPI NVKD rút gọn), `lib/auto_metrics.js` (registry `METRICS`, `compute`, `REFERENCES`),
> `lib/results.js` (`collect`, `grid`, `compute_period`), màn `assign.pug` / `actual.pug` / `results.pug` (đã hỗ trợ
> hiển thị breakdown `actual.meta.lines` từ KPI #3 REVENUE_COLLECTED), và module `kpi.channel.target` (Chỉ tiêu theo kênh,
> khóa theo `owner` = chủ hàng, có `amount` = tổng + breakdown nhóm thành viên).

## 0. Mục tiêu (đã chốt với user)
Chỉ tiêu doanh số của CẢ KÊNH được cài ở menu "Chỉ tiêu theo kênh" (giữ nguyên), rồi GÁN cho 1 sale (giám đốc kênh)
ở phần KPI NVKD. Cơ chế:
- Lấy **tổng** của chỉ tiêu kênh → suy ra chỉ tiêu loại hàng theo tỉ lệ: **G20 = 20% × tổng**, **Phân phối = 80% × tổng**
  (tỉ lệ MẶC ĐỊNH 20/80, CHO CHỈNH khi gán, tổng 2 tỉ lệ = 100%).
- **Thực đạt = doanh số TOÀN KÊNH theo số kế toán thực thu**: G20 = `SUM(thu_oem)`, Phân phối = `SUM(thu_khac)`
  từ `vw_bt_collection_detail` lọc theo `owner` của chỉ tiêu kênh (KHÔNG lọc theo support/created_by — đây là cả kênh).
- % G20 = thực đạt_G20 / chỉ tiêu_G20; % Phân phối tương tự; % tổng = (G20+Phân phối thực đạt) / tổng.

KHÔNG đụng cấu trúc chỉ tiêu kênh (breakdown nhóm thành viên giữ nguyên, phục vụ theo dõi riêng). KHÔNG làm ma trận chéo.

## 1. Seed loại KPI mới — `modules/kpi/index.js`
Thêm vào `SEED_DEFINITIONS` (idempotent theo code):
```js
{ code: 'CHANNEL_REVENUE', name: 'Doanh số kênh (giám đốc)', kind: 'SALESMAN', kpi_group: 'Doanh thu', object: 'channel_revenue', agg: 'sum', unit: 'VNĐ', source: 'auto' },
```
`catalog.pug`: `labels.object` thêm `channel_revenue: 'Doanh số kênh (tham chiếu chỉ tiêu kênh)'`.

## 2. Cấu hình ở Gán KPI (`assign.pug`) — khi `objectOf(b) === 'channel_revenue'`
- **Chọn chỉ tiêu kênh:** `model-select(model="kpi.channel.target", label="name")` → lưu `meta.channel.target_id`.
  Khi chọn xong, fetch `amount` của chỉ tiêu kênh (qua `common-model-read`) và đặt ô **"Chỉ tiêu"** (read-only) = amount đó.
- **2 ô tỉ lệ:** "G20 (%)" mặc định 20, "Phân phối (%)" mặc định 80; validate tổng = 100. Lưu `meta.channel.ratio = { oem, khac }`.
- `save()` gửi: `target = <amount của chỉ tiêu kênh>` (snapshot) + `meta = { channel: { target_id, ratio: { oem, khac } } }`.
- Khi `load()` assignment đã gán → nạp lại `meta.channel` vào khối UI (chọn lại chỉ tiêu kênh + 2 tỉ lệ).

## 3. Hàm tính — `METRICS.CHANNEL_REVENUE(db, ctx)` trong `auto_metrics.js`
Trả `{ value, lines }` (giống REVENUE_COLLECTED để tái dùng hiển thị breakdown):
```js
const cfg = ctx.assignment && ctx.assignment.meta && ctx.assignment.meta.channel;
if (!cfg || !cfg.target_id) return { value: 0, lines: [] };
const ct = (await db.getModel('kpi.channel.target').search([['id', '=', cfg.target_id]], { fields: ['id', 'owner', 'amount'] }))[0];
if (!ct || !ct.owner) return { value: 0, lines: [] };
const total = Number(ct.amount) || 0;
const rOem = Number(cfg.ratio && cfg.ratio.oem) || 0;
const rKhac = Number(cfg.ratio && cfg.ratio.khac) || 0;
const r = await db.pool.query({
  text: `SELECT COALESCE(SUM(thu_oem),0) AS oem, COALESCE(SUM(thu_khac),0) AS khac
         FROM vw_bt_collection_detail
         WHERE owner = $1 AND effective_date >= $2 AND effective_date <= $3`,   // CẢ KÊNH theo owner — KHÔNG lọc support/created_by
  values: [ct.owner, ctx.start, ctx.end],
});
const row = r.rows[0] || {};
const actOem = Number(row.oem) || 0;
const actKhac = Number(row.khac) || 0;
const tgtOem = total * rOem / 100;
const tgtKhac = total * rKhac / 100;
const pct = (a, t) => (t > 0 ? Math.round((a / t) * 1000) / 10 : 0);
const lines = [
  { key: 'oem',  label: 'Hàng G20',       target: tgtOem,  actual: actOem,  pct: pct(actOem, tgtOem) },
  { key: 'khac', label: 'Hàng Phân phối', target: tgtKhac, actual: actKhac, pct: pct(actKhac, tgtKhac) },
];
return { value: actOem + actKhac, lines };
```
Đăng ký `CHANNEL_REVENUE` vào object `METRICS`.

## 4. Chấm % tổng
- `assignment.target` = tổng chỉ tiêu kênh (đã snapshot ở bước 2) → `kpi_eval.evaluate` cho % tổng = `value / target` (sẵn có, không sửa).
- `value` (= G20+Phân phối thực thu) ghi vào `kpi.actual.value`; `lines` → `kpi.actual.meta.lines` (compute_period sẵn có đã xử lý kiểu `{value,lines}`).
- Màn Nhập thực đạt / Kết quả hiển thị bảng con G20/Phân phối từ `meta.lines` (tái dùng phần đã làm cho KPI #3).

## 5. Lưu ý & giả định
- **Phạm vi thực đạt = cả kênh (theo `owner`)** — đây là điểm KHÁC các KPI cá nhân: KHÔNG thêm điều kiện `support`/`created_by`.
- **Kỳ:** dùng `ctx.start/ctx.end` (kỳ của assignment) làm khoảng `effective_date`; `owner` lấy từ chỉ tiêu kênh.
  Người cài nên đặt chỉ tiêu kênh đúng tháng tương ứng kỳ KPI.
- **Snapshot target:** `assignment.target` chụp `amount` của chỉ tiêu kênh lúc gán; nếu sau đó sửa chỉ tiêu kênh, gán lại để cập nhật.
- Nhiều giám đốc/sale có thể cùng tham chiếu 1 chỉ tiêu kênh (đều ra cùng số cả kênh) — đúng thiết kế.

## 6. Kiểm tra
1. `node -c` + `npx eslint modules/kpi/` exit 0.
2. `test_kpi_auto_metrics.js`: thêm case `CHANNEL_REVENUE` — mock `db.getModel('kpi.channel.target').search` trả `{owner, amount}` + `db.pool.query` trả `{oem, khac}`; assert target = amount×tỉ lệ, value = oem+khac, lines đúng, và SQL lọc theo `owner` (KHÔNG có support/created_by).
3. `node --test modules/kpi/test/test_*.js` pass; pug compile `assign.pug`/`actual.pug`/`results.pug` với `basedir:'views/metronic'`.
4. Commit trên `KPI_Update`, KHÔNG merge.

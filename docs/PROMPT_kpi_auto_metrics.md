# Prompt thực thi — Auto-compute thực đạt cho Danh mục KPI (KPI NVKD)

> Dán vào Claude Code (VSCode), repo `lilog1-prod`, nhánh **`KPI_Update`**.
> Mục tiêu: thêm cơ chế **tự động lấy số thực đạt** cho các loại KPI trong Danh mục KPI
> (phần "KPI Nhân viên kinh doanh"), và seed sẵn một số loại KPI kèm hàm tính.
>
> Bối cảnh: module `kpi` đã rút gọn — đánh giá chỉ còn `% = thực đạt / chỉ tiêu`.
> `kpi.assignment.source` ∈ {manual, auto} chọn theo kỳ. Khi `source='auto'`, hệ thống
> tự tính `value` rồi ghi `kpi.actual` (source_type='auto'). Nhập tay vẫn cho "Ghi đè".

---

## A. Cơ chế dùng chung (làm 1 lần)

### A1. Registry hàm tính — `modules/kpi/lib/auto_metrics.js` (mới)
- Export `METRICS = { '<CODE>': async (db, ctx) => Number | { value: Number, lines?: Array } }` — key = `kpi.definition.code`.
  Hầu hết hàm trả 1 số; KPI nhiều loại (vd Doanh số theo loại hàng) trả `{ value, lines }`
  trong đó `lines = [{ key, label, target, actual, pct }]` để hiển thị bảng con.
  `ctx = { salemanId, username, party_id, assignment, start: Date, end: Date }`.
  `assignment` = bản ghi kpi.assignment (để hàm đọc cấu hình riêng như `assignment.meta.combos`).
- Export `compute(db, { definition, assignment, salemanId, start, end }) → Promise<number | {value,lines} | null>`:
  1. Nếu `!definition || !definition.code` hoặc không có `METRICS[definition.code]` → trả `null` (không tính tự động được).
  2. Resolve NVKD: `const acc = await db.getModel('user').first([['id','=',salemanId]], { fields:['id','username','party_id'] })`. Thiếu → trả `0`.
  3. Gọi `METRICS[definition.code](db, { salemanId, username: acc.username, party_id: acc.party_id, assignment, start, end })`.
- Mỗi hàm metric dùng `db.pool.query` (tham số hoá `$1..$n`, KHÔNG nối chuỗi). Lỗi → ném, để tầng gọi bắt và bỏ qua (an toàn từng dòng).

### A2. Quy đổi kỳ → khoảng ngày
- `period` dạng `'YYYY-MM'`. `start = moment(period,'YYYY-MM').startOf('month').toDate()`,
  `end = moment(period,'YYYY-MM').endOf('month').toDate()`. Đặt helper trong `lib/results.js` hoặc `auto_metrics.js`.

### A3. Tầng ghi thực đạt tự động — bổ sung vào `lib/results.js`
- Thêm `async function compute_period(db, { period, saleman, user })`:
  - Lấy assignments của kỳ bằng `collect(db, { period, saleman })` (hàm sẵn có) — nó đã gắn `a.definition`
    (cần `a.definition.code` để dispatch) và `a.actual`. KHÔNG gọi `kpi.assignment.read` trực tiếp.
  - Chỉ xử lý assignment có `source==='auto'`. Lưu ý `a.actual` có thể `null` (chưa có thực đạt) → vẫn tính.
    BỎ QUA khi `a.actual && (a.actual.locked || a.actual.source_type === 'override')`:
    - `a.actual.locked` → kỳ đã khoá.
    - `a.actual.source_type === 'override'` → quản lý đã ghi đè tay, KHÔNG được đạp lên (đếm vào `skipped_override`).
    Tức "Tính tự động" chỉ điền/cập nhật các dòng auto CHƯA bị ghi đè và chưa khoá.
  - Với mỗi cái: `val = auto_metrics.compute(db, { definition: a.definition, assignment: a, salemanId: a.saleman, start, end })`.
    - `val === null` → bỏ qua (loại KPI này chưa có hàm tự động) — đếm vào `skipped`.
    - Nếu `val` là object `{ value, lines }` → `value = val.value`, ghi kèm `meta: { lines: val.lines }`.
      Ngược lại (số) → `value = val`.
    - `Actual.write({ assignment: a.id, value, source_type: 'auto', computed_at: new Date(), meta }, { system_compute: true })`.
      `system_compute:true` để `kpi.actual.write` KHÔNG ép override/note (đây là máy tính, không phải ghi đè tay).
  - Trả `{ total, computed, skipped, skipped_override }`. Controller báo toastr gồm số đã tính + số bỏ qua do ghi đè/khoá.
- `Actual = db.getModel('kpi.actual', user ? { user } : undefined)`.

### A4. Endpoint + nút bấm
- `controller.js`: thêm `ctrl.actual_compute` (quyền `auth.MANAGE`) gọi `results.compute_period`.
- `index.js`: route `rt.post('kpi-actual-compute', '/actual/compute', controller.actual_compute)`.
- `views/actual.pug`: thêm nút **"Tính tự động"** (chỉ `is_manager`) → POST `kpi-actual-compute` với `{ period, saleman }`, xong `this.load()`. Đặt cạnh nút "Lưu tất cả".
- (Lập lịch định kỳ để tự chạy là ĐỢT SAU — vòng này chỉ chạy theo nút bấm.)

### A5. Kiểm thử
- `test/test_kpi_auto_metrics.js` (mới): mock `db.pool.query` + `db.getModel('user')`, kiểm:
  - Mỗi hàm metric sinh SQL đúng tham số (`$1..$n`) và map kết quả số/`{value,lines}` đúng.
  - `compute` trả `null` khi code không có hàm; trả `0` khi thiếu `party_id`/`acc`.
  - `compute_period` BỎ QUA dòng `locked` và `source_type='override'` (đếm `skipped_override`), chỉ ghi dòng auto hợp lệ với `system_compute:true`.
  Không cần DB thật.

> KPI "Khách hàng mới" (manual + số tham chiếu tự động) đã TÁCH sang file riêng: `docs/PROMPT_kpi4_khach_hang_moi.md`.

---

## B. Các loại KPI (đi dần từng loại)

### B0. Seed danh mục + nối UI (làm cùng phần cơ chế)

**Seed `SEED_DEFINITIONS` trong `modules/kpi/index.js`** — bảo đảm có đúng 3 loại sau (idempotent theo `code`;
cập nhật bản cũ nếu trùng code, `source: 'auto'`):
```js
{ code: 'CUST_REPEAT',       name: 'Số lượng khách hàng mua lại', kind: 'SALESMAN', kpi_group: 'Khách hàng', object: 'member',            agg: 'distinct', unit: 'khách hàng', source: 'auto' },
{ code: 'COMBO_KEY',         name: 'Số lượng Combo trọng điểm',   kind: 'SALESMAN', kpi_group: 'Sản phẩm',  object: 'combo',             agg: 'sum',      unit: 'combo',      source: 'auto' },
{ code: 'REVENUE_COLLECTED', name: 'Doanh số',                    kind: 'SALESMAN', kpi_group: 'Doanh thu', object: 'revenue_collected', agg: 'sum',      unit: 'VNĐ',        source: 'auto' },
```
(Bỏ seed cũ `REVENUE_TOTAL` nếu không dùng nữa; không xoá cứng dữ liệu loại KPI người dùng đã tạo.)

**`views/catalog.pug`** — `labels.object` thêm `revenue_collected: 'Doanh số thực thu (theo loại hàng)'`
(để hiển thị + chọn được khi tạo/sửa loại KPI). `member`/`combo` đã có.

**`views/assign.pug`** — thêm helper `objectOf(b)` = `catalog.find(x => x.id == b.form.kpi)?.object`,
dùng để bật khối cấu hình riêng:
- `objectOf(b) === 'combo'`   → khối "Combo trọng điểm" (KPI #2).
- `objectOf(b) === 'revenue_collected'` → khối "Doanh số theo loại hàng" (KPI #3).
- Loại khác → chỉ ô "Chỉ tiêu" như hiện tại.
Khi `load()` (đọc assignment đã gán) → nạp lại `meta.combos` / `meta.revenue_lines` vào khối tương ứng.

### KPI #1 — Số lượng khách hàng mua lại
- **code:** `CUST_REPEAT` · **name:** "Số lượng khách hàng mua lại" · **kpi_group:** "Khách hàng"
- **object:** `member` · **agg:** `distinct` · **unit:** "khách hàng" · **source mặc định:** `auto`
- **Định nghĩa "mua lại":** khách ĐÃ là thành viên (đã phát sinh đơn trước kỳ — toàn hệ thống),
  VÀ trong kỳ có ≥1 đơn do NVKD phụ trách, đã hoàn thành thanh toán.
- **Hàm `METRICS.CUST_REPEAT`** — SQL:
  ```sql
  SELECT COUNT(DISTINCT o.customer) AS c
  FROM sale_order o
  WHERE o.support = $1                 -- party_id của NVKD (account.party_id)
    AND o.payment_status = 80          -- Đã thanh toán
    AND o.status <> 90                 -- không huỷ
    AND o.created_at >= $2 AND o.created_at <= $3
    AND EXISTS (                        -- đã là thành viên: có đơn trước kỳ, toàn hệ thống
      SELECT 1 FROM sale_order p
      WHERE p.customer = o.customer
        AND p.status <> 90
        AND p.created_at < $2
    )
  ```
  - `values = [party_id, start, end]`. Thiếu `party_id` → trả `0`.
  - Trả `parseInt(rows[0].c) || 0`.
- **Quyết định đã chốt:** gắn NVKD theo `support` (NV phụ trách); "thành viên" xét toàn hệ thống;
  đơn trong kỳ chỉ tính `payment_status = 80` (không tính thanh toán 1 phần).
- **Giả định (xác nhận nếu cần):** "đơn trước kỳ" chỉ cần tồn tại & không huỷ (không bắt buộc đã thanh toán);
  mốc thời gian dùng `created_at` (ngày tạo đơn).

### KPI #2 — Số lượng Combo trọng điểm
- **code:** `COMBO_KEY` · **name:** "Số lượng Combo trọng điểm" · **kpi_group:** "Sản phẩm"
- **object:** `combo` · **agg:** `sum` · **unit:** "combo" · **source mặc định:** `auto`
- **Đặc thù:** KPI này có CẤU HÌNH RIÊNG theo từng lần gán — chọn nhiều combo, mỗi combo một số lượng.

**Lưu cấu hình (không cần bảng mới):** trong `kpi.assignment.meta.combos = [{ product: <id combo>, qty: <số lượng> }]`.
- `product` = id sản phẩm có `is_combo = true`.
- Chỉ tiêu KPI `assignment.target` = TỔNG `qty` các combo (tổng gộp). UI tự cộng và gửi kèm.

**UI màn Gán KPI (`assign.pug`):** khi loại KPI đang chọn có `definition.object === 'combo'`:
- Hiện khối "Combo trọng điểm": mỗi dòng = `model-search(model="product", domain is_combo=true)` chọn combo + ô số lượng `qty`; nút thêm/bớt dòng.
- Ô "Chỉ tiêu" thành chỉ đọc = tổng `qty` (tính ở client).
- `save()` gửi thêm `meta: { combos: [...] }` và `target = Σ qty`. (Các loại KPI khác giữ nguyên như hiện tại.)
- Khi `read` assignment để sửa: nạp lại `meta.combos` vào khối UI.

**Backend `kpi.assignment.write`:** nếu `args.meta && args.meta.combos` → validate là mảng `{product, qty>0}`; nếu muốn chắc chắn, set lại `args.target = Σ qty`. (Không bắt buộc thêm field model.)

**Hàm `METRICS.COMBO_KEY`** — đọc danh sách combo từ `ctx.assignment.meta.combos`:
```js
const combos = (ctx.assignment && ctx.assignment.meta && ctx.assignment.meta.combos) || [];
const ids = combos.map(c => Number(c.product)).filter(Boolean);
if (!ctx.party_id || !ids.length) return 0;
```
SQL:
```sql
SELECT COALESCE(SUM(l.quantity), 0) AS c
FROM sale_order o
JOIN sale_order_line l ON l.order_id = o.id
WHERE o.support = $1                 -- party_id của NVKD
  AND o.payment_status = 80          -- đã thanh toán
  AND o.status <> 90                 -- không huỷ
  AND o.created_at >= $2 AND o.created_at <= $3
  AND l.product = ANY($4::int[])     -- các combo đã chọn
```
- `values = [party_id, start, end, ids]`. Trả `Number(rows[0].c) || 0`.

**Quyết định đã chốt:** tổng gộp không chặn trần từng combo (bù chéo); chỉ tính đơn `payment_status = 80`;
gắn NVKD theo `support` (đồng bộ KPI #1).
**Lưu ý kỹ thuật:** dòng combo trong đơn = `sale_order_line.product` trỏ tới sản phẩm `is_combo=true` (giống truy vấn K3 cũ). Với luồng tách combo thành sản phẩm thành phần (đơn `bt.saleman` có `decompose_combo`), dòng combo cha có thể không tồn tại — nếu sau này thấy thiếu, xét bù bằng bảng `combo_order_line`. Vòng này theo cách K3.

### KPI #3 — Doanh số (theo loại hàng, tính theo thực thu kế toán)
- **code:** `REVENUE_COLLECTED` · **name:** "Doanh số" · **kpi_group:** "Doanh thu"
- **object:** `revenue_collected` · **agg:** `sum` · **unit:** "VNĐ" · **source mặc định:** `auto`
- **Đặc thù:** chọn nhiều LOẠI HÀNG, mỗi loại có chỉ tiêu (VNĐ) + % đạt RIÊNG. 1 KPI chứa nhiều loại.

**Nguồn số liệu — "số kế toán thực thu":** view có sẵn `vw_bt_collection_detail`
(model `btd.collection.detail`) — tiền THỰC THU phân bổ theo loại hàng, theo `support` (Sale=res.party)
và `effective_date` (ngày thu thực). Cột thực thu: `thu_combo, thu_bac_thang, thu_oem, thu_khac, thu_chua_phan_loai`.

**Map loại hàng (đã chốt với user):**
| Nhãn hiển thị | key | cột view |
|---|---|---|
| Combo | `combo` | `thu_combo` |
| Bậc thang | `bac_thang` | `thu_bac_thang` |
| G20 | `oem` | `thu_oem` |
| Phân phối | `khac` | `thu_khac` |

**Lưu cấu hình (per assignment):** `kpi.assignment.meta.revenue_lines = [{ key, target }]`
(key ∈ {combo, bac_thang, oem, khac}; target = chỉ tiêu VNĐ của loại đó).
`assignment.target` tổng = Σ target các loại (UI tự cộng, gửi kèm).

**UI Gán KPI (`assign.pug`):** khi `definition.object === 'revenue_collected'`:
- Khối "Doanh số theo loại hàng": mỗi dòng = chọn loại (dropdown 4 nhãn trên) + ô chỉ tiêu VNĐ. Thêm/bớt dòng.
- Ô "Chỉ tiêu" tổng = Σ chỉ tiêu loại (read-only). `save()` gửi `meta.revenue_lines` + `target = Σ`.

**Hàm `METRICS.REVENUE_COLLECTED`** — trả `{ value, lines }`:
```js
const LABELS = { combo: 'Combo', bac_thang: 'Bậc thang', oem: 'G20', khac: 'Phân phối' };
const cfg = (ctx.assignment && ctx.assignment.meta && ctx.assignment.meta.revenue_lines) || [];
if (!ctx.party_id || !cfg.length) return { value: 0, lines: [] };
const r = await db.pool.query({
  text: `SELECT COALESCE(SUM(thu_combo),0) AS combo,
                COALESCE(SUM(thu_bac_thang),0) AS bac_thang,
                COALESCE(SUM(thu_oem),0) AS oem,
                COALESCE(SUM(thu_khac),0) AS khac
         FROM vw_bt_collection_detail
         WHERE support = $1 AND effective_date >= $2 AND effective_date <= $3`,
  values: [ctx.party_id, ctx.start, ctx.end],
});
const row = r.rows[0] || {};
let value = 0;
const lines = cfg.map(c => {
  const actual = Number(row[c.key]) || 0;
  const target = Number(c.target) || 0;
  value += actual;
  return { key: c.key, label: LABELS[c.key] || c.key, target, actual, pct: target > 0 ? Math.round(actual / target * 1000) / 10 : 0 };
});
return { value, lines };
```
- `value` (tổng thực thu các loại đã chọn) → `kpi.actual.value`; % tổng = value / target (eval mặc định).
- `lines` → ghi vào `kpi.actual.meta.lines` để màn Nhập thực đạt / Kết quả hiển thị % từng loại.

**Hiển thị breakdown:** ở `actual.pug` và `results.pug`, nếu `actual.meta.lines` có → hiện bảng con
(loại · chỉ tiêu · thực thu · %). KPI khác không có `lines` thì hiển thị như cũ.

**Quyết định đã chốt:** loại hàng map vào nhóm hệ thống (G20=OEM, Phân phối=Khác); 1 KPI chứa nhiều loại,
% riêng từng loại; nguồn = thực thu kế toán (`vw_bt_collection_detail`, theo `effective_date` + `support`).
**Lưu ý:** KPI này thiết kế để chạy AUTO. Nếu để nguồn "Nhập tay", chỉ nhập được `value` tổng (không có breakdown).

> KPI #4 "Khách hàng mới" đã tách sang `docs/PROMPT_kpi4_khach_hang_moi.md`.

---

## C. Kiểm tra trước khi báo xong
1. `node -c` các file JS mới/sửa; `npx eslint modules/kpi/` exit 0.
2. `node --test modules/kpi/test/test_*.js` pass.
3. Pug compile `actual.pug` với `basedir:'views/metronic'`.
4. Tự rà: SQL tham số hoá (không nối chuỗi); `system_compute:true` khi ghi auto;
   không tính cho assignment đã khoá kỳ.
5. Commit trên `KPI_Update`, KHÔNG merge.

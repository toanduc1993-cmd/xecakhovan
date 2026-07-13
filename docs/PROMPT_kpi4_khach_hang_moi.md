# Prompt thực thi — KPI "Khách hàng mới" (manual + số tham chiếu tự động)

> Dán vào Claude Code (VSCode), repo `lilog1-prod`, nhánh **`KPI_Update`**.
> ĐÃ CÓ SẴN (do đợt trước): module `kpi` rút gọn (đánh giá `% = thực đạt/chỉ tiêu`),
> cơ chế auto-compute trong `modules/kpi/lib/auto_metrics.js` (registry `METRICS`, hàm `compute`),
> `lib/results.js` có `collect()` (gắn `a.definition`, `a.actual`) + `grid()`, và màn `views/actual.pug`.
> Việc của prompt này: thêm **cơ chế "số tham chiếu" cho KPI nhập tay** và **loại KPI "Khách hàng mới"**.

---

## 0. Mục tiêu & cách tiếp cận (đã chốt với user)

KPI "Khách hàng mới": khách mới HỢP LỆ phải thỏa đồng thời:
- **A (tự động — chỉ làm SỐ THAM CHIẾU):** khách mới có ≥1 đơn **chứa combo** và **đã thanh toán** (payment_status=80).
- **B (nhập tay — là SỐ CHỐT):** sale đã **check-in** + **có ảnh tại điểm bán** của khách.

**Quyết định:** KPI = "số khách mới hợp lệ" (đếm → %). **Thực đạt = số B người nhập tay**;
**A là số tham chiếu/trần** máy tính sẵn, hiển thị cạnh ô nhập, cảnh báo nếu nhập vượt A. `% = value / chỉ tiêu`.
→ KHÔNG dùng engine điều kiện/compound. Đây là **KPI nguồn `manual` + một số tham chiếu tự động**.

---

## 1. Cơ chế "số tham chiếu tự động" (reference) — dùng lại được cho KPI manual khác

KHÁC `METRICS` (auto-compute ghi thẳng `kpi.actual.value`): `REFERENCES` chỉ TÍNH ĐỂ HIỂN THỊ, KHÔNG ghi actual.

**`modules/kpi/lib/auto_metrics.js`** — bổ sung:
- `const REFERENCES = { '<CODE>': async (db, ctx) => ({ value: Number, label: String }) }`
  với `ctx = { salemanId, username, party_id, assignment, start, end }` (giống `METRICS`).
- `async function reference(db, { definition, assignment, salemanId, start, end })`:
  - Nếu `!definition || !definition.code` hoặc không có `REFERENCES[definition.code]` → `null`.
  - Resolve NVKD: `acc = db.getModel('user').first([['id','=',salemanId]], { fields:['id','username','party_id'] })`; thiếu → `{ value: 0, label: '' }`.
  - Gọi `REFERENCES[definition.code](db, { salemanId, username: acc.username, party_id: acc.party_id, assignment, start, end })`.
- Export thêm `REFERENCES`, `reference` (cạnh `METRICS`, `compute` cũ).

**`modules/kpi/lib/results.js`** — trong `grid()` (đã có `a.definition` nhờ `collect`):
- Sau khi dựng mỗi `row`, nếu `auto_metrics.REFERENCES[a.definition.code]` tồn tại →
  `row.reference = await auto_metrics.reference(db, { definition: a.definition, assignment: a, salemanId: a.saleman, start, end })`.
- (Quy đổi `period → {start,end}` dùng helper sẵn có từ đợt trước; mỗi dòng 1 truy vấn — chấp nhận ở quy mô màn nhập.)

**`modules/kpi/views/actual.pug`** — dưới ô "Thực đạt" của mỗi dòng, nếu `r.reference`:
- Hiện dòng nhỏ: `Gợi ý (tự động): {{r.reference.value}} — {{r.reference.label}}`.
- Nếu `Number(r.form.value) > r.reference.value` → badge cảnh báo "vượt số đủ điều kiện" (CHỈ cảnh báo, KHÔNG chặn lưu).

---

## 2. Seed danh mục — `modules/kpi/index.js`

Thêm vào `SEED_DEFINITIONS` (idempotent theo `code`):
```js
{ code: 'CUST_NEW_QUALIFIED', name: 'Khách hàng mới', kind: 'SALESMAN', kpi_group: 'Khách hàng', object: 'member', agg: 'count', unit: 'khách hàng', source: 'manual' },
```
`source: 'manual'` — value do người nhập (điều kiện B); số A là tham chiếu (mục 1 + 3).

---

## 3. Hàm tham chiếu — `REFERENCES.CUST_NEW_QUALIFIED`

Trả `{ value, label }`:
```js
if (!ctx.party_id) return { value: 0, label: 'khách mới có đơn combo đã thanh toán' };
const r = await db.pool.query({
  text: `SELECT COUNT(DISTINCT c.id) AS c
         FROM wh_customer c
         WHERE c.created_by_saleman = $1               -- account id (NVKD tạo KH)
           AND c.created_at >= $2 AND c.created_at <= $3
           AND EXISTS (
             SELECT 1 FROM sale_order o
             JOIN sale_order_line l ON l.order_id = o.id
             JOIN product p ON p.id = l.product
             WHERE o.customer = c.id
               AND (o.support = $4 OR o.created_by = $5)  -- đơn của NVKD: phụ trách HOẶC người lên đơn (app)
               AND o.payment_status = 80
               AND o.status <> 90
               AND p.is_combo = true
           )`,
  values: [ctx.salemanId, ctx.start, ctx.end, ctx.party_id, ctx.username],
});
return { value: Number(r.rows[0] && r.rows[0].c) || 0, label: 'khách mới có đơn combo đã thanh toán' };
```
**Lưu ý các id:** `wh_customer.created_by_saleman` = **account id** (`ctx.salemanId`); đơn gắn NVKD theo **`sale_order.support` = party_id** (`ctx.party_id`) **HOẶC `sale_order.created_by` = username** (`ctx.username`).
**Vì sao gộp:** đơn lên từ APP (`bt.saleman`) có `support = NULL`, chỉ gắn NVKD qua `created_by` (username); đơn back-office lên hộ thì gắn qua `support`. Gộp `OR` để không bỏ sót đơn nào.

**Giả định (xác nhận nếu cần):** "khách mới" = KH do NVKD tạo trong kỳ (`created_by_saleman` + `created_at`).
**Điều kiện B (check-in + ảnh):** giai đoạn này thống kê tay — KHÔNG kéo DMS. Sau này nếu auto, nguồn khả dĩ là `rt_visit` / `bt_saleman_checkin` (đợt sau).

---

## 4. Kiểm tra trước khi báo xong
1. `node -c` các file JS sửa/mới; `npx eslint modules/kpi/` exit 0.
2. `node --test modules/kpi/test/test_*.js` pass. Thêm case test cho `REFERENCES.CUST_NEW_QUALIFIED` (mock `db.pool.query` + `db.getModel('user')`): sinh SQL đúng tham số `[salemanId, start, end, party_id]`, map `{value,label}`; `reference()` trả `null` khi code không có hàm.
3. Pug compile `actual.pug` với `basedir:'views/metronic'`.
4. Tự rà: SQL tham số hoá; reference CHỈ hiển thị, KHÔNG ghi `kpi.actual`; cảnh báo "vượt" không chặn lưu.
5. Commit trên `KPI_Update`, KHÔNG merge.

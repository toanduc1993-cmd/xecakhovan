# Prompt rà soát & sửa — Gán đơn vào NVKD: gộp `support` HOẶC `created_by`

> Dán vào Claude Code (VSCode), repo `lilog1-prod`, nhánh **`KPI_Update`**.
> Các KPI auto đã được triển khai trước đó (CUST_REPEAT, COMBO_KEY, REVENUE_COLLECTED) đang gán đơn vào
> NVKD bằng `sale_order.support` ĐƠN LẺ. Việc của prompt này: **TỰ RÀ SOÁT code thực tế đã viết** và sửa
> cách gán đơn cho đúng. Đừng dựa vào trí nhớ — hãy đọc file hiện có rồi sửa theo những gì thật sự đang có.

## Vì sao phải sửa
Đơn lên từ **APP** (luồng `bt.saleman.create_order` trong `modules/btnet/models/bt.saleman.js`) đặt
`support = NULL`, chỉ gắn NVKD qua `created_by` = **username**. Đơn back-office/web lên hộ thì gắn qua
`support` (= party_id). Lọc chỉ theo `support` → **bỏ sót toàn bộ đơn app** → KPI thiếu số nghiêm trọng.

## Nguyên tắc đúng (đã chốt với user)
Một đơn `sale_order` thuộc về NVKD khi:
```
(o.support = :party_id  OR  o.created_by = :username)
```
- `:party_id` = `ctx.party_id` (account.party_id) · `:username` = `ctx.username` (account.username).
- `ctx` đã có sẵn cả hai (do `compute`/`reference` resolve account) — KHÔNG đổi cơ chế, chỉ đổi mệnh đề lọc + thêm tham số.
- Lưu ý (chấp nhận được): đơn do A lên rồi đổi phụ trách sang B sẽ khớp cả hai → tính cho cả hai. Hiếm.

## Việc cần làm

### Bước 1 — Rà soát
- Mở `modules/kpi/lib/auto_metrics.js` (và mọi nơi khác trong `modules/kpi/` có truy vấn `sale_order` /
  `vw_bt_collection_detail`). `grep -rn "support" modules/kpi`.
- Liệt kê mọi chỗ đang lọc đơn theo `support` đơn lẻ (kỳ vọng: 3 hàm metric đã làm + có thể chỗ khác).

### Bước 2 — Sửa từng hàm
Với mỗi truy vấn lọc đơn theo NVKD, đổi `o.support = $X` → `(o.support = $X OR o.created_by = $Y)` và
truyền thêm `ctx.username` vào `values` đúng vị trí `$Y`. Cụ thể cần đạt:
- **CUST_REPEAT (KPI #1):** chỉ đổi điều kiện đơn TRONG KỲ. `EXISTS` đơn TRƯỚC kỳ (xác định "đã là thành viên",
  phạm vi toàn hệ thống) **GIỮ NGUYÊN** — không gắn NVKD.
- **COMBO_KEY (KPI #2):** đổi điều kiện đơn chứa combo trong kỳ.
- **REVENUE_COLLECTED (KPI #3):** `vw_bt_collection_detail` chỉ có cột `support` (cũng NULL với đơn app).
  **KHÔNG sửa view.** Thay vào đó `LEFT JOIN sale_order o ON o.id = v.sale_order_id` rồi lọc
  `(v.support = $X OR o.created_by = $Y)`. (LEFT JOIN: dòng thu không gắn được đơn → loại, đúng mong muốn.)

### Bước 3 — Test & kiểm tra
- Cập nhật `modules/kpi/test/test_kpi_auto_metrics.js`: mỗi hàm metric phải có nhánh `created_by = $N` trong SQL
  và truyền `ctx.username` đúng vị trí; thêm/điều chỉnh case khẳng định điều đó.
- `node -c` các file sửa; `npx eslint modules/kpi/` exit 0; `node --test modules/kpi/test/test_*.js` pass.
- Commit trên `KPI_Update`, KHÔNG merge.

## Tham chiếu (kết quả mong đợi của từng SQL)
```sql
-- KPI #1 (trong kỳ):  WHERE (o.support = $1 OR o.created_by = $4) AND o.payment_status = 80 AND o.status <> 90
--                       AND o.created_at >= $2 AND o.created_at <= $3 AND EXISTS (… đơn trước kỳ, giữ nguyên …)
--   values = [party_id, start, end, username]

-- KPI #2:  WHERE (o.support = $1 OR o.created_by = $5) AND o.payment_status = 80 AND o.status <> 90
--            AND o.created_at >= $2 AND o.created_at <= $3 AND l.product = ANY($4::int[])
--   values = [party_id, start, end, ids, username]

-- KPI #3:  FROM vw_bt_collection_detail v LEFT JOIN sale_order o ON o.id = v.sale_order_id
--          WHERE (v.support = $1 OR o.created_by = $4) AND v.effective_date >= $2 AND v.effective_date <= $3
--   values = [party_id, start, end, username]
```

## Ghi chú
- KPI #4 (`docs/PROMPT_kpi4_khach_hang_moi.md`, CHƯA chạy) đã viết theo nguyên tắc gộp này — không cần sửa lại ở đây.
- Mọi KPI dựa trên đơn về sau dùng cùng mệnh đề `(support = party_id OR created_by = username)`.

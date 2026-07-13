# Hướng dẫn xử lý phản hồi test #1–#6 (Quản lý tuyến / Điểm bán) — BE web admin

> Nguồn: `Phan_tich_phan_hoi_test_DMS_chi_Van.docx`. Nhánh DMS. **Toàn bộ là Backend** (module route), không đụng App.
> Dữ liệu cần đều đã có sẵn: `rt.route.assignment` (NV phụ trách), `rt.route.line` (điểm bán trong tuyến), `rt.route.code` (unique), `rt.customer.ext` (điểm bán).

---

## #1 + #2 — Danh sách tuyến: thêm cột "NV phụ trách" + "Số điểm bán"
**Hiện trạng:** `route-list.pug` dùng `datasource(model="rt.route")` generic → chỉ có Mã/Tên/Địa bàn/Đang dùng; không có aggregate (NV, số điểm).
**Cách làm (bám pattern `points.pug` / `rt.customer.ext.points` đã chạy tốt):** chuyển danh sách sang **fetch tuỳ biến** qua 1 method enriched.

- `models/rt.route.js` — thêm method `list`:
```js
async list(arg) {
  arg = arg || {};
  const limit = Math.min(parseInt(arg.limit,10)||50, 200);
  const offset = parseInt(arg.offset,10)||0;
  const domains = [];
  if (arg.q && String(arg.q).trim()) { const q=`%${String(arg.q).trim()}%`;
    domains.push('|','|',['code','ILIKE',q],['name','ILIKE',q],['area','ILIKE',q]); }
  const [routes, total] = await Promise.all([
    this.search(domains, { orderBy:'code ASC', limit, offset }), this.count(domains) ]);
  const ids = routes.map(r => r.id);
  const [salemen, counts] = await Promise.all([ this._salemen_by_route(ids), this._point_count_by_route(ids) ]);
  const rows = routes.map(r => ({ id:r.id, code:r.code, name:r.name, area:r.area, active:r.active,
    saleman_names: (salemen[r.id]||[]).join(', ') || '—',
    point_count: counts[r.id] || 0 }));
  return { rows, total, limit, offset };
}
```
  + helper `_salemen_by_route(ids)`: query `rt.route.assignment` (route IN ids; ưu tiên assignment đang hiệu lực — `to_date` null hoặc ≥ hôm nay) include `saleman.name` → map `{routeId:[tên,...]}`.
  + helper `_point_count_by_route(ids)`: query `rt.route.line` (route IN ids, active) COUNT GROUP BY route → map `{routeId: số}`.
- `views/route-list.pug` — chuyển sang custom load (giống `points.pug`):
  - Bảng lặp `rows`, cột: **Mã · Tên tuyến · Địa bàn · NV phụ trách · Số điểm bán · Trạng thái · (thao tác)**.
  - `load()` gọi `common-model-execute` { model:'rt.route', method:'list', args:[{q,limit,offset}] }; phân trang như points.
  - **Giữ nguyên** create/edit/save/copy (đang dùng `common-model-read`/`write`/`execute` — chỉ đổi `_read()` → `this.load()`).

---

## #3 — Drill-down: xem điểm bán của tuyến đã chọn
**Cách làm:**
- `route-list.pug`: mỗi hàng thêm nút **"Xem điểm bán"** → điều hướng `#{url('rt-line')}?route=<item.id>`.
- `route-line.pug`: lúc `created`, đọc query param `route` từ URL; nếu có → set `routeFilter` + chạy `onRoute()` (đã có sẵn cơ chế lọc theo tuyến). Giúp mở thẳng danh sách điểm bán của tuyến được chọn.

---

## #4 — Cột trạng thái Active → ĐÃ CÓ ("Đang dùng")
- Danh sách tuyến đã có cột active. Khi rewrite ở #1/#2, đặt nhãn cột là **"Trạng thái"** và hiển thị badge **"Đang dùng" / "Đã khóa"** cho trực quan. Không phải việc mới.

---

## #5 — Mã tuyến: khóa sửa khi đã tạo + chống trùng
**Hiện trạng:** modal `route-list.pug` cho sửa `code` cả khi edit; `rt.route.code` đã `unique` (DB chặn trùng nhưng lỗi thô).
**Cách làm:**
- `route-list.pug` (modal): khóa ô Mã khi đang sửa — `input(... :readonly="!!modal.form.id")` (hoặc `:disabled`), kèm chú thích "Không sửa được mã sau khi tạo". Lúc tạo mới (`id` rỗng) vẫn nhập được.
- `models/rt.route.js` — trong `write()` (hoặc validate): khi tạo mới, kiểm tra trùng `code` chủ động và **ném lỗi thân thiện** `Mã tuyến "<code>" đã tồn tại`; khi update, bỏ qua `code` (không cho đổi). Tránh để lộ lỗi unique thô của Postgres.
**Test:** tạo trùng mã → lỗi rõ; sửa tuyến → field mã readonly + không đổi được mã.

---

## #6 — Quản lý điểm bán: lọc "Chưa gán tuyến"
**Hiện trạng:** `rt.customer.ext.points()` đã tính `routesByCustomer` (cột "Mã tuyến"); chưa có bộ lọc theo tình trạng gán tuyến.
**Cách làm:**
- `models/rt.customer.ext.js → points(arg)`: nhận thêm `arg.route_status` ∈ `all | assigned | unassigned`. Khi `unassigned`/`assigned`, lọc ở **mức truy vấn** (trước phân trang) theo việc KH có/không bản ghi trong `rt.route.line`:
  - Lấy tập `assignedIds = DISTINCT customer FROM rt_route_line` (hoặc dùng `NOT EXISTS`/`IN` subquery). `unassigned` → domain `['id','NOT IN', assignedIds]`; `assigned` → `['id','IN', assignedIds]`. *(Với dữ liệu lớn nên dùng SQL `NOT EXISTS` để không nhồi mảng id quá to.)*
- `views/points.pug`: thêm dropdown lọc ở subheader: **Tất cả / Đã gán tuyến / Chưa gán tuyến** → truyền `route_status` vào `load()`.
**Test:** lọc "Chưa gán tuyến" chỉ trả KH không thuộc tuyến nào.

---

## Thứ tự & DoD
- Gợi ý thứ tự: #5 (nhanh, độc lập) → #1+#2+#4 (rewrite danh sách tuyến, làm cùng lúc) → #3 (drill-down) → #6 (lọc điểm bán).
- **DoD:** thêm test cho `rt.route.list` (rows có saleman_names + point_count), chống trùng mã, `points()` lọc route_status; `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh; `npm run lint` sạch; `npm run dev` kiểm trực quan từng mục.
- Commit tách theo mục. Đẩy nhánh DMS.
- **Ước lượng:** ~1–1.5 ngày BE.

# Prompt — Agent BACKEND (lilog1-prod): Bug lọc tuyến · Cột tên tuyến · Convention import/export

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **THUẦN BE web admin** — không đụng App.
> Làm **PHẦN A → B → C**. **PHẦN D (convention) là việc lớn — đọc kỹ ràng buộc, KHÔNG di trú ồ ạt.**

---

Bạn là agent Backend dự án Đi tuyến (Lilog).

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/admin-ui-fix` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

# PHẦN A — 🐛 Lọc theo tuyến KHÔNG ăn (`/admin/route/lines`)

## Triệu chứng
Màn **Điểm bán trong tuyến**: chọn **"Tuyến Tam Nông"** ở dropdown → danh sách **vẫn hiện điểm bán của nhiều tuyến khác nhau** (cột Tuyến = 4, 3, 2…). Bộ lọc không có tác dụng.

## Nghi phạm số 1 (agent PHẢI kiểm chứng, đừng sửa mù)
`modules/route/views/route-line.pug`:
```js
onRoute: function(){
    this.domains = this.routeFilter ? [['route','=', this.routeFilter]] : [];
    this.selected = [];
    this._read();                       // ← gọi NGAY
},
_read: function(){ this.$refs.datasource.read(); }
```
`datasource` nhận `:domains="domains"` qua **prop**. Vue cập nhật prop cho component con **ở nhịp sau (nextTick)** → khi `read()` chạy, datasource **vẫn đang giữ `domains` CŨ** ⇒ lọc **không ăn** (hoặc **trễ một nhịp**).

**Hướng sửa:** gọi `read()` **sau khi prop đã cập nhật**:
```js
this.$nextTick(function(){ this._read(); });
```
hoặc truyền domains **thẳng vào** `read(domains)` thay vì dựa vào prop.

- **Kiểm chứng trước khi sửa**: log giá trị `domains` mà datasource thực sự dùng lúc `read()` — xác nhận đúng là stale.
- Nếu **không phải** nguyên nhân này → **tìm tiếp và BÁO LẠI**, đừng đoán. (Nghi phạm khác: `routeFilter` giữ **tên** tuyến thay vì **id**; hoặc `@input` chạy trước khi `v-model` cập nhật.)
- **Rà các màn khác dùng cùng mẫu này** (`this.domains = ...; this._read()`): `points.pug`, `route-list.pug`, `assignment.pug`… → **cùng bug tiềm ẩn**, sửa luôn.

---

# PHẦN B — Thêm cột **Tên tuyến** (2 màn)

## Vấn đề chung: màn hình đang hiện **ID THÔ**, người dùng không đọc được
| Màn | Hiện tại | Phải sửa |
|---|---|---|
| **Điểm bán trong tuyến** (`route-line.pug`) | cột "Tuyến" hiện **4, 3, 2** (id) | thêm cột **Tên tuyến** |
| **Phân công nhân sự** (`assignment.pug`) | cột "Tuyến" hiện **1** (id) | thêm cột **Tên tuyến** |

## Việc
- **`route-line.pug`**: thêm cột **Tên tuyến** (mã + tên, vd `TN01 — Tuyến Tam Nông`). Dùng `includes`/`fields` để join `rt.route.name` + `rt.route.code` (mẫu có sẵn: màn này đã join `customer.name`/`customer.code` cho cột Điểm bán — **làm y hệt**).
- **`assignment.pug`**: thêm cột **Tên tuyến** tương tự.
  - ⚠️ Màn này **cột "Nhân viên" cũng đang hiện ID thô** (605, 37) trong khi đã có cột "Tên nhân viên" → **bỏ cột ID** hoặc gộp thành `605 — linhht`. Đừng bắt người dùng đọc số.
- **Nguyên tắc chung:** màn admin **không hiển thị ID thô** cho người dùng. ID chỉ dùng nội bộ. Rà các màn còn lại của module route xem còn cột nào hiện id trần → sửa luôn hoặc **liệt kê trong tóm tắt**.

---

# PHẦN C — Kiểm `res.body.ok` (nếu chưa làm)
BE trả **HTTP 200 kể cả khi lỗi** (`{ok:false, message}`). View nào chỉ kiểm mã HTTP sẽ **báo thành công giả** (bug đã xảy ra ở màn Phê duyệt). Nếu module route **chưa có helper `callModel` dùng chung** → tạo và thay tất cả lời gọi `common-model-*` sang dùng nó.

---

# PHẦN D — 🏛️ Convention import/export (VIỆC LỚN — làm CÓ CHỌN LỌC)

## Hiện trạng (đã xác minh)
**Hệ thống CÓ khung chung:**
- **Import**: `common-import-preview` → `common-import` (`modules/system/common.js` + màn `modules/system/views/import.pug`). Model chỉ cần khai báo **`permissions().import`** + method **`_import(row, opts)`** + **schema field** (để tự sinh `importable_fields` + file mẫu).
- **Export**: `common-model-export` / `common-export-excel`.
- **Mẫu chuẩn để noi theo:** `loyalty.point.adjustment`, `bt.product`, `inq.inquiry`.

**Module route thì TỰ VIẾT 10 controller riêng** (`modules/route/controller.js`):
`export_lines` · `import_lines` · `import_points` · `import_routes` · `export_report` · `export_visit_detail` · `export_coords_audit` · `export_coords_todo` · `export_route_history` · `timesheet_export` — mỗi cái tự dựng Excel bằng `aspose.cells`, tự làm dry-run, tự làm file mẫu.

**Cái giá:** không thừa hưởng kiểm quyền chuẩn, preview chuẩn, mẫu file tự sinh từ schema, thông báo lỗi chuẩn. **4 luồng import → 4 UX khác nhau.** Sửa khung chung không lan tới route.

## ⚠️ RÀNG BUỘC — ĐỌC KỸ
- **KHÔNG di trú ồ ạt cả 10 controller.** Chúng **đang chạy được** và người dùng đang dùng thật. Di trú hỏng = mất chức năng đang hoạt động.
- **Bước 1 — KHẢO SÁT, KHÔNG SỬA:** với **từng** controller, đánh giá và lập bảng:
  | Controller | Khung chung đáp ứng được? | Thiếu gì | Nên di trú? |
  - Chú ý các thứ khung chung **có thể không hỗ trợ**: layout Excel đặc thù (border, dòng hướng dẫn tiếng Việt), dry-run kèm preview từng dòng, resolve theo mã (mã tuyến/mã KH), gán quan hệ (tạo `rt_route_assignment` khi import tuyến).
- **Bước 2 — di trú CÓ CHỌN LỌC**, ưu tiên **IMPORT** (nơi convention có giá trị nhất: quyền, preview, mẫu tự sinh). Với mỗi cái di trú:
  - Model khai báo `_import(row, opts)` + `permissions().import` + schema field.
  - **Giữ nguyên hành vi nghiệp vụ** (chống trùng mã, bỏ qua dòng trùng, báo lỗi từng dòng, geocode khi import điểm bán…).
  - **Test trước/sau: cùng một file Excel → cùng kết quả.**
- **Export báo cáo có layout đặc thù** → nếu khung chung không đáp ứng, **GIỮ NGUYÊN** và **ghi rõ lý do** trong tóm tắt. Đừng phá layout đang dùng để chạy theo convention.
- **KHÔNG được làm hỏng chức năng đang chạy.** Nghi ngờ → **giữ nguyên + báo lại**, đừng liều.

---

## Test + DoD
**PHẦN A:**
- 🔺 Chọn 1 tuyến ở dropdown → danh sách **CHỈ hiện điểm bán của tuyến đó**. Đổi sang tuyến khác → đổi **ngay**, không trễ nhịp. Bỏ chọn → hiện tất cả.
- Các màn khác dùng cùng mẫu (`domains` + `_read()`) → kiểm và sửa nếu dính.

**PHẦN B:**
- Màn Điểm bán trong tuyến: có cột **Tên tuyến** (mã + tên), không còn bắt đọc id trần.
- Màn Phân công nhân sự: có cột **Tên tuyến**; cột Nhân viên không còn hiện id trần.

**PHẦN C:** mọi lời gọi model ở view route đều kiểm `ok` → lỗi hiện toast đỏ, không báo thành công giả.

**PHẦN D:**
- **Bảng khảo sát 10 controller** (đáp ứng / thiếu gì / nên di trú) — **đây là sản phẩm chính của phần này**.
- Cái nào di trú → **cùng file Excel cho kết quả y hệt trước khi sửa**.
- Cái nào giữ nguyên → **ghi rõ lý do**.

**Chung:**
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- `npm run dev` kiểm tay từng màn.
- Commit tách theo phần. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **bảng khảo sát PHẦN D** + nêu rõ nguyên nhân thật của bug lọc (PHẦN A) nếu khác nghi phạm nêu trên.

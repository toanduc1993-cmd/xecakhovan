# Prompt — Agent BACKEND (lilog1-prod): Màn "Rà soát toạ độ điểm bán" (Cài đặt) + dọn dữ liệu có dry-run

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. BE web admin — KHÔNG đụng App. Nối tiếp nhánh toạ độ (`31A` đã xong).

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Việc: dựng **màn hình Rà soát toạ độ điểm bán** trong module `route`, đặt ở nhóm menu **Cài đặt**. Lý do tồn tại: **người dùng KHÔNG có quyền chạy SQL trên DB production** → mọi việc rà soát và dọn dữ liệu phải làm được **qua giao diện web admin**.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod` (hoặc rebase trên nhánh toạ độ nếu `31A` chưa merge — xác nhận với tôi nếu không rõ).
3. `git checkout -b route/coords-audit` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Bối cảnh (đã xác minh trong code — KHÔNG cần rà lại)
Toạ độ điểm bán trước đây lưu ở **`res_address.lat/lng`**, mà `res.address.find_or_create()` **TÁI SỬ DỤNG** bản ghi địa chỉ theo `(ward_id, line1)`:
```js
let ad = await this.first([['ward_id','=',addr.ward_id], ['line1','IEQ',addr.line1]]);
if (ad) return ad;   // ← NHIỀU KH DÙNG CHUNG 1 bản ghi địa chỉ
```
`import_points` gọi `find_or_create({ ward_id, line1: p.line1 || '' })` — `line1` **rỗng** khi file import thiếu địa chỉ chi tiết → **cả xã dồn vào MỘT bản ghi địa chỉ**.

→ **KH nào đang dùng chung một `res_address` CÓ toạ độ thì toạ độ đó gần như chắc chắn SAI** (là toạ độ của KH khác trong nhóm).

Việc `31A` đã làm xong: toạ độ mới lưu ở **`rt_customer_ext.lat/lng`** (1-1 mỗi KH); helper `customerCoords()` đọc **ưu tiên ext → fallback `res_address`**; không còn đường nào ghi lat/lng vào `res_address`.

**Vấn đề còn lại:** vì còn fallback, các KH mang toạ độ sai (dùng chung) **vẫn tiếp tục hiển thị toạ độ sai** cho tới khi sale ghé cập nhật. Cần nhìn thấy quy mô + dọn được nhóm đáng tin.

---

## Việc

### 1. Model — `rt.customer.ext.coords_audit()` (quyền `VIEW`, CHỈ ĐỌC)
Trả về báo cáo:
```js
{
  summary: {
    tong_kh,                    // tổng KH
    thieu_toa_do,               // không có ext.lat/lng VÀ không có address.lat/lng
    toa_do_nghi_sai,            // KH chưa có ext coords + address bị DÙNG CHUNG (>1 KH) và address CÓ toạ độ
    toa_do_dang_tin,            // có ext coords (sale/admin đã xác nhận) HOẶC address riêng (không dùng chung) có toạ độ
    da_lay_boi_sale,            // ext.coords_source = 'sale_gps'
  },
  in_route: { /* CÙNG 4 chỉ số trên nhưng CHỈ tính KH đang thuộc tuyến (rt_route_line active) */ },
  shared_groups: [ { address_id, ward, line1, lat, lng, so_kh, customers: [{id, code, name}] } ], // nhóm dùng chung, sắp giảm dần theo so_kh
}
```
- Nhóm `in_route` là con số **quan trọng nhất** — đó là KH sale thực sự đi thăm hằng ngày. Hiển thị nổi bật.
- Truy vấn tham số hoá, KHÔNG nối chuỗi. Cẩn thận hiệu năng (dùng aggregate/EXISTS, tránh N+1).

### 2. Model — `rt.customer.ext.coords_cleanup({ dryRun })` (quyền `MANAGE`)
**Bê nguyên khuôn dry-run của chức năng Import đang có** (xem trước → xác nhận → mới ghi).

Logic dọn:
- **KH có `res_address` RIÊNG (không KH nào khác dùng chung) và address CÓ toạ độ** → **chép toạ độ sang `rt_customer_ext`** với `coords_source = 'address_migrated'`. Toạ độ này đáng tin vì không thể bị KH khác ghi đè.
- **KH nằm trong nhóm DÙNG CHUNG địa chỉ** → **KHÔNG chép gì cả**, để trống toạ độ ext. Kết quả: helper không có ext, fallback về address... 

  ⚠️ **QUAN TRỌNG — phải xử lý cho đúng:** nếu để fallback thì App vẫn hiện toạ độ sai. Vậy cần **đánh dấu KH thuộc nhóm dùng chung là "toạ độ không đáng tin"** để helper **KHÔNG fallback** cho nhóm này → App hiện *"Điểm bán chưa có toạ độ"* → sale biết cần đi lấy.
  - Cách làm: thêm cột `rt_customer_ext.coords_untrusted BOOLEAN default false`; cleanup set `true` cho KH nhóm dùng chung. Sửa `customerCoords()`: nếu `coords_untrusted = true` và **chưa có ext lat/lng** → trả `null` (KHÔNG fallback address).
  - Khi sale/admin cập nhật toạ độ thật (`update_customer_coords` / `set_coords`) → **tự xoá cờ** `coords_untrusted = false`.
- **KHÔNG bao giờ sửa/xoá `res_address`** — chỉ đọc. Dữ liệu địa chỉ để nguyên cho các module khác.
- **Idempotent**: chạy lại lần 2 không nhân đôi, không đảo ngược kết quả.

`dryRun: true` → **KHÔNG ghi gì**, trả:
```js
{ dryRun: true, se_chep_toa_do: N, se_danh_dau_can_lay_lai: M, khong_doi: K, preview: [ ...một số dòng mẫu... ] }
```

### 3. View + menu — trang "Rà soát toạ độ điểm bán"
- View mới `views/coords-audit.pug` + controller + route URL `rt-coords-audit`.
- **Menu**: thêm vào nhóm **Cài đặt** đã có (`rt-settings-group`) trong `modules/route/index.js`:
```js
{ parent: 'rt-settings-group', id: 'rt-coords-audit', url: 'rt-coords-audit', text: 'Rà soát toạ độ điểm bán', p: p.MANAGE },
```
- Nội dung trang:
  - **Thẻ số liệu**: 4 chỉ số toàn hệ thống + 4 chỉ số **"KH trong tuyến"** (nhấn mạnh nhóm này).
  - **Bảng nhóm dùng chung địa chỉ** (address, số KH, danh sách KH) — để biết mức độ nghiêm trọng.
  - **Nút "Xuất Excel"** (tái dùng cơ chế export sẵn có của module) — để gửi báo cáo cho đội sale/lãnh đạo.
  - **Nút "Tách toạ độ về từng điểm bán"** → gọi `coords_cleanup({dryRun:true})` → **modal xem trước** ghi rõ:
    > *"Sẽ chép toạ độ cho **N** điểm bán có địa chỉ riêng (toạ độ đáng tin). Sẽ đánh dấu **M** điểm bán đang dùng chung địa chỉ là chưa có toạ độ — nhóm này cần sale đi lấy lại tại chỗ. KHÔNG có dữ liệu nào bị xoá."*
    
    → bấm **Xác nhận** mới chạy thật. Không xác nhận thì không đụng gì.
  - Sau khi chạy: hiện kết quả + gợi ý *"Xuất danh sách KH cần lấy lại toạ độ"* để giao cho sale.

### 4. Danh sách KH cần lấy lại toạ độ
- `rt.customer.ext.coords_todo()` (quyền `VIEW`) → KH **trong tuyến** đang thiếu/không đáng tin toạ độ, kèm **tuyến + nhân viên phụ trách** → sale nào phải đi lấy KH nào. Xuất Excel được.

---

## Test + DoD
- Test `coords_audit`: phân loại đúng 4 nhóm; `in_route` chỉ đếm KH có `rt_route_line` active; nhóm dùng chung gom đúng.
- Test `coords_cleanup`: `dryRun` **KHÔNG ghi gì**; chạy thật → KH địa chỉ riêng có toạ độ → ext có toạ độ (`coords_source='address_migrated'`); KH nhóm dùng chung → `coords_untrusted=true`, **KHÔNG có toạ độ ext**; **`res_address` KHÔNG bị sửa/xoá**; chạy lại lần 2 → idempotent.
- Test `customerCoords`: `coords_untrusted=true` + chưa có ext coords → trả **null** (KHÔNG fallback address); có ext coords → dùng ext (bất kể cờ).
- Test: sale cập nhật toạ độ (`update_customer_coords`) → **cờ `coords_untrusted` tự về false**.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- `npm run dev` kiểm tay: menu **Cài đặt → Rà soát toạ độ điểm bán** mở được; số liệu hiện ra; bấm "Tách toạ độ" → **modal xem trước** đúng số; xác nhận → chạy; xuất Excel được.
- Commit tách: `feat(route): báo cáo rà soát toạ độ điểm bán (Cài đặt)`, `feat(route): dọn toạ độ dùng chung (dry-run + xác nhận)`, `feat(route): danh sách KH cần lấy lại toạ độ + xuất Excel`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **xác nhận `res_address` KHÔNG bị ghi/xoá ở bất kỳ đâu** trong việc này.

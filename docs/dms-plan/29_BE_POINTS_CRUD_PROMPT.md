# Prompt — Agent BACKEND (lilog1-prod): Quản lý điểm bán — Thêm lẻ · Ngừng hoạt động · Gỡ hàng loạt · Vá import

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. BE web admin — KHÔNG đụng code App.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Làm 4 phần cho màn **Quản lý điểm bán** (`views/points.pug` + `models/rt.customer.ext.js`) và **Điểm bán trong tuyến** (`views/route-line.pug`). Bám code sẵn có, tái dùng tối đa.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — có thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/points-crud` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

## Kết quả rà soát (đã xác minh trong code — KHÔNG cần rà lại)
- `route-line.pug`: có Thêm / Sửa / **"Bỏ khỏi tuyến" (từng dòng)** / Import. **Thiếu: gỡ HÀNG LOẠT.**
- `points.pug`: có **Sửa** (`save_full`) + **Import Excel**. **Thiếu: Thêm lẻ, Ngừng hoạt động.**
- `save_full()` bắt buộc có `customer` id → chỉ sửa, không tạo mới được.
- `import_lines` (controller): OK — có dry-run, resolve tuyến, chặn trùng KH trong tuyến.
- **`import_points` có 2 LỖ HỔNG** (xem PHẦN 4).

## Quyết định đã chốt (user) — TUÂN THỦ TUYỆT ĐỐI
| # | Điểm | Chốt |
|---|---|---|
| a | Xóa KH | **CHỈ "Ngừng hoạt động" (soft)**. **TUYỆT ĐỐI KHÔNG làm xóa cứng** khách hàng — kể cả KH "sạch"/import nhầm. `wh.customer` bị 15+ bảng tham chiếu (công nợ, đơn, loyalty, RFM, báo cáo, check-in, tuyến) → xóa cứng = vỡ kế toán/lịch sử. |
| b | KH ngừng hoạt động | **TỰ GỠ KHỎI TUYẾN** (biến mất khỏi App) |
| c | Thêm điểm bán | **BẮT BUỘC `ward_id`** (phường/xã) — nhất quán core `res.address` |
| d | Gỡ KH khỏi tuyến hàng loạt | **Checkbox chọn nhiều dòng** (KHÔNG làm "hoàn tác theo lô import") |

---

## PHẦN 1 — Thêm điểm bán lẻ: `rt.customer.ext.create_full(arg)` (quyền `MANAGE`)
- **TÁI DÙNG logic đã có** ở `bt.saleman.create_customer` (App F4) — đừng viết lại:
  - Bắt buộc `name`, `contact_number`, **`ward_id`**; thiếu → lỗi rõ ràng tiếng Việt.
  - **Chặn trùng SĐT** → `Số điện thoại đã tồn tại ở KH: <code> - <name>`.
  - Dựng địa chỉ: `res.address.find_or_create({ ward_id, line1 })`; **lat/lng ghi trên `res.address`** (ưu tiên toạ độ gửi lên, fallback geocode Goong; lỗi geocode KHÔNG chặn tạo KH).
  - Ghi `wh.customer` (trường chung) + tạo `rt_customer_ext` (`status='active'`).
- Tách trường bằng **`splitCustomerFields()`** như `save_full`.
- View `points.pug`: nút **"Thêm điểm bán"** (cạnh Import) → modal: Tên, SĐT, **Phường/Xã (bắt buộc)**, Địa chỉ, Nhóm KH, Loại KH, Khu vực, Người liên hệ/Chức vụ, Ghi chú.

## PHẦN 2 — Ngừng hoạt động: `rt.customer.ext.set_status(arg)` (quyền `MANAGE`)
- `set_status({ customer, status })`, `status ∈ 'active' | 'inactive'` → ghi `rt_customer_ext.status`.
- **Khi `inactive` → TỰ GỠ KHỎI TUYẾN**: set **`rt_route_line.active = false`** cho mọi dòng tuyến của KH.
  - ⚠️ Dùng **cờ `active=false`**, **KHÔNG xóa cứng** dòng tuyến. `today_route` (đọc thẳng rt.*) đã lọc `active=true` → KH biến khỏi App ngay.
  - Kiểm luồng `rt.mobile.sync_delta` có đẩy được `active=false` xuống App offline không; nếu App chỉ gỡ điểm qua **tombstone** → xử lý cho đúng và **ghi rõ trong tóm tắt**.
- **Khi `active` trở lại**: **KHÔNG tự bật lại** dòng tuyến cũ (tránh KH bất ngờ hiện lại trong tuyến của sale). Admin gán lại thủ công — ghi chú rõ trên UI.
- `sys_log` ghi hành động ngừng/kích hoạt.
- View `points.pug`: cột **Trạng thái** + **bộ lọc** (Tất cả / Đang hoạt động / Ngừng hoạt động), **mặc định chỉ hiện đang hoạt động**. Trong panel chi tiết: nút **"Ngừng hoạt động"** (hộp xác nhận nêu rõ *"KH sẽ bị gỡ khỏi tất cả tuyến và biến mất khỏi App. Lịch sử/đơn/công nợ giữ nguyên."*) + nút **"Kích hoạt lại"** khi inactive (chú thích: *không tự gán lại tuyến*).
- `points(arg)` nhận thêm `arg.status ∈ all|active|inactive`, mặc định `active`.
- **KHÔNG thêm nút "Xóa"** ở bất kỳ đâu.

## PHẦN 3 — Gỡ điểm bán khỏi tuyến HÀNG LOẠT (`route-line.pug`)
- Thêm **checkbox chọn nhiều dòng** + checkbox **"chọn tất cả"** ở header bảng.
- Nút **"Bỏ N điểm bán khỏi tuyến"** (chỉ bật khi có dòng được chọn) → hộp xác nhận nêu rõ số lượng + *"Điểm bán và tuyến vẫn giữ nguyên, chỉ gỡ khỏi tuyến."*
- Gọi `common-model-delete` với **mảng ids** (cơ chế xóa hiện tại đã hỗ trợ mảng — xem `removeLine`). Giữ nguyên tombstone để App tự gỡ khi đồng bộ.
- Giữ nguyên nút "Bỏ khỏi tuyến" từng dòng đã có.
- **KHÔNG** làm "hoàn tác theo lô import".

## PHẦN 4 — Vá 2 lỗ hổng của `import_points` (rt.customer.ext)
> Import hiện chỉ kiểm trùng **Mã KH**, và **KHÔNG lấy toạ độ**. Lỗ hổng #2 đang gây bug thật: KH import xong **không có lat/lng** → màn check-in App hiện *"Trong bán kính · Không xác định"*, và nếu bật lại geofence thật thì các KH này **lọt lưới** (luôn được cho qua).

### 4.1 Chặn trùng SĐT khi import
- Trước khi tạo, kiểm trùng **`contact_number`** trên `wh.customer` (giống `save_full` / `create_customer`).
- Trùng → **KHÔNG tạo**, đánh dấu dòng đó `status: 'skip'` (dryRun) / thêm vào `errors` (thật), message: `Trùng SĐT với KH: <code> - <name>`.
- Bổ sung vào `summary` của dry-run: số dòng trùng SĐT.

### 4.2 Gắn toạ độ khi import (geocode)
- Sau khi dựng `res.address`, **geocode để lấy lat/lng** — tái dùng đúng cơ chế geocode Goong đã có (xem `_resolve_customer_coords` trong `bt.saleman.js`, dùng `goong.api_key` server-side).
- Ưu tiên: (1) lat/lng có sẵn trong file Excel nếu có cột; (2) geocode từ địa chỉ; (3) không được → để trống, **KHÔNG chặn import**.
- **Đếm và báo cáo**: thêm `missing_coords` vào kết quả import + dry-run summary → admin biết ngay bao nhiêu KH thiếu toạ độ.
- ⚠ Geocode tốn quota + chậm: **giới hạn tốc độ** (throttle) và geocode **chỉ ở lần ghi thật** (KHÔNG geocode khi `dryRun`).

### 4.3 (Kèm theo) Method rà toạ độ thiếu
- Thêm `rt.customer.ext.missing_coords()` (quyền `VIEW`) → trả danh sách/số lượng điểm bán **chưa có lat/lng** (join `res.address`), để admin biết quy mô và xử lý dần.
- View `points.pug`: thêm bộ lọc/chỉ báo **"Chưa có toạ độ"**.

---

## Test + DoD
- Test PHẦN 1: `create_full` thiếu `ward_id`/SĐT → lỗi rõ; trùng SĐT → chặn; tạo OK → có `wh.customer` + `rt_customer_ext(active)` + `res.address`.
- Test PHẦN 2: `set_status(inactive)` → status inactive **và mọi `rt_route_line` của KH `active=false`**; `today_route` không còn KH đó; `set_status(active)` → line **KHÔNG tự bật lại**. `points({status})` lọc đúng, mặc định chỉ trả active.
- Test PHẦN 3: xóa nhiều ids cùng lúc → gỡ đúng số dòng, tuyến/KH còn nguyên.
- Test PHẦN 4: import có SĐT trùng → skip + message đúng; import geocode được → có lat/lng; geocode lỗi → vẫn tạo KH, đếm vào `missing_coords`; dryRun **KHÔNG** gọi geocode.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- `npm run dev` kiểm tay: thêm điểm bán lẻ; ngừng hoạt động → biến khỏi danh sách + gỡ khỏi tuyến; chọn nhiều dòng tuyến → bỏ hàng loạt; import file có SĐT trùng → bị chặn; import xong KH **có toạ độ**.
- Commit tách theo phần. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + kết quả test/lint + **xác nhận KHÔNG thêm đường xóa cứng KH nào** + báo số `missing_coords` nếu chạy thử import.

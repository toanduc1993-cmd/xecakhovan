# Prompt — Agent BACKEND (lilog1-prod): Toạ độ điểm bán về `rt_customer_ext` + endpoint sale cập nhật toạ độ

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **BẮT BUỘC làm TRƯỚC** prompt App `31B` (App phụ thuộc endpoint này).

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Việc: **đưa toạ độ điểm bán về bảng riêng của từng KH** và **mở endpoint cho sale cập nhật toạ độ tại điểm bán**.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — có thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/customer-coords` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## ⚠️ VẤN ĐỀ GỐC (đã xác minh trong code — đọc kỹ trước khi làm)

Toạ độ điểm bán hiện lưu ở **`res_address.lat/lng`**. Nhưng `res.address.find_or_create()` **TÁI SỬ DỤNG** bản ghi địa chỉ có sẵn:
```js
let ad = await this.first([['ward_id','=',addr.ward_id], ['line1','IEQ',addr.line1]]);
if (ad) return ad;   // ← DÙNG CHUNG bản ghi địa chỉ
```
→ **Nhiều KH cùng phường/xã + cùng `line1` DÙNG CHUNG MỘT bản ghi `res_address`.** Mà `import_points` gọi `find_or_create({ ward_id, line1: p.line1 || '' })` — `line1` **rỗng** khi file import không có địa chỉ chi tiết → **cả xã dồn vào một bản ghi địa chỉ**.

**Hệ quả nghiêm trọng:** ghi lat/lng vào `res_address` cho 1 KH sẽ **ghi đè toạ độ của MỌI KH dùng chung địa chỉ đó**.

**`bt.saleman.create_customer` HIỆN ĐANG LÀM ĐÚNG ĐIỀU NÀY** (`Address.write({ id: addr.id, lat, lng })`) → đây là **nguồn phá dữ liệu đang chạy**. Phải chặn lại trong việc này.

**Nguyên tắc nền:** *toạ độ CỬA HÀNG ≠ toạ độ ĐỊA CHỈ HÀNH CHÍNH.* Một địa chỉ hành chính chứa được nhiều cửa hàng → toạ độ phải thuộc về **từng điểm bán**, không thuộc bản ghi địa chỉ dùng chung.

## Quyết định đã chốt (user) — TUÂN THỦ TUYỆT ĐỐI
| # | Điểm | Chốt |
|---|---|---|
| 1 | Nơi lưu toạ độ | **`rt_customer_ext`** (1-1 với KH). Đọc: **ưu tiên ext → fallback `res_address`** (dữ liệu cũ vẫn dùng được). **KHÔNG đụng core `res.address`.** |
| 2 | Sale cập nhật toạ độ | **GHI THẲNG + GUARD CHẶT** (không qua duyệt). Toạ độ GPS là dữ kiện khách quan, ASM không thẩm định được. |

---

## Việc

### BE-1 · Migration `rt_customer_ext` — thêm cột toạ độ
```js
lat:                { datatype: DATATYPES.FLOAT,       label: 'Vĩ độ' },
lng:                { datatype: DATATYPES.FLOAT,       label: 'Kinh độ' },
coords_accuracy_m:  { datatype: DATATYPES.FLOAT,       label: 'Độ chính xác GPS (m)' },
coords_updated_at:  { datatype: DATATYPES.TIMESTAMPTZ, label: 'Cập nhật toạ độ lúc' },
coords_updated_by:  { datatype: DATATYPES.INTEGER,     label: 'Người cập nhật toạ độ', relationship: { model: 'user' } },
coords_source:      { datatype: DATATYPES.SHORT_STRING, label: 'Nguồn toạ độ' }, // 'sale_gps' | 'geocode' | 'admin' | 'import'
```

### BE-2 · Helper đọc toạ độ DÙNG CHUNG — `lib/points.js`
- Viết **một helper duy nhất** `customerCoords(custRow, extRow)` → `{ lat, lng, source }`: **ưu tiên `rt_customer_ext.lat/lng`**, không có thì **fallback `res_address.lat/lng`**.
- **Rà và thay TẤT CẢ chỗ đang đọc toạ độ KH** để dùng helper này — tối thiểu: `bt.saleman.today_route`, `rt.mobile.customer_360`, `rt.mobile.sync_bootstrap/sync_delta` (customers), `rt.customer.ext.points/detail`, `rt.route._line_points` (bản đồ tuyến + `route_directions` + `optimize`), các màn bản đồ/dashboard.
- ⚠ Sót chỗ nào là chỗ đó vẫn hiện toạ độ cũ/sai → **liệt kê đầy đủ các chỗ đã sửa trong phần tóm tắt cuối**.

### BE-3 · CHẶN nguồn phá dữ liệu đang chạy
- `bt.saleman.create_customer`: **BỎ** `Address.write({ id: addr.id, lat, lng })`. Thay bằng ghi toạ độ vào **`rt_customer_ext`** (`coords_source = 'sale_gps'`).
- `rt.customer.ext.create_full` (nếu đã có từ prompt 29): toạ độ cũng ghi vào ext, **KHÔNG** ghi vào `res_address`.
- Geocode khi import (prompt 29 phần 4.2): ghi vào **ext** (`coords_source = 'geocode'`), KHÔNG ghi `res_address`.
- **Từ nay KHÔNG có đường nào ghi lat/lng vào `res_address` nữa.** Xác nhận điều này trong tóm tắt.

### BE-4 · Endpoint sale cập nhật toạ độ — `rt.mobile.update_customer_coords` (quyền `MOBILE`)
Body: `{ customer, lat, lng, accuracy_m, is_mock?, confirm?, client_uuid }`

**Guard — kiểm theo thứ tự, sai cái nào trả lỗi rõ ràng tiếng Việt:**
1. **KH thuộc tuyến của sale** — tái dùng đúng cách kiểm của `rt.mobile.customer_request_edit` (đã có). Không thuộc → `Khách hàng không thuộc tuyến của bạn`.
2. **Chứng minh CÓ MẶT**: sale phải **đã check-in tại chính KH đó** (phiên viếng thăm hôm nay, `rt.visit`/`bt_saleman_checkin`). Chưa check-in → `Cần check-in tại điểm bán trước khi cập nhật toạ độ`.
3. **Độ chính xác GPS**: `accuracy_m` ≤ ngưỡng (mặc định **50 m**, đọc từ `res.setting` key `route.coords_max_accuracy_m` để admin chỉnh được). Kém hơn → `GPS chưa đủ chính xác (±{accuracy}m) — đứng yên vài giây rồi thử lại`.
4. **Chặn mock location**: `is_mock === true` → từ chối.
5. **Cảnh báo lệch lớn**: nếu có toạ độ cũ và toạ độ mới **lệch > ngưỡng** (mặc định **5 km**, key `route.coords_warn_distance_m`) mà **`confirm !== true`** → **KHÔNG ghi**, trả `{ ok: false, need_confirm: true, distance_from_old_m }` để App hiện hộp xác nhận. Gửi lại kèm `confirm: true` → ghi.

**Khi ghi:**
- Ghi `rt_customer_ext`: `lat`, `lng`, `coords_accuracy_m`, `coords_updated_at = now`, `coords_updated_by = this.user.id`, `coords_source = 'sale_gps'`.
- **`sys_log`** ghi rõ **cũ → mới** (lat/lng trước và sau) + ai + khi nào → tra ngược được khi nghi ngờ.
- **Idempotent theo `client_uuid`** (App có outbox offline — gửi lại KHÔNG được ghi 2 lần).
- Trả `{ ok: true, lat, lng, distance_from_old_m }`.

### BE-5 · Web admin — xem/sửa toạ độ ở panel điểm bán
- Panel chi tiết điểm bán (`points.pug`): hiện **toạ độ hiện tại + nguồn + ai cập nhật + khi nào**; cho admin **sửa tay** lat/lng (`coords_source='admin'`).
- Bộ lọc **"Chưa có toạ độ"** trong danh sách điểm bán (nếu prompt 29 chưa làm).

---

## Test + DoD
- Test `customerCoords`: có ext → dùng ext; không có ext → fallback res_address; không có gì → null.
- Test `update_customer_coords`: KH ngoài tuyến → chặn; chưa check-in → chặn; `accuracy_m` vượt ngưỡng → chặn; `is_mock` → chặn; lệch > 5km không `confirm` → `need_confirm: true` **và KHÔNG ghi**; gửi lại `confirm:true` → ghi + `sys_log` có cũ→mới; gửi lại cùng `client_uuid` → **không ghi trùng**.
- Test `create_customer`: **KHÔNG còn ghi lat/lng vào `res_address`**; toạ độ nằm ở `rt_customer_ext`.
- Regression: `today_route`/`customer_360`/bản đồ tuyến đọc đúng toạ độ (ext ưu tiên, fallback address).
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit tách: `feat(route): toạ độ điểm bán về rt_customer_ext (+helper đọc)`, `fix(saleman): ngừng ghi lat/lng vào res_address dùng chung`, `feat(route): endpoint sale cập nhật toạ độ điểm bán (guard + audit)`, `feat(route): xem/sửa toạ độ ở panel điểm bán`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **liệt kê ĐẦY ĐỦ các chỗ đã chuyển sang đọc toạ độ qua helper** + **xác nhận không còn đường nào ghi lat/lng vào `res_address`** + **nêu rõ tên endpoint + tham số** để agent App nối đúng.

# [App Đi tuyến] Cập nhật tạo Khách hàng mới — bắt buộc `ward_id` (địa chỉ hành chính)

> Gửi: team App (CVKD). Nguồn: realign `wh_customer` theo TechLead (BE đã đổi, nhánh DMS/dev).
> Phạm vi: **màn "Tạo điểm bán mới"** trên App đi tuyến (F4). Ưu tiên: cao — sau khi BE deploy, tạo KH **thiếu `ward_id` sẽ lỗi**.

---

## 1. Vì sao đổi

Trước đây App gửi địa chỉ thô (`address_raw`) + toạ độ GPS, BE lưu thẳng `lat/lng` + `nhom_member` lên bản ghi khách hàng. TechLead yêu cầu chuẩn hoá:

- **Toạ độ** thuộc về **địa chỉ** (`res.address`), không gắn trực tiếp lên khách hàng → KH mới **phải có địa chỉ hành chính chuẩn** (tỉnh/xã) để dựng `res.address`.
- **Nhóm thành viên** quản lý ở danh mục nhóm (`sale_customer_group`) → **bỏ** `nhom_member` / `member_sub_type` khi tạo KH.

Hệ quả cho App: khi tạo KH mới phải **chọn Phường/Xã** và gửi **`ward_id`** lên BE.

---

## 2. Thay đổi BE đã làm (để App đối chiếu)

`bt.saleman.create_customer` nay:
- **Bắt buộc** `ward_id`. Thiếu → trả lỗi `Thiếu phường/xã (ward_id) — theo core, KH phải gắn địa chỉ hành chính`.
- Tự dựng/khớp `res.address` từ `ward_id` (tự suy Tỉnh/Huyện theo cây danh mục), **lưu `lat/lng` lên địa chỉ**, gắn `customer.address`.
- **Không còn nhận** `nhom_member`, `member_sub_type` (có gửi cũng bị bỏ qua).

---

## 3. Việc App cần làm

### 3.1 Lấy `ward_id` từ danh mục `res.address.entity`
- Danh mục địa chỉ hành chính ở model **`res.address.entity`** (đã whitelist cho App). Mỗi entity: `{ id, name, prefix, parent }` — `parent` trỏ tới entity cha (Xã.parent = Tỉnh). Từ 01/07/2025 VN bỏ cấp Huyện → cây **Tỉnh → Xã** (2 cấp).
- `ward_id` cần gửi `create_customer` = `id` của entity **Phường/Xã** người dùng chọn.

**Cách 1 — Tìm theo tên (khuyến nghị, đơn giản & an toàn):** cho người dùng gõ tên xã, gọi search có `q` (`_query_search_fields = ['name']`):
```json
POST /api/v1/execute
{ "model": "res.address.entity", "method": "list",
  "args": [ [], { "q": "Lâm Thao", "limit": 30 } ] }
```
→ trả `[{ id, name }]`; người dùng chọn 1 dòng → lấy `id` làm `ward_id`.

**Cách 2 — Cascade Tỉnh → Xã (nếu muốn 2 ô chọn):** lọc xã theo tỉnh đã chọn bằng `parent`:
```json
POST /api/v1/execute
{ "model": "res.address.entity", "method": "search",
  "args": [ [["parent", "=", <province_id>]], { "limit": 1000, "orderBy": "name ASC" } ] }
```
> ⚠ **Cần BE xác nhận** truy vấn lấy danh sách **Tỉnh** (giá trị `parent` của cấp tỉnh) trước khi dùng cách 2 — sẽ bổ sung ví dụ chính xác. Trước mắt dùng **Cách 1** là chạy được ngay.

### 3.2 Đổi request `create_customer`
Giữ nguyên endpoint/luồng hiện tại, **thêm `ward_id`**, **bỏ** `nhom_member`/`member_sub_type`:

```json
POST /api/v1/execute
{
  "model": "bt.saleman",
  "method": "create_customer",
  "args": [{
    "name": "Tạp hoá Minh Hiền",
    "contact_number": "0979578211",
    "ward_id": 4567,                 // BẮT BUỘC — id Phường/Xã từ res.address.entity
    "address_raw": "Số 5, Mạn Lạn",  // địa chỉ thô (số nhà/đường) → lưu vào line1 của địa chỉ
    "lat": 21.345678,                // toạ độ GPS (nếu có) — sẽ lưu LÊN địa chỉ
    "lng": 105.234567,
    "notes": "ghi chú (tuỳ chọn)"
  }]
}
```

> Có thể gọi dạng path: `POST /api/v1/bt-saleman/create_customer` với body `{ "args": [ { ... } ] }` (model dùng dấu `-` thay `.`).

**Trường:**
| Field | Bắt buộc | Ghi chú |
|---|---|---|
| `name` | ✅ | Tên cửa hàng |
| `contact_number` | ✅ | SĐT — BE chặn trùng |
| **`ward_id`** | ✅ **(MỚI)** | id Phường/Xã (`res.address.entity`) |
| `address_raw` | nên có | Địa chỉ thô (số nhà/đường) → `line1` |
| `lat`, `lng` | tuỳ chọn | GPS; thiếu thì BE tự geocode từ `address_raw` |
| `notes` | tuỳ chọn | |
| ~~`nhom_member`~~ | ❌ bỏ | Quản lý ở danh mục nhóm KH |
| ~~`member_sub_type`~~ | ❌ bỏ | |

**Response (không đổi):**
```json
{ "id": 1850, "code": "KH001850", "name": "Tạp hoá Minh Hiền", "lat": 21.345678, "lng": 105.234567 }
```

### 3.3 Xử lý lỗi
- Thiếu `ward_id` → `400`, message: *"Thiếu phường/xã (ward_id) — theo core, KH phải gắn địa chỉ hành chính"*. App nên **chặn nút Lưu** đến khi chọn xong Phường/Xã (validate phía App).
- Trùng SĐT → message *"Số điện thoại đã tồn tại ở KH: …"*.
- Thiếu tên/SĐT → *"Thiếu tên cửa hàng"* / *"Thiếu số điện thoại"*.

---

## 4. Gợi ý UX
- Ô **Phường/Xã** cho phép **tìm kiếm theo tên** (danh sách xã cả nước rất lớn → nên lọc theo Tỉnh trước, hoặc search `q`).
- Vẫn lấy **GPS hiện tại** của CVKD khi đứng tại điểm bán và gửi `lat/lng` (chính xác hơn geocode).
- Có thể cache danh mục Tỉnh (ít thay đổi) ở App; danh mục Xã tải theo Tỉnh.

## 5. Tương thích / lưu ý
- KH cũ (tạo trước thay đổi) không bị ảnh hưởng; chỉ **tạo mới** mới cần `ward_id`.
- Sau khi App cập nhật, có thể bỏ gửi `nhom_member`/`member_sub_type` (BE đã bỏ qua).
- Cần BE deploy bản realign (nhánh dev/DMS) trước hoặc đồng thời với App để khớp hợp đồng.

---
*Liên hệ BE Đi tuyến nếu cần bổ sung endpoint danh mục Tỉnh/Xã tối ưu cho App (vd trả sẵn cây 2 cấp).*

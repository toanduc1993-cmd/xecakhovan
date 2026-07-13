# Prompt gửi App — Lọc Khách hàng theo PHÂN KHÚC N1–N4 + Khác

> Repo App: **btnet-saleman** (Flutter). Từ: BE lilog1. Trạng thái BE: **đã xong + test, đã lên dev (lab) + DMS_Update (chờ prod)**.
> Thay thế cách lọc nhóm cũ (chip hardcode N3 GT/N4/Rượu theo `nhom_member`/`member_sub_type` — đã bỏ).

---

## 0. Tóm tắt 1 dòng
Màn **Danh sách khách hàng** đổi sang **5 chip cố định: N1, N2, N3, N4, Khác**. App lấy chip từ BE và
lọc bằng tham số `segment`. Việc gom nhóm thực vào N1–N4 do **admin cấu hình trên web**, App không cần biết chi tiết.

## 1. Bối cảnh (vì sao đổi)
- `nhom_member`/`member_sub_type` đã bị bỏ (realign) → 2 cột rỗng → chip cũ vô tác dụng.
- Nhóm thực `sale_customer_group` có ~115 nhóm lộn xộn (kênh, NPP, bưu điện tỉnh...) → không thể đổ hết làm chip.
- → BE gom về **4 rổ phân khúc N1–N4** (admin map) + **Khác** (KH ngoài N1–N4). App chỉ hiển thị 5 chip này.

## 2. Hợp đồng API (App cần làm theo đúng phần `method` + `args`)

> Transport giữ nguyên cái App đang dùng. Bên dưới minh hoạ theo `/system/model/execute` (body `{model, method, args}`),
> với `args = [domains, opts]`.

### 2.1. Lấy danh mục chip (render chip động)
```jsonc
POST /system/model/execute
{ "model": "bt.saleman", "method": "customer_groups", "args": [ {} ] }
```
Trả về **luôn 5 chip cố định**:
```json
[
  {"id":"N1","code":"N1","name":"N1"},
  {"id":"N2","code":"N2","name":"N2"},
  {"id":"N3","code":"N3","name":"N3"},
  {"id":"N4","code":"N4","name":"N4"},
  {"id":"KHAC","code":"KHAC","name":"Khác"}
]
```
→ App render chip theo `name`; khi chọn chip dùng `id` của nó để lọc.

### 2.2. Lọc danh sách KH theo chip → tham số `opts.segment`
```jsonc
POST /system/model/execute
{ "model": "bt.saleman", "method": "customers",
  "args": [ [], { "segment": "N1", "limit": 50 } ] }
```
- `segment` ∈ `"N1" | "N2" | "N3" | "N4" | "KHAC"`.
- **N1–N4**: trả KH thuộc **bất kỳ** nhóm thực nào admin đã gom vào rổ đó.
- **KHAC**: trả KH **không** thuộc nhóm nào của N1–N4.
- **Bỏ `segment`** (hoặc chip "Tất cả"): trả toàn bộ như cũ.
- Dùng kèm `q` (tìm kiếm) và phân trang `limit/offset` như bình thường — AND với nhau.

### 2.3. Mỗi KH trong response vẫn có nhóm thực để hiển thị chi tiết
Mỗi phần tử `customers` có thêm:
- `groups`: `["Kênh truyền thống", "GT - Tiệm tạp hóa", ...]` — tên nhóm thực (như cũ).
- `group_list`: `[{ "id": 5, "name": "GT - Tiệm tạp hóa" }, ...]` — kèm id (mới).
(Không bắt buộc dùng; chỉ để hiển thị nhãn nhóm trên thẻ KH nếu muốn.)

## 3. App cần làm
1. **Bỏ** chip hardcode `N3 GT / N4 / Rượu` và mọi domain lọc theo `nhom_member` / `member_sub_type`.
2. Gọi `customer_groups` → render **5 chip động** (N1–N4 + Khác) + chip "Tất cả".
3. Chọn chip → gọi `customers` với `opts.segment = <id chip>` (riêng "Tất cả" thì không truyền `segment`).
4. (Tuỳ chọn) hiển thị nhãn nhóm thực trên thẻ KH từ `group_list`/`groups`.

## 4. Tương thích
- Request `customers` **giữ nguyên cấu trúc** `[domains, opts]` — chỉ THÊM key `opts.segment`.
- Response `customers` **giữ nguyên** — chỉ THÊM `group_list` mỗi KH; `groups` không đổi.
- Không phá gì cũ; App migrate dần được.

## 5. Lưu ý vận hành
- BE map nhóm→N1–N4 ở **Web admin → Cài đặt → Phân khúc khách hàng**. **Trước khi admin cấu hình**,
  N1–N4 sẽ rỗng và **mọi KH nằm ở "Khác"** — đây là đúng, không phải bug. Khi test nhớ cấu hình trước.

## 6. Lệnh kiểm chứng nhanh (sau khi BE deploy lên lab + admin đã cấu hình)
```bash
BASE='http://lilog1.lab.liberico.com.vn/system'
CJ=/tmp/cj.txt
curl -s -c "$CJ" "$BASE/login?noredirect=true" \
  --data-urlencode 'username=<user>' --data-urlencode 'password=<pass>' >/dev/null

# 5 chip
curl -s -b "$CJ" -H 'Content-Type: application/json' -X POST "$BASE/model/execute" \
  -d '{"model":"bt.saleman","method":"customer_groups","args":[{}]}'

# KH thuộc phân khúc N1
curl -s -b "$CJ" -H 'Content-Type: application/json' -X POST "$BASE/model/execute" \
  -d '{"model":"bt.saleman","method":"customers","args":[[],{"segment":"N1","limit":20}]}'

# KH thuộc "Khác"
curl -s -b "$CJ" -H 'Content-Type: application/json' -X POST "$BASE/model/execute" \
  -d '{"model":"bt.saleman","method":"customers","args":[[],{"segment":"KHAC","limit":20}]}'
```
Kỳ vọng: `customer_groups` trả đúng 5 chip; `customers(segment=N1)` chỉ ra KH thuộc các nhóm đã gom vào N1;
`segment=KHAC` ra KH ngoài N1–N4.

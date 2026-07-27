# BE trả lời — Nguồn & cách lọc "Nhóm khách hàng" cho App Đi tuyến

> Trả lời file `29_APP_CUSTOMER_GROUP_FILTER_CONFIRM.md` (repo App: btnet-saleman / Flutter).
> BE: lilog1 · Ngày: 26/06/2026 · Trạng thái: **ĐÃ implement + unit test 14 pass + verify lab**.
> Branch: `app/customer-group-filter` (từ prod). Đã đưa lên **dev** (lab test) + **DMS_Update** (PR prod).

---

## 0. Chốt 1 dòng
Đúng như App nghi ngờ: realign (doc 24) đã **bỏ `nhom_member`/`member_sub_type`** → 2 cột rỗng dần.
Nguồn nhóm chuẩn là **`sale_customer_group`** (chính là field `groups` App đang hiển thị).
BE đã thêm **param lọc `group_id`** + **`group_list` (id+tên)** + **method danh mục `customer_groups`**.

---

## A. Số phận `nhom_member` / `member_sub_type` → **BỎ HẲN**
- Realign đã ngừng set khi tạo KH → 2 cột rỗng, **KHÔNG đổ lại**.
- `bt.saleman/customers` không còn đọc 2 cột này.
- **App: bỏ chip hardcode `N3 GT / N4 / Rượu` + ngừng lọc theo `nhom_member`/`member_sub_type`.**

## B. Nguồn nhóm chuẩn = `sale_customer_group`
- `groups` được dựng từ bảng nối **`sale_customer_group_member`** → **`sale_customer_group`** (lấy `name`).
- `customers` nay trả **cả 2** (tương thích ngược):
  - `groups`: `["Nhóm Tổng", "GT - Tiệm tạp hóa", ...]` — **mảng TÊN** (như cũ, không đổi).
  - `group_list`: `[{ "id": 5, "name": "GT - Tiệm tạp hóa" }, ...]` — **MỚI**, có id để lọc/render chính xác.

## ⭐ CẬP NHẬT (mô hình PHÂN KHÚC N1–N4) — dùng cái này cho chip
Thay vì đổ nhóm thực, App hiển thị **5 chip cố định: N1, N2, N3, N4, Khác**. Admin gom các nhóm
thực (sale_customer_group) vào 4 rổ ở màn **Web admin → Cài đặt → Phân khúc khách hàng**. "Khác" =
KH không thuộc nhóm nào của N1–N4.

**D-mới. Danh mục chip:**
```jsonc
{ "model": "bt.saleman", "method": "customer_groups", "args": [ {} ] }
// → luôn 5 chip cố định:
[ {"id":"N1","code":"N1","name":"N1"}, {"id":"N2",...}, {"id":"N3",...}, {"id":"N4",...},
  {"id":"KHAC","code":"KHAC","name":"Khác"} ]
```
**C-mới. Lọc theo chip:** truyền `opts.segment` = `"N1"|"N2"|"N3"|"N4"|"KHAC"`:
```jsonc
{ "model": "bt.saleman", "method": "customers", "args": [ [], {"segment":"N1","limit":50} ] }
```
→ N1–N4: KH thuộc bất kỳ nhóm nào trong rổ đó. KHAC: KH ngoài N1–N4. Bỏ `segment` → tất cả.

> App chỉ cần: gọi `customer_groups` (5 chip) → chọn chip nào thì gọi `customers` với `segment` = `id` chip đó.
> `group_list` mỗi KH vẫn có (để hiển thị nhóm thực chi tiết nếu cần).

---
### (Tham khảo) C-cũ. Lọc theo 1 nhóm thực trực tiếp → `group_id` (vẫn dùng được)
Truyền `group_id` trong `opts` (phần tử thứ 2 của `args`). BE tự dựng join + domain nội bộ:
```jsonc
// args = [ domains, opts ]
{
  "model": "bt.saleman",
  "method": "customers",
  "args": [ [], { "group_id": 5, "limit": 50 } ]
}
```
→ trả về **chỉ các KH thuộc nhóm id=5**, mỗi KH kèm `groups` + `group_list` + `tier`.
- Bỏ `group_id` (hoặc = 0) → trả tất cả (như cũ).
- Vẫn dùng được chung với `q` (tìm kiếm) và `domains` khác — AND với nhau.
- ⚠️ App **không cần** tự thêm `joins`/`domains` nhóm nữa (BE lo). Tránh được lỗi trùng alias khi
  CVKD có "nhóm riêng" cấu hình sẵn — BE tự AND 2 nhóm bằng alias riêng.

## D. Danh mục nhóm cho chip ĐỘNG → method `customer_groups`
⚠️ Lưu ý quan trọng: `sale_customer_group` là **rổ trộn ~115 nhóm** (kênh GT/MT/KA/NB, sỉ BTNET,
~60 "BĐT tỉnh", NPP con, nhóm vùng...) và **không có cột type/parent**. Nên `customer_groups`
**KHÔNG đổ hết** — chỉ trả các nhóm **PHÂN KHÚC** theo danh sách code cấu hình.
```jsonc
{ "model": "bt.saleman", "method": "customer_groups", "args": [ {} ] }
```
Trả về (mặc định — kênh cấp 1 + loại sỉ):
```json
[
  { "id": 1, "code": "GT",          "name": "Kênh truyền thống" },
  { "id": 2, "code": "MT",          "name": "Kênh siêu thị" },
  { "id": 3, "code": "KA",          "name": "Key Account" },
  { "id": 4, "code": "NB",          "name": "Kênh nội bộ" },
  { "id": 5, "code": "BTNETMC",     "name": "BTNET- Sỉ cá nhân" },
  { "id": 6, "code": "BTNETSIBUON", "name": "BTNET- Sỉ Buôn" }
]
```
→ App render chip động từ danh sách này; chọn chip nào thì truyền `id` đó vào `customers(group_id)`.

> **Cấu hình:** danh sách chip do admin chỉnh ở `res.setting` key **`bt.saleman.segment_groups`**
> (danh sách code, phân tách bằng dấu phẩy, theo đúng thứ tự muốn hiển thị). Bỏ trống → dùng mặc
> định trên. → muốn thêm/bớt chip (vd thêm `GT_TTH` Tiệm tạp hóa) chỉ cần sửa cấu hình, KHÔNG sửa code.
>
> Ghi chú: user App cũng đọc trực tiếp `sale.customer.group/search` được — nhưng **đừng** dùng cho chip
> (sẽ ra cả 115 nhóm lẫn BĐT tỉnh). Dùng `bt.saleman/customer_groups` để chỉ lấy phân khúc.

---

## Tương thích & ảnh hưởng
- **Request `customers` giữ nguyên cấu trúc** `[domains, opts]` — chỉ THÊM key `opts.group_id` (tùy chọn).
- **Response `customers` giữ nguyên** — chỉ THÊM field `group_list` mỗi KH; `groups` (tên) không đổi.
- App có thể migrate dần: trước mắt đọc `group_list` để render, lọc bằng `group_id`.

## Đã verify trên LAB (tài khoản `linhht`)
- `customers` trả `groups` = `["Nhóm Tổng","GT_NPP_Đồng Nai","GT - Tiệm tạp hóa","Kênh truyền thống"]` ✅
- (sau khi deploy code mới) sẽ có thêm `group_list` + lọc `group_id` + `customer_groups`.

## Việc của App
1. Bỏ chip hardcode `N3 GT/N4/Rượu` → gọi `customer_groups` render chip động.
2. Khi chọn chip → gọi `customers` với `opts.group_id = <id>`.
3. Hiển thị nhãn nhóm trên thẻ KH từ `group_list` (hoặc `groups` như cũ).

## Lệnh kiểm chứng nhanh (sau khi BE deploy lên lab)
```bash
BASE='http://lilog1.lab.liberico.com.vn/system'
CJ=/tmp/cj.txt
curl -s -c "$CJ" "$BASE/login?noredirect=true" \
  --data-urlencode 'username=linhht' --data-urlencode 'password=<pass>' >/dev/null

# Danh mục nhóm
curl -s -b "$CJ" -H 'Content-Type: application/json' -X POST "$BASE/model/execute" \
  -d '{"model":"bt.saleman","method":"customer_groups","args":[{}]}'

# Lọc KH theo nhóm id=5
curl -s -b "$CJ" -H 'Content-Type: application/json' -X POST "$BASE/model/execute" \
  -d '{"model":"bt.saleman","method":"customers","args":[[],{"group_id":5,"limit":20}]}'
```
> Lưu ý transport: ví dụ trên dùng đường web `/system/model/execute` (session cookie). App giữ
> nguyên transport hiện có của mình — chỉ phần **method + args** là hợp đồng cần theo.

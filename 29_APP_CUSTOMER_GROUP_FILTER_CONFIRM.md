# Prompt gửi BE — Xác nhận nguồn & cách lọc "Nhóm khách hàng" cho App Đi tuyến

> Repo App: **btnet-saleman** (Flutter). Người gửi: team App.
> Ngày: 26/06/2026 · Liên quan: realign bỏ `nhom_member`/`member_sub_type` (doc 24) + `bt.saleman/customers` (REVIEW_BE §2.7).

---

## 0. Tóm tắt 1 dòng
Chip lọc nhóm KH trên App (**N3 GT / N4 / Rượu**) đang lọc theo `nhom_member`/`member_sub_type`, nhưng dữ liệu thật của 2 cột này **đang rỗng**; nhóm thật của KH lại nằm ở field **`groups`**. Cần BE xác nhận **nguồn chuẩn** và **cách lọc `customers` theo nhóm** để App sửa cho đúng.

---

## 1. Hiện trạng App đang làm
- Màn **Danh sách khách hàng** có chip lọc: `Tất cả · N3 GT · N4 · Rượu`.
- Khi chọn chip, App gửi `domains` (Odoo-style) vào `bt.saleman/customers`:
  | Chip | Domain App gửi |
  |---|---|
  | N3 GT | `[["nhom_member","=","N3"],["member_sub_type","=","GT"]]` |
  | N4 | `[["nhom_member","=","N4"]]` |
  | Rượu | `[["member_sub_type","=","Rượu"]]` |
  | Tất cả | `[]` |
- Nhãn nhóm hiển thị trên thẻ KH (vd "Nhóm Tổng", "GT - Tiệm tạp hóa", "Kênh truyền thống") lấy từ field **`groups`** trong response.

## 2. Bằng chứng (LAB, tài khoản `linhht`, `bt.saleman/customers`)
Một KH thật:
```json
{
  "code": "GT_TTH_DNI_00001",
  "name": "Hộ kinh doanh Thực dưỡng Thiện Minh",
  "nhom_member": null,
  "member_sub_type": null,
  "tier": "C",
  "groups": ["Nhóm Tổng", "GT_NPP_Đồng Nai", "GT - Tiệm tạp hóa", "Kênh truyền thống"]
}
```
→ `nhom_member`/`member_sub_type` **rỗng** ⇒ chip N3 GT/N4/Rượu **không trả về KH này**, dù KH rõ ràng thuộc "GT - Tiệm tạp hóa" (trong `groups`).
→ Hai hệ phân loại đang **lệch nhau**: cái App *hiển thị* (`groups`) ≠ cái App *lọc* (`nhom_member`/`member_sub_type`).

Điều này có vẻ đúng hướng realign (doc 24: bỏ `nhom_member`/`member_sub_type` khi tạo KH, chuyển quản lý nhóm sang danh mục) → 2 field pilot dần rỗng → chip lọc cũ mất tác dụng.

---

## 3. Câu hỏi cần BE xác nhận

### A. Số phận `nhom_member` / `member_sub_type`
- [ ] Còn dùng nữa không? BE sẽ **đổ lại dữ liệu** cho KH, hay **bỏ hẳn** (App nên ngừng lọc theo 2 cột này)?

### B. Nguồn nhóm chuẩn
- [ ] `groups` là nguồn phân nhóm KH chuẩn hiện tại đúng không? `groups` được dựng từ **model/bảng nào** (vd `sale_customer_group` / quan hệ nhóm — tên model + cột)?
- [ ] Mỗi phần tử trong `groups` là **tên** nhóm. App có lấy được **id** nhóm không (để lọc chính xác, tránh lọc theo tên)?

### C. Cách LỌC `customers` theo nhóm (quan trọng nhất)
- [ ] Truyền `domains` thế nào để lọc theo nhóm? Cho **ví dụ chính xác** chạy được, vd:
  ```json
  POST /api/v1/bt.saleman/customers
  [ [["<field_quan_he_nhom>","=",<group_id|tên>]], { "limit": 50 } ]
  ```
  (cần tên field/quan hệ thật: `group_id`? `groups.id`? `category_id`? …)
- [ ] Hoặc có **tham số riêng** trong `opts` để lọc nhóm (không qua `domains`)? Nếu có, cho tên tham số + ví dụ.

### D. Danh mục nhóm để App render chip động
- [ ] Có endpoint trả **danh sách nhóm KH** (id + tên) để App render chip **động** thay vì hardcode `N3 GT/N4/Rượu` không? (vd model danh mục nhóm + method `list`). Cho ví dụ request/response.

---

## 4. App sẽ làm sau khi có trả lời
- Nếu chuẩn là `groups`: App **đổi chip lọc** sang lọc theo nhóm thật (ưu tiên theo **id** nhóm), và (nếu có endpoint danh mục) render chip **động** theo nhóm BE trả.
- Nếu BE đổ lại `nhom_member`/`member_sub_type`: App giữ nguyên chip hiện tại.
- Hợp đồng request/response `customers` giữ nguyên; chỉ chỉnh phần `domains`/tham số lọc theo hướng dẫn của BE.

## 5. Lệnh kiểm chứng nhanh (đối chiếu sau khi BE trả lời)
```bash
BASE='http://lilog1.lab.liberico.com.vn/api/v1'   # hoặc prod
TOKEN=$(curl -sS -X POST "$BASE/login" -H 'Content-Type: application/json' \
  -d '{"username":"<user>","password":"<pass>"}' \
  | python3 -c 'import sys,json;d=json.load(sys.stdin);print((d.get("data") or {}).get("token") or d.get("token") or "")')

# Thay <domain_lọc_nhóm> bằng ví dụ BE cung cấp ở mục C:
curl -sS -X POST "$BASE/bt.saleman/customers" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '[ [ <domain_lọc_nhóm> ], {"limit":20} ]'
```
Kỳ vọng: trả đúng các KH thuộc nhóm cần lọc.

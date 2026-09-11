# 77 · Dựng báo cáo "Lượt viếng thăm treo" bằng module Báo cáo (không cần SQL trên DB prod)

Module **Báo cáo** (`/admin/report`) cho phép tạo báo cáo từ cấu hình JSON (model chính + trường + join + điều kiện), chạy trực tiếp trên DB của môi trường đang đăng nhập. Đã dựng thử trên lab (rp_basic #315, #316) — cấu hình dưới đây dán y nguyên vào prod.

## Cách tạo (làm 2 lần, mỗi lần 1 báo cáo)
1. Đăng nhập prod bằng tài khoản có quyền **quản lý báo cáo** (Administrator được).
2. Menu **Báo cáo** → nút **+ Tạo mới** (góc phải, vào form trống).
3. Menu **⋮** (góc phải form) → **JSON** → xoá nội dung có sẵn, dán JSON tương ứng bên dưới → **Lưu**.
4. Quay lại danh sách Báo cáo, nhóm **Đi tuyến** sẽ có báo cáo mới. Mở lên là chạy ngay, có nút Download data (CSV).

> Trường `roles: [1]` = nhóm quyền Administrator (id 1 giống nhau ở lab và prod). Muốn cho nhóm khác xem thì sửa ở ô **Quyền xem báo cáo** sau khi lưu.

## Báo cáo 1 — Lượt viếng thăm ĐANG MỞ (treo)
Một dòng = một lượt `rt.visit` có `status = 1` (IN_PROGRESS) chưa check-out, kèm sale và điểm bán.

```json
{
  "name": "Đi tuyến — Lượt viếng thăm ĐANG MỞ (treo)",
  "group_label": "Đi tuyến",
  "model": "rt.visit",
  "orderby": "checkin_at, asc",
  "groupby": "",
  "timestamp": "",
  "display_index": 900,
  "roles": [1],
  "read_options": {},
  "meta": {},
  "description": "77 — lượt IN_PROGRESS (status=1) chưa check-out. Đối chiếu với báo cáo 'Bước đã lưu' để biết lượt thiếu bước checkin.",
  "fields": [
    {"label": "Visit ID", "col": "rt_visit.id", "as": "id", "order": 1},
    {"label": "Sale (username)", "col": "sm.username", "as": "sm_username", "order": 2},
    {"label": "Sale", "col": "sm.name", "as": "sm_name", "order": 3},
    {"label": "Mã KH", "col": "cu.code", "as": "cu_code", "order": 4},
    {"label": "Khách hàng", "col": "cu.name", "as": "cu_name", "order": 5},
    {"label": "Check-in lúc", "col": "rt_visit.checkin_at", "as": "checkin_at", "order": 6, "format": "datetime"},
    {"label": "Ảnh check-in", "col": "rt_visit.checkin_photo", "as": "checkin_photo", "order": 7},
    {"label": "Ngoại tuyến", "col": "rt_visit.is_offroute", "as": "is_offroute", "order": 8},
    {"label": "Trạng thái", "col": "rt_visit.status", "as": "status", "order": 9}
  ],
  "joins": [
    {"to": "user", "by": "saleman", "as": "sm", "column": "id"},
    {"to": "wh.customer", "by": "customer", "as": "cu", "column": "id"}
  ],
  "domains": [["status", "=", 1]]
}
```

## Báo cáo 2 — Bước đã lưu của lượt ĐANG MỞ
Một dòng = một bước (`rt.visit.step`) thuộc lượt đang mở. **Visit có ở báo cáo 1 nhưng không có dòng `step = checkin` ở đây = lượt thiếu bước checkin** (đúng kịch bản lỗi 77).

```json
{
  "name": "Đi tuyến — Bước đã lưu của lượt ĐANG MỞ",
  "group_label": "Đi tuyến",
  "model": "rt.visit.step",
  "orderby": "visit, asc",
  "groupby": "",
  "timestamp": "",
  "display_index": 901,
  "roles": [1],
  "read_options": {},
  "meta": {},
  "description": "77 — các bước đã lưu của lượt đang mở. Visit có ở báo cáo 'Lượt treo' nhưng KHÔNG có dòng step=checkin ở đây = thiếu bước checkin.",
  "fields": [
    {"label": "Visit ID", "col": "rt_visit_step.visit", "as": "visit", "order": 1},
    {"label": "Bước", "col": "rt_visit_step.step", "as": "step", "order": 2},
    {"label": "Sale (username)", "col": "sm.username", "as": "sm_username", "order": 3},
    {"label": "Mã KH", "col": "cu.code", "as": "cu_code", "order": 4},
    {"label": "Check-in lúc", "col": "v.checkin_at", "as": "checkin_at", "order": 5, "format": "datetime"}
  ],
  "joins": [
    {"to": "rt.visit", "by": "visit", "as": "v", "column": "id"},
    {"to": "user", "by": "v.saleman", "as": "sm", "column": "id"},
    {"to": "wh.customer", "by": "v.customer", "as": "cu", "column": "id"}
  ],
  "domains": [["v.status", "=", 1]]
}
```

## Đọc kết quả
- Báo cáo 1 rỗng → prod không có lượt treo, không cần làm gì.
- Có lượt ở báo cáo 1 nhưng thiếu dòng `checkin` ở báo cáo 2 → sau khi deploy 77, sale bấm Đồng bộ/mở lại App là `close` sẽ qua (BE coi checkin đã đạt). Không cần sửa tay.
- Lượt mở quá `visit_stale_hours` (mặc định 12h) → 64F tự đóng khi sale check-in điểm mới; muốn đóng ngay: `node scripts/fix_visit_stuck.js close-stale` trên server.

## Ghi chú kỹ thuật
- Join theo alias (`"by": "v.saleman"`) và điều kiện `"v.status"` đều được core hỗ trợ (`_create_join` bridged, `isValidIdentifier` nhận `alias.col`).
- Muốn lọc theo ngày check-in: đặt `"timestamp": "checkin_at"` ở báo cáo 1 → có bộ lọc khoảng ngày trên đầu báo cáo.

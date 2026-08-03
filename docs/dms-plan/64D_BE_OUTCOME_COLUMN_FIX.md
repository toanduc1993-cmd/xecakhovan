# Prompt — Agent BE: 64D · Sửa lỗi thiếu cột `outcome` trên `rt_visit` (lab)

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **BE (Odoo/bridge rt.visit)**. Đây là bug deploy của **64A** — code có field `outcome` nhưng DB lab chưa có cột.

---

Bạn là agent BE dự án Đi tuyến (Lilog — App Sale). Không đoán, khảo sát code thật trước khi sửa.

## Bug thực tế (App gặp 2026-07-30, môi trường lab DMS)

Sale check-out viếng thăm (`rt.visit/close`) → BE trả lỗi:

```
column "outcome" of relation "rt_visit" does not exist
```

- App KHÔNG gửi field `outcome` trong payload check-out thường (chỉ gửi khi "Điểm bán đóng cửa") → lỗi nổ bên trong handler `close()` khi ORM đọc/ghi field `outcome` mà bảng `rt_visit` chưa có cột.
- Nguyên nhân khả năng cao: code 64A (thêm field `outcome` vào model `rt.visit`) đã deploy nhưng **module chưa được upgrade** trên DB lab (Odoo chỉ tạo cột khi `-u <module>` / upgrade qua Apps), hoặc bridge có migration SQL chưa chạy.
- Hệ quả: sale bị chặn check-out → không đóng được lượt → guard 64A chặn luôn check-in điểm kế tiếp. Blocking toàn bộ flow đi tuyến.

## Việc 1 — Đồng bộ schema với code (bắt buộc)

1. Xác định module chứa model `rt.visit` và field `outcome` (code 64A).
2. Chạy upgrade module trên DB lab (vd `odoo -d <db> -u <module> --stop-after-init` hoặc quy trình deploy hiện có) để ORM tạo cột. KHÔNG tự ALTER TABLE tay nếu quy trình chuẩn là upgrade module; nếu dự án dùng migration SQL riêng thì bổ sung migration đúng chuẩn dự án.
3. Rà soát các field 64A/64C khác cùng đợt (vd field phục vụ `open_visit`, `error_code`) — nếu cùng tình trạng thiếu cột thì xử lý luôn một thể.

**DoD 1:** `SELECT outcome FROM rt_visit LIMIT 1` chạy được trên DB lab; `close()` không còn lỗi cột.

## Việc 2 — Kiểm tra lại quy trình deploy (tránh tái diễn)

- Vì sao code lên mà module không được upgrade? Ghi rõ nguyên nhân (thiếu bước `-u` trong script deploy? deploy tay?).
- Đề xuất bổ sung bước upgrade module vào quy trình deploy lab (ĐỀ XUẤT trước, không tự sửa pipeline nếu ngoài scope).

## Việc 3 — Test xác nhận end-to-end trên lab

- `rt.visit/open` → `rt.visit/save_step` → `rt.visit/close` (không outcome) → OK.
- `rt.visit/close` với `outcome: "store_closed"` → OK, lượt tính đã viếng thăm.
- Guard 64A vẫn đúng: còn IN_PROGRESS → `open()` điểm khác bị chặn (kèm structured 64C nếu đã deploy).

## Báo cáo

- Nguyên nhân gốc + lệnh/bước đã chạy.
- Danh sách cột đã được tạo thêm.
- Kết quả 3 test ở Việc 3.
- Các sale đang có lượt IN_PROGRESS bị kẹt vì lỗi này (check-out fail trước đó) → còn bao nhiêu lượt treo, có cần dọn không (như 64C Việc 4).

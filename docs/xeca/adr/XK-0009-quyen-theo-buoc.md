# ADR XK-0009 — Quyền theo từng bước (action), vai trò là bộ quyền tạo sẵn

- **Trạng thái:** Proposed (yêu cầu của người dùng 15/10/2026; chờ Arch Lead)
- **Ngày:** 2026-10-15
- **Người duyệt:** Arch Lead
- **Thay thế:** phần quyền của ADR XK-0004 và SPEC-xeca-khovan-v1 §8b bản cũ
- **Đặc tả:** SPEC-xeca-khovan-v1 §8b

## Bối cảnh

Module có 8 quyền theo **nhóm người**: `kv_ops_xeca`, `kv_ops_3pl`, `kv_driver_xeca`, `kv_driver_3pl`, `kv_manage`, `kv_driver`,
`kv_view`, `kv_integration`. Mỗi action của state machine khai "vai trò" (`ops3`, `opsx`, `drv_hn`, `drv_sn`) và vai trò được suy ra từ
nhóm quyền. Hệ quả: không cấp được cho một người **chỉ một bước** — ví dụ thủ kho đối tác chỉ nhập kho b12 thì cũng xác nhận/từ chối
b3, gom chuyến, lưu trữ được. Vận hành thực tế cần chia việc linh hoạt hơn giữa XECA và từng đối tác.

## Quyết định

1. **Quyền = action.** Mỗi action của 20 bước (gồm các thao tác nhỏ trong một bước, vd b3 có xác nhận / từ chối / đổi tài xế) là
   **một quyền** `kv_bNN_<action>` (NN = số bước). Thêm vài quyền không thuộc bước: xem, xem mọi chủ hàng, dùng app tài xế,
   quản trị cấu hình. Danh sách: SPEC §8b.
2. **Vai trò = bộ quyền.** "Vận hành XECA", "Vận hành đối tác", "Tài xế XECA", "Tài xế đối tác", "Lilog BTCOM", "Quản trị" là
   **role** của Lilog (`role.granted`), `install()` tự tạo mỗi lần khởi động: chưa có thì tạo, có rồi thì chỉ **bổ sung** quyền
   thiếu — không xoá quyền vận hành tự sửa. Vận hành tạo role mới / bớt quyền tuỳ ý trên màn Role của Lilog.
3. **Được làm một action khi có quyền của action đó**, cộng phạm vi xem (ngoài phạm vi thì `NOT_FOUND`). Riêng **bước của tài xế**
   (b4, b6–b11, b17–b19) phải là **tài xế được giao** đúng vị trí: b6–b8 = `hn_driver`; b4, b9–b11 = `sn_driver`; b17–b19 = tài xế
   của chuyến. Bước của vận hành chỉ kiểm quyền action.
   - 15/10/2026: thử bỏ hẳn kiểm "người được giao" cho đơn giản.
   - 16/10/2026: **khôi phục cho bước tài xế** sau sự cố KV1-261015-00025 — tài khoản `taixe.sn01` (tài xế Sao Nghệ, bị gán nhầm thêm role
     tài xế XECA) bấm b6–b8 thay tài xế XECA được giao, b7 làm Lilog xuất kho theo xác nhận của người không đi lấy hàng.
4. **Ai được gán làm tài xế** suy ra từ quyền bước: gán `hn_driver` (b5) cần người có `kv_b07_pick_up`; gán `sn_driver`
   (b3) cần `kv_b09_receive_handover`; gán tài xế chuyến (b16) cần `kv_b17_ship`. Không còn quyền "loại tài xế" riêng.
5. **Chuyển đổi quyền cũ** trong `install()` (idempotent, không phải migration dữ liệu): role nào còn quyền cũ thì được bổ sung bộ
   quyền mới tương ứng, rồi gỡ id quyền cũ (không còn định nghĩa). Người dùng đang gán role không mất khả năng thao tác.

## Hệ quả

- Màn Role của Lilog hiện khoảng 30 quyền `kv_*` thay vì 8 — nhiều hơn nhưng mỗi quyền đọc là hiểu (theo tên bước).
- Tách vai trò mới (vd "Thủ kho đối tác" chỉ b12) không cần sửa code.
- Logic phân quyền gom về một chỗ: `canAct(action, can, assigned)` = có quyền action, và nếu là bước tài xế thì đúng người được giao. Web và app hiện nút theo cùng hàm.
- Một tài xế không bấm thay được tài xế khác, kể cả khi bị gán nhầm role; vận hành vẫn chỉ cần đúng quyền action.
- App tài xế: `me()` trả `driver_types` suy từ quyền bước — không đổi giao diện app.
- Lilog BTCOM (tài khoản `svc-xeca` phía Lilog) không bị ảnh hưởng; tài khoản tích hợp phía XECA dùng role "XECA - Lilog BTCOM"
  (quyền `kv_b01_ingest`).

# ADR XK-0005 — Kênh thông báo: đẩy trên app + nhóm Telegram

- **Trạng thái:** Proposed (quyết định kênh đã chốt 28/09/2026; `firebase-admin` duyệt 29/09/2026; bảng `kv_device` chờ Arch Lead)
- **Ngày:** 2026-09-28
- **Người duyệt:** Arch Lead

## Bối cảnh

URD v1.2 quy định kênh thông báo bắt buộc là thông báo đẩy + nhóm Zalo ba bên, và email cho bước 13 và bảng kê. Tuy nhiên Zalo OA/ZNS không gửi được vào nhóm chat, và Lilog chưa có email. Lilog đã có module `telegram` (bot, gửi tin/ảnh vào group theo `tp.driver.telegram_group`).

## Quyết định

1. Kênh thông báo gồm:
   - **thông báo đẩy trên app tài xế/vận hành** (Firebase Cloud Messaging);
   - **nhóm Telegram vận hành**, gửi qua Service Provider class `telegram` có sẵn của Lilog (token lưu mã hoá trong `sys_service_provider`). Bản ghi dùng được chọn qua setting `xeca-khovan.telegram.provider`; nhóm nhận tin là setting `xeca-khovan.telegram.ops_group`.
2. **Bỏ Zalo và email.** Bảng kê đối soát tải từ web; nếu cần có thể gửi file vào nhóm Telegram.
3. Thông báo **chỉ phát sau khi commit**, đọc từ `kv.outbox` hoặc sự kiện nội bộ qua queue `kv-notify`. Không gửi trong transaction.
4. Nhắc lại theo URD 8.2 bằng job trễ trên Bull:
   - chưa xem sau 5 phút ⇒ gửi lại;
   - sau 15 phút ⇒ gửi người dự phòng.

   Trạng thái “đã xem” lấy từ app.
5. Gửi thông báo đi qua interface `notifier` (`modules/xeca-khovan/lib/notifier.js`), với 2 adapter `telegram` và `fcm`.
   - Adapter `fcm` dùng dependency **`firebase-admin`**, được duyệt ngày 2026-09-29 theo yêu cầu triển khai. Cấu hình qua Service Provider `xeca-fcm`, không đặt key trong `config/`. Chi tiết: SPEC-xeca-khovan-v1 §6.1, SPEC app §4.7.
   - Thêm bảng `kv_device` (token thiết bị theo tài khoản) — bảng hạ tầng thông báo của module, không phải entity nghiệp vụ. **Cần Arch Lead xác nhận.**

## Hệ quả

- Người vận hành BTCOM, Sao Nghệ và XECA phải tham gia nhóm Telegram. XECA quản lý nhóm.
- Tin Telegram không chứa PII của người nhận (số điện thoại). Chỉ có mã yêu cầu, bước, số lượng và link xem chi tiết.
- Trạng thái “đã xem” chỉ đo được trên app. Tin Telegram không có xác nhận đã xem nên không tính vào luật nhắc lại.

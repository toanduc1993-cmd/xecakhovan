# ADR-0001 — Xác thực thành viên BTNET Member: user liên kết wh.customer

- **Trạng thái:** Accepted
- **Ngày:** 2026-07-14
- **Bối cảnh dự án:** App BTNET Member (đặt hàng B2B cho thành viên) — xem `btnet-member-app/docs/PLAN_btnet_member_app.md` §3.3
- **Người duyệt:** Arch Lead

## Bối cảnh

App Member cho phép **thành viên = khách hàng (`wh.customer`)** tự đăng nhập bằng **SĐT + mật khẩu** (BRD ACC-01..05). Tài khoản do ERP/DMS tạo, sales cấp SĐT + mật khẩu ban đầu; bắt buộc đổi mật khẩu lần đầu; nhớ đăng nhập + sinh trắc học.

Hạ tầng auth hiện có của lilog dựa trên bảng `account` (model `user`): passport (JWT/basic/authtoken), `/api/v*/login` (username + password), refresh-token rolling, idempotency, rate-limit. Login resolve theo `username` (unique). Member là `wh.customer` — không phải `account`.

## Quyết định

Chọn **Phương án A**: mỗi thành viên có một bản ghi `account` (user) "member-flavored", **username = SĐT**, được **liên kết với `wh.customer`** qua bảng ánh xạ mới **`bt_member_account`** (`user_id` ↔ `customer_id`). Tái dùng NGUYÊN hạ tầng passport/JWT/refresh/idempotency/rate-limit hiện có — không xây hệ auth song song.

- Phân quyền App Member qua permission mới **`bt_member`** (`btnet/auth.js`), gán vào role của member user.
- `bt_member_account` giữ thêm: `group_id` (nhóm thành viên đã gán khi provisioning), `current_region_id` (khu vực đang chọn), `must_change_password` (ép đổi MK lần đầu).
- Provisioning (sales/ERP tạo account + gán SĐT/MK/nhóm/khu vực) làm ở web admin/ETL — KHÔNG trong app.

## Phương án bị loại

- **(B) Hệ auth riêng cho member** (bảng + JWT riêng): linh hoạt hơn nhưng nhân đôi hạ tầng bảo mật (refresh rotation, reuse-detection, rate-limit), tăng bề mặt rủi ro & chi phí bảo trì. Loại.

## Hệ quả

- **MVP:** login/đổi-MK/khóa-sau-N-lần-sai/nhớ-đăng-nhập+biometric. **Quên mật khẩu qua OTP SMS HOÃN sang GĐ2** — MVP reset mật khẩu do sales/ERP thực hiện (nhất quán mô hình "sales cấp mật khẩu").
- **Isolation:** mọi truy vấn member phải scope theo `customer_id` phân giải từ `bt_member_account` của user đăng nhập — client KHÔNG được truyền `customer`. Test cross-member 100% bắt buộc.
- Cần đảm bảo web admin lilog có chức năng cho sales **reset mật khẩu** một member user (phục vụ "quên MK" ở MVP).

## Việc kèm theo

- Migration `bt_member_account` (xem migration `*_bt-member-account-device`).
- Model `bt.member.account` + `lib/member_context.js` (resolver).

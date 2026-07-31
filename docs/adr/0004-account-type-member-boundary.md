# ADR-0004 — Phân tách thành viên vs user hệ thống bằng `account.account_type` (không tách bảng credential)

- **Trạng thái:** Proposed
- **Ngày:** 2026-07-31
- **Bối cảnh:** Tinh chỉnh ADR-0001 (member auth dùng chung bảng `account`)
- **Người duyệt:** Arch Lead (chờ)

## Bối cảnh

ADR-0001 đã chọn Phương án A: thành viên App BTNET Member dùng chung bảng credential `account`,
liên kết `wh.customer` qua `bt_member_account`. Sau khi chạy thực tế xuất hiện 3 vấn đề vận hành:

1. Tài khoản member nằm lẫn trong danh sách **Users** của web quản trị (sẽ là hàng nghìn dòng).
2. Member tạo qua `bt.member.admin` có `is_external = false` → **không bị chặn** ở middleware
   `/system`; chỉ dựa vào phân quyền theo role để không làm được gì. Ranh giới quá mỏng.
3. Cờ buộc đổi mật khẩu tồn tại **hai nguồn**: `account.force_change_password` (core auth dùng)
   và `bt_member_account.must_change_password` (App Member dùng) → nguy cơ lệch trạng thái.

Đề xuất ban đầu là **tách credential thành viên sang `bt_member_account`**, để `account` chỉ dành
cho user hệ thống. Phương án này bị loại (xem dưới).

## Quyết định

Giữ **một bảng credential duy nhất** (`account`) và phân tách bằng cột phân loại
**`account_type`**: `'system'` (nhân sự nội bộ, tích hợp) | `'member'` (App BTNET Member).

1. **Migration `1787000000001_account-type`** — DDL thuần: thêm cột `NOT NULL DEFAULT 'system'`
   + index. **Không backfill trong migration** (đúng rule DB); phân loại dữ liệu cũ làm ở nguồn
   bằng script code hoá `modules/btnet/scripts/classify-member-accounts.js` (dry-run mặc định,
   cần `--apply`, một chiều `system → member`, idempotent).
2. **Gán tại nguồn** — `bt.member.admin.write()` set `account_type = 'member'` ngay lúc tạo.
   `user.write()` mặc định `'system'`; chỉ giá trị `'member'` tường minh mới thành member.
3. **Bất biến** — `user.write()` xoá `account_type` ở nhánh update: không thể nâng member thành
   user hệ thống (hoặc ngược lại) qua endpoint `/model/write` chung.
4. **Hai cổng chặn web quản trị** — `system/home.processLogin` từ chối trước `req.logIn`
   (không tạo session), và middleware `/system` trả 403 cho mọi route kể cả `/model/*`.
5. **Thu hẹp bề mặt API theo `account_type`** — deny-by-default, lớp thứ hai độc lập với phân
   quyền role. Tách **cơ chế** khỏi **policy** để module `api` không phụ thuộc app di động:
   - `modules/api/api_scope.js` (**cơ chế**): registry `registerScope(accountType, surface)` +
     middleware. `api` không biết gì về btnet — thêm platform mới không sửa file này.
   - `modules/btnet/lib/member_api_scope.js` (**policy**): bề mặt của App Member, đăng ký trong
     `btnet/index.js → root.loaded()` (cùng hook btnet đang dùng cho loyalty provider).
   - Cú pháp surface — key là tên model chính xác hoặc **pattern tiền tố** `a.b.*`; value là
     `['method', …]` | `true` (mọi method công khai) | `false` (CẤM, dùng khoét lỗ trong pattern).
     Ưu tiên: **exact > pattern dài nhất > cấm**. `true` **vẫn chặn** `init`/`sync`/`_*`.
   - Pattern có để module khác dùng (vd app CVKD tương lai đăng ký `rt.*`). **Scope member cố ý
     KHÔNG dùng pattern** — xem "Phương án bị loại" bên dưới.
   - **FAIL-CLOSED**: mọi `account_type` khác `'system'` là tài khoản bị giới hạn; không có scope
     đăng ký cho loại đó → chặn tất cả. Quên đăng ký thì API tắt, không mở toang.
   - Không so khớp tiền tố `bt.member.*` — `bt.member.admin`/`bt.member.account` là model quản
     trị, phải nằm ngoài bề mặt app.
   - `/execute` (dạng body), `/upload` và **toàn bộ `/api/v1`**: chặn thẳng — app chỉ dùng
     `/api/v2/{model}/{method}`, `/login`, `/refresh-token`.
   - Guard đặt ngay sau `passport.authenticate`, **trước** `idempotency` để request bị từ chối
     không sinh cache.
6. **Một nguồn cờ đổi mật khẩu** — `account.force_change_password` là nguồn sự thật.
   `bt_member_account.must_change_password` **deprecated**: còn ghi kèm (dual-write) và còn đọc
   fallback, sẽ **contract sau ≥ 2 sprint** theo pattern Expand → Migrate → Contract.

## Phương án bị loại — tách credential sang `bt_member_account`

- `account` là identity chung: JWT `sub = account.id`, refresh token key theo `account.id`,
  phân quyền qua `account_role`, và ~20 bảng FK về `account` (notification, follow, preference,
  saleman, supplier_user, kpi…). Member mất id trong không gian đó → hỏng audit "who" và
  các liên kết hiện hữu.
- Nhân đôi code path xác thực (verify argon2, rehash hash cũ, `login_failure_count`, rate-limit,
  refresh rotation) — chính xác là điều ADR-0001 đã loại ở Phương án B.
- Hai chuỗi serial độc lập → `sub` mất tính duy nhất (member id 15 vs nhân viên id 15). Mọi chỗ
  đọc `req.user.id` phải kèm "loại"; sai một chỗ là nhầm danh tính.
- `username UNIQUE` không còn cưỡng chế được ở tầng DB khi có hai bảng (một SĐT vừa là member
  vừa là CVKD → login mơ hồ).
- Trộn identity vào bảng ánh xạ nghiệp vụ, cản việc sau này rút identity ra service riêng.

## Phương án bị loại — `'bt.member.*': true` + `'bt.member.admin': false`

Cơ chế có hỗ trợ (pattern + khoét lỗ `false`), nhưng scope member không dùng:

- **Mất kiểm soát mức method.** `true` trên cả nhánh mở luôn `write`/`remove`/`search` của 14
  model, rơi về chỉ còn dựa vào phân quyền role — đúng thứ mà lớp này sinh ra để bù. Danh sách
  tường minh hiện chặn `bt.member.order/remove` ngay tại guard.
- **Model thêm sau tự động lộ.** Một `bt.member.export` hay `bt.member.tool` ra đời tháng sau sẽ
  nằm trong bề mặt app mà không ai phải cân nhắc. Deny-by-default buộc mỗi lần mở là một quyết
  định có người chịu trách nhiệm.
- Deny-list chỉ chặn được cái ta **đã biết** là nguy hiểm; allow-list chặn được cả cái chưa biết.

Đổi lại phải thêm một dòng khi app có tính năng mới — chi phí nhỏ và có test bắt.

## Hệ quả

- Danh sách **Users** lọc `account_type = 'system'`; member quản lý ở màn Thành viên (btnet).
- Member đăng nhập web nhận thông báo rõ "chỉ đăng nhập trên ứng dụng BTNET Member".
- `account_type` là điểm rẽ nhánh **duy nhất** nếu sau này cần password policy / ngưỡng khoá
  tài khoản khác nhau theo loại — không phát sinh bảng hay code path thứ hai.
- **Deploy phải chạy `classify-member-accounts --apply`** sau migration, nếu không member cũ vẫn
  mang nhãn `'system'` (vẫn đăng nhập được web quản trị như hiện trạng).
- **`MEMBER_API_SCOPE` là bản sao bề mặt API của app** — thêm tính năng gọi model-method mới cho
  app thì PHẢI thêm dòng vào `modules/btnet/lib/member_api_scope.js`, nếu không app nhận 403
  `API_SCOPE_DENIED`. Đánh đổi có chủ đích: thêm một bước tay đổi lấy allow-list cố định trong
  code. Dùng `true` cho model chỉ phục vụ app để khỏi phải sửa mỗi lần thêm method — nhưng phải
  rà toàn bộ method công khai của model đó trước khi mở.
- Guard chặn theo `req.user`, nên áp dụng cho mọi chiến lược xác thực (JWT / basic / authtoken),
  không chỉ token của app.
- Thêm loại tài khoản mới (vd app CVKD) mà quên `registerScope` → tài khoản đó không gọi được
  API nào. Đây là chủ đích (fail-closed), nhưng cần nhớ khi mở platform mới.

## Việc kèm theo

- Test isolation hai chiều: `modules/btnet/test/test_member_account_type.js`.
- Test cơ chế scope: `modules/api/test/test_api_scope.js`.
- Test policy bề mặt App Member: `modules/btnet/test/test_member_api_scope.js`.
- Contract (≥ 2 sprint): bỏ dual-write + fallback, drop `bt_member_account.must_change_password`.

# HƯỚNG DẪN SỬ DỤNG DÀNH CHO QUẢN TRỊ — XECA KHO VẬN

**Phiên bản:** 1.0 · **Ngày:** 12/10/2026

---

## MỤC LỤC

1. [Tổng quan quyền hạn](#1-tổng-quan-quyền-hạn)
2. [Đăng nhập và giao diện quản trị](#2-đăng-nhập-và-giao-diện-quản-trị)
3. [Quản lý người dùng](#3-quản-lý-người-dùng)
4. [Quản lý vai trò và phân quyền](#4-quản-lý-vai-trò-và-phân-quyền)
5. [Tạo và phân quyền tài xế](#5-tạo-và-phân-quyền-tài-xế)
6. [Quản lý kho trung chuyển](#6-quản-lý-kho-trung-chuyển)
7. [Quản lý chuyến giao bưu điện](#7-quản-lý-chuyến-giao-bưu-điện)
8. [Quản lý mẫu in](#8-quản-lý-mẫu-in)
9. [Đặt lại mật khẩu và mở khoá tài khoản](#9-đặt-lại-mật-khẩu-và-mở-khoá-tài-khoản)
10. [Giám sát thiết bị tài xế](#10-giám-sát-thiết-bị-tài-xế)
11. [Giám sát thông báo và SLA](#11-giám-sát-thông-báo-và-sla)
12. [Phụ lục: Bảng quyền XECA](#phụ-lục-bảng-quyền-xeca)

---

## 1. Tổng quan quyền hạn

Hệ thống XECA Kho vận kế thừa nền tảng Lilog với hệ thống phân quyền dựa trên **vai trò** (role). Mỗi vai trò chứa một tập quyền (permission). Người dùng được gán một hoặc nhiều vai trò.

**Các nhóm người dùng chính:**

| Nhóm | Mô tả | Quyền cần có |
|---|---|---|
| Quản trị viên (Admin) | Toàn quyền hệ thống | `admin = true` |
| Vận hành XECA | Phân công tài xế XECA (bước 5) | `kv_ops_xeca`, `kv_view` |
| Vận hành đối tác | Xác nhận, nhập kho, gom chuyến (bước 3, 12, 15–17, 20) | `kv_ops_3pl`, `kv_view` |
| Tài xế XECA | Lấy hàng kho BTCOM, giao tại bến (bước 6–8) | `kv_driver`, `kv_driver_xeca`, `kv_view` |
| Tài xế đối tác | Nhận hàng bến, chuyển kho, giao bưu điện (bước 4, 9–11, 17–19) | `kv_driver`, `kv_driver_3pl`, `kv_view` |
| Quản trị XECA | Quản lý kho trung chuyển, xem tất cả | `kv_manage` |

---

## 2. Đăng nhập và giao diện quản trị

### Đăng nhập

1. Mở trình duyệt, truy cập địa chỉ hệ thống (ví dụ: `http://localhost:3413`).
2. Nhập **Tên đăng nhập** và **Mật khẩu**.
3. Nhấn **Đăng nhập**.

### Menu quản trị

Sau khi đăng nhập, menu bên trái hiển thị các mục theo quyền của người dùng:

**Menu XECA Kho vận:**
- **Yêu cầu vận chuyển** — Danh sách và chi tiết yêu cầu (quyền `kv_view`)
- **Chuyến giao bưu điện** — Tạo và quản lý chuyến giao (quyền `kv_view`)
- **Kho trung chuyển** — Quản lý kho và cấu hình tờ khai (quyền `kv_manage`)

**Menu Hệ thống** (chỉ admin và người có quyền tương ứng):
- **Người dùng** — Tạo, sửa, khoá tài khoản
- **Vai trò** — Tạo vai trò, gán quyền
- **Đối tượng (Party)** — Quản lý thông tin cá nhân/tổ chức
- **Cài đặt** — Cấu hình hệ thống
- **Service Providers** — Cấu hình kết nối ngoài (Telegram, FCM, Lilog)
- **Mẫu in** — Quản lý mẫu tờ khai, phiếu giao

---

## 3. Quản lý người dùng

**Đường dẫn:** Hệ thống → Người dùng
**Quyền cần có:** `model_user_write`

### Tạo người dùng mới

1. Vào **Hệ thống → Người dùng**.
2. Nhấn **Tạo mới**.
3. Điền thông tin:
   - **Tên đăng nhập** (username): dùng chữ thường, không dấu, không khoảng trắng.
   - **Mật khẩu**: đặt mật khẩu mạnh.
   - **Email** (tùy chọn).
   - **Đối tượng (Party)**: chọn hoặc tạo mới đối tượng liên kết.
   - **Loại tài khoản**: chọn `system` (đăng nhập web) hoặc `member` (chỉ API/app).
   - **Hoạt động**: bật để tài khoản có thể đăng nhập.
4. Nhấn **Lưu**.

### Liên kết đối tượng (Party)

Mỗi tài khoản cần gắn với một **đối tượng** (`res_party`):
1. Vào **Hệ thống → Đối tượng**.
2. Nhấn **Tạo mới**.
3. Nhập tên (ví dụ: "Nguyễn Văn A").
4. Nhấn **Lưu**, ghi nhận **ID** của đối tượng.
5. Quay lại tài khoản, chọn đối tượng vừa tạo vào trường **Party**.

### Khoá / mở khoá tài khoản

- Bỏ dấu **Hoạt động** trên tài khoản để khoá (không đăng nhập được).
- Bật lại để mở khoá.

---

## 4. Quản lý vai trò và phân quyền

**Đường dẫn:** Hệ thống → Vai trò
**Quyền cần có:** `model_role_write`

### Vai trò mặc định

Hệ thống tự tạo 3 vai trò XECA khi khởi động (không cần tạo thủ công):

| Vai trò | Quyền được gán | Dùng cho |
|---|---|---|
| **XECA - Tài xế XECA** | `kv_view`, `kv_driver`, `kv_driver_xeca` | Tài xế chặng Hà Nội (bước 6–8) |
| **XECA - Tài xế đối tác** | `kv_view`, `kv_driver`, `kv_driver_3pl` | Tài xế đối tác (bước 4, 9–11, 17–19) |
| **XECA - Lilog BTCOM** | `kv_integration`, `kv_view` | Tài khoản dịch vụ Lilog |

### Tạo vai trò mới

1. Vào **Hệ thống → Vai trò**.
2. Nhấn **Tạo mới**.
3. Nhập **Tên vai trò** (ví dụ: "XECA - Vận hành đối tác").
4. Đánh dấu các quyền cần gán (xem [Phụ lục: Bảng quyền XECA](#phụ-lục-bảng-quyền-xeca)).
5. Nhấn **Lưu**.

### Gán vai trò cho người dùng

1. Vào **Hệ thống → Người dùng**.
2. Mở tài khoản cần gán.
3. Ở mục **Vai trò**, chọn vai trò từ danh sách.
4. Nhấn **Lưu**.
5. Quyền có hiệu lực ngay sau khi tải lại trang.

### Lưu ý về vai trò cũ

- Vai trò **"XECA - Tài xế"** (chỉ có `kv_driver`) là vai trò cũ, **không còn thao tác được bước nào** vì thiếu quyền loại tài xế (`kv_driver_xeca` hoặc `kv_driver_3pl`).
- Nếu có tài xế đang dùng vai trò cũ: chuyển sang vai trò **XECA - Tài xế XECA** hoặc **XECA - Tài xế đối tác** tùy loại.
- Hệ thống ghi cảnh báo trong log khi phát hiện vai trò cũ còn được gán.

---

## 5. Tạo và phân quyền tài xế

Đây là thao tác thường gặp nhất. Tài xế cần **3 thành phần**: đối tượng (party), bản ghi tài xế (`tp_driver`), và tài khoản đăng nhập.

### Bước 5.1 — Tạo đối tượng (Party)

1. Vào **Hệ thống → Đối tượng**.
2. Nhấn **Tạo mới**.
3. Nhập **Tên tài xế** (ví dụ: "Trần Văn B").
4. Nhấn **Lưu**.

### Bước 5.2 — Tạo bản ghi tài xế

1. Vào **Vận tải → Tài xế** (menu kế thừa từ Lilog).
2. Nhấn **Tạo mới**.
3. Chọn **đối tượng** đã tạo ở bước 5.1.
4. Điền thông tin bổ sung (biển số xe, số điện thoại nếu có).
5. Nhấn **Lưu**.

### Bước 5.3 — Tạo tài khoản đăng nhập

1. Vào **Hệ thống → Người dùng**.
2. Nhấn **Tạo mới**.
3. Nhập:
   - **Tên đăng nhập**: ví dụ `taixe.xeca01` hoặc `taixe.sn01`.
   - **Mật khẩu**.
   - **Đối tượng (Party)**: chọn đối tượng ở bước 5.1 (cùng party với bản ghi tài xế).
   - **Loại tài khoản**: `member` (chỉ dùng app, không cần đăng nhập web).
   - **Hoạt động**: bật.
4. Nhấn **Lưu**.

### Bước 5.4 — Gán vai trò tài xế

1. Trên tài khoản vừa tạo, mục **Vai trò**, chọn:
   - **XECA - Tài xế XECA** cho tài xế chặng Hà Nội.
   - **XECA - Tài xế đối tác** cho tài xế đối tác (Sao Nghệ, Văn Minh…).
2. Nhấn **Lưu**.

### Kiểm tra

- Tài xế XECA phải xuất hiện khi vận hành **phân công tài xế XECA** (bước 5 nghiệp vụ — `assign_hn`).
- Tài xế đối tác phải xuất hiện khi vận hành **xác nhận yêu cầu** (bước 3 — `confirm`).
- Nếu tài xế không hiện trong danh sách chọn, kiểm tra:
  - Tài khoản có **Hoạt động** không?
  - Party của tài khoản có trùng với bản ghi `tp_driver` không?
  - Vai trò có quyền đúng loại (`kv_driver_xeca` hoặc `kv_driver_3pl`) không?

### Bảng tóm tắt loại tài xế

| Loại | Vai trò gán | Quyền phân biệt | Được gán ở bước | Thao tác trên app |
|---|---|---|---|---|
| Tài xế XECA | XECA - Tài xế XECA | `kv_driver_xeca` | Bước 5 (assign_hn) | Bước 6, 7, 8 |
| Tài xế đối tác | XECA - Tài xế đối tác | `kv_driver_3pl` | Bước 3 (confirm), Bước 16 (chuyến) | Bước 4, 9, 10, 11, 17, 18, 19 |

---

## 6. Quản lý kho trung chuyển

**Đường dẫn:** XECA Kho vận → Kho trung chuyển
**Quyền cần có:** `kv_manage`

### Danh sách kho

- Bên trái hiển thị danh sách kho, **nhóm theo đối tác** (Sao Nghệ, Văn Minh…).
- Cột **"Thiếu cấu hình"** cảnh báo kho chưa đủ thông tin (toạ độ, bán kính, thông tin tờ khai).
- Kho được **tự động tạo** khi Lilog gửi yêu cầu tới mã kho mới. Admin chỉ cần bổ sung thông tin vận hành.

### Cấu hình kho

Nhấn vào kho cần sửa, bên phải hiển thị form:

**Thông tin cơ bản (tự động từ Lilog, không sửa trên XECA):**
- Mã kho, tên kho, đối tác, địa chỉ, toạ độ kho.

**Điểm bàn giao tại bến xe (admin cấu hình):**
- **Tên điểm bàn giao**: ví dụ "Bến xe Nước Ngầm".
- **Toạ độ bến** (`station_lat`, `station_lng`): dùng cho geofence bước 8.
- **Bán kính** (`radius_m`): mặc định 500m. Tài xế XECA phải ở trong bán kính này khi yêu cầu bàn giao (bước 8).

**Thông tin tờ khai gửi hàng (cho bước 9):**
- **Người nhận**: tên, địa chỉ, số CCCD/MST, số điện thoại.
- **Đơn vị vận tải**: tên, địa chỉ, số điện thoại. Nếu để trống, tờ khai ghi "Nhà xe <tên đối tác>".
- **Tuyến**: ví dụ "Hà Nội - Vinh".

**Lưu ý:**
- Toạ độ kho (`lat`, `lng`) dùng cho geofence bước 11 (tài xế đối tác đến kho).
- Kho chưa có toạ độ thì hệ thống **không kiểm tra** geofence (cho phép thao tác mà không cần vị trí).
- Thông tin người gửi (BTCOM) trên tờ khai lấy từ **Cài đặt hệ thống**, không phải từ kho.

---

## 7. Quản lý chuyến giao bưu điện

**Đường dẫn:** XECA Kho vận → Chuyến giao bưu điện
**Quyền cần có:** `kv_view` (xem), `kv_ops_3pl` (tạo/sửa/đóng)

### Tạo chuyến giao

1. Vào **XECA Kho vận → Chuyến giao bưu điện**.
2. Nhấn **Tạo chuyến**.
3. Điền:
   - **Ngày giao**: ngày dự kiến giao bưu điện.
   - **Tài xế**: chọn từ danh sách tài xế đối tác (chỉ hiện tài xế có quyền `kv_driver_3pl`).
   - **Xe**: chọn xe từ danh sách phương tiện.
   - **Tải trọng tối đa** (kg): tổng trọng lượng các yêu cầu gán vào chuyến không được vượt giá trị này.
   - **Ghi chú** (tùy chọn).
4. Nhấn **Lưu**.
5. Chuyến được tạo ở trạng thái **Nháp** (`draft`).

### Gán yêu cầu vào chuyến

Thao tác ở trang **chi tiết yêu cầu** chặng 2:
1. Mở yêu cầu đang ở trạng thái *Đã xác nhận*.
2. Nhấn **Gán chuyến**.
3. Chọn chuyến phù hợp (phải ở trạng thái *Nháp*, chưa vượt tải).
4. Nhấn **Xác nhận**.

### Đóng chuyến

- Sau khi tất cả yêu cầu trong chuyến đã hoàn tất, nhấn **Đóng chuyến**.
- Chuyến đã đóng không thêm yêu cầu được nữa.

---

## 8. Quản lý mẫu in

**Đường dẫn:** Hệ thống → Cài đặt → Mẫu In
**Quyền cần có:** `sys_printable`

### Mẫu tờ khai gửi hàng

- **Danh mục**: `xk.printable.tokhai`
- Hệ thống tạo sẵn mẫu mặc định khi khởi động.
- File mẫu gốc: `modules/xeca-khovan/print-templates/to-khai-gui-hang.xlsx`.

### Sửa mẫu in

1. Vào **Hệ thống → Mẫu In**.
2. Tìm danh mục `xk.printable.tokhai`.
3. Tải mẫu hiện tại về, sửa trên Excel.
4. Tải mẫu mới lên và lưu.

### In tờ khai

- Trên trang **chi tiết yêu cầu**, nút **"In tờ khai"** chỉ hiện khi yêu cầu đã có tờ khai (sau bước 9).
- Chọn định dạng **PDF** hoặc **Excel**.
- Tờ khai có mã QR chứa mã yêu cầu.

---

## 9. Đặt lại mật khẩu và mở khoá tài khoản

### Trên giao diện web

1. Vào **Hệ thống → Người dùng**.
2. Mở tài khoản cần đặt lại.
3. Nhập mật khẩu mới vào trường mật khẩu.
4. Nhấn **Lưu**.

### Bằng dòng lệnh (khi không đăng nhập được web)

```bash
# Đặt mật khẩu cụ thể
node scripts/setup.js passwd -u <username> -p <mật_khẩu_mới>

# Tự sinh mật khẩu ngẫu nhiên (hiển thị trên màn hình)
node scripts/setup.js passwd -u <username>

# Bắt đổi mật khẩu lần đăng nhập tiếp
node scripts/setup.js passwd -u <username> --force-change

# Giữ phiên đang hoạt động (không đăng xuất các thiết bị)
node scripts/setup.js passwd -u <username> -p <pw> --keep-sessions
```

**Lệnh `passwd` cũng:**
- Mở khoá tài khoản bị khoá do nhập sai nhiều lần.
- Huỷ refresh token API (tài xế phải đăng nhập lại trên app).

### Tạo tài khoản admin ban đầu

```bash
node scripts/setup.js admin -u admin -p <mật_khẩu>
```

---

## 10. Giám sát thiết bị tài xế

### Thiết bị đã đăng ký

Bảng `kv_device` lưu thông tin thiết bị tài xế đã đăng ký nhận thông báo đẩy:
- Tên đăng nhập, nền tảng (Android/iOS), phiên bản app, lần hoạt động cuối.
- Một máy nhiều tài khoản (đa tài khoản): mỗi tài khoản một bản ghi riêng.
- Token hỏng (tài xế gỡ app, đổi máy): hệ thống tự xoá khi FCM báo token không hợp lệ.

### Kiểm tra thông báo đẩy

```bash
# Gửi thử thông báo đẩy tới tất cả thiết bị của tài xế
node scripts/xk/test-push.js <username> [request_id]
```

---

## 11. Giám sát thông báo và SLA

### Thông báo trên chi tiết yêu cầu

Trang chi tiết yêu cầu hiển thị **danh sách thông báo** đã gửi cho tài xế:

| Cột | Ý nghĩa |
|---|---|
| Gửi lúc | Thời điểm tạo thông báo |
| Kết quả push | `sent` = đã gửi, `failed` = FCM từ chối, `error` = lỗi mạng, `no_device` = chưa đăng ký máy, `logged` = provider ở chế độ log, `actor` = không gửi vì chính người vừa thao tác |
| Số máy nhận | Số thiết bị nhận thành công |
| Lỗi | Mã lỗi FCM (nếu có) |
| Xem lúc | Thời điểm tài xế mở chi tiết yêu cầu |
| Nhắc lúc | Thời điểm gửi nhắc lại (sau 5 phút) |
| Báo dự phòng lúc | Thời điểm báo người dự phòng (sau 15 phút) |

### Quy trình nhắc tự động

1. **Gửi thông báo**: ngay sau mỗi lần chuyển trạng thái, gửi push cho tài xế có việc tiếp theo.
2. **Sau 5 phút**: nếu tài xế chưa mở chi tiết yêu cầu **và** trạng thái chưa đổi → gửi lại push với tiền tố "Nhắc lại: ".
3. **Sau 15 phút**: nếu vẫn chưa xem → gửi tin Telegram vào nhóm vận hành + push cho **tài khoản dự phòng** (cấu hình ở setting `xeca-khovan.notify.backup.xeca` / `.3pl`).

### Cảnh báo SLA

Hệ thống kiểm tra SLA mỗi 5 phút. Cảnh báo gửi qua Telegram:

| Quy tắc | Điều kiện | Hành động |
|---|---|---|
| `confirm_2h` | Chờ xác nhận > 2 giờ làm việc | Nhắc nhở |
| `confirm_4h` | Chờ xác nhận > 4 giờ làm việc | Cảnh báo XECA |
| `schedule_2h` | Đã xác nhận chặng 1 > 2 giờ chưa đặt lịch | Nhắc tài xế + vận hành |
| `handover_30m` | Chờ bàn giao > 30 phút | Cảnh báo |
| `transit_18h` | Đang vận chuyển > 18 giờ (giờ thực) | Cảnh báo |
| `archive_2d` | Hoàn tất > 2 ngày chưa lưu biên bản | Cảnh báo XECA |

**Giờ làm việc:** 07:00 – 19:00, múi giờ Asia/Ho_Chi_Minh. Ngoài giờ → tính từ 07:00 hôm sau. Riêng `transit_18h` tính giờ thực (24/24).

---

## Phụ lục: Bảng quyền XECA

| Mã quyền | Mô tả | Vai trò thường gán |
|---|---|---|
| `kv_view` | Xem yêu cầu vận chuyển | Tất cả người dùng XECA |
| `kv_integration` | Tích hợp — nhận yêu cầu từ Lilog BTCOM | XECA - Lilog BTCOM |
| `kv_ops_xeca` | Vận hành XECA (phân công tài xế Hà Nội) | Vai trò vận hành XECA |
| `kv_ops_3pl` | Vận hành đối tác (xác nhận, nhập kho, gom chuyến) | Vai trò vận hành đối tác |
| `kv_driver` | Tài xế — đăng nhập app tài xế | Mọi vai trò tài xế |
| `kv_driver_xeca` | Tài xế XECA — chặng Hà Nội (bước 6–8) | XECA - Tài xế XECA |
| `kv_driver_3pl` | Tài xế đối tác — bến, xe khách, kho, giao bưu điện (bước 4, 9–11, 17–19) | XECA - Tài xế đối tác |
| `kv_manage` | Quản trị XECA Kho vận (quản lý kho trung chuyển, xem tất cả) | Admin, quản trị viên XECA |

### Quyền hệ thống Lilog (dùng cho quản trị)

| Mã quyền | Mô tả |
|---|---|
| `model_user_write` | Quản lý người dùng |
| `model_role_write` | Quản lý vai trò |
| `model_settings_write` | Sửa cài đặt hệ thống |
| `sys_manage` | Quản trị hệ thống (đối tượng, Service Provider, log) |
| `sys_printable` | Quản lý mẫu in |

---

*Tài liệu sinh từ mã nguồn module xeca-khovan và hệ thống Lilog.*

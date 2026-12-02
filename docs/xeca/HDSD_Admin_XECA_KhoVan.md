# HƯỚNG DẪN SỬ DỤNG DÀNH CHO QUẢN TRỊ — XECA KHO VẬN

**Phiên bản:** 1.2 · **Ngày:** 02/12/2026

**Mới trong bản 1.2:** thiết lập báo Lilog khi tài xế XECA báo thiếu ở bước 7, và cách xử lý khi bản mới không khởi động được (mục 15).

**Mới trong bản 1.1:** quyền theo từng bước và 6 vai trò mặc định (mục 4); người thuộc kho trung chuyển — tách dữ liệu giữa các đối tác (mục 6); nhóm Telegram theo kho (mục 6, 12); thông báo trên chuông web (mục 11); lưu ảnh lên kho lưu trữ ngoài (mục 13); tài khoản demo (mục 14).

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
12. [Cấu hình Telegram](#12-cấu-hình-telegram)
13. [Lưu ảnh và file đính kèm](#13-lưu-ảnh-và-file-đính-kèm)
14. [Tài khoản demo](#14-tài-khoản-demo)
15. [Thiết lập báo Lilog và khi bản mới không khởi động được](#15-thiết-lập-báo-lilog-và-khi-bản-mới-không-khởi-động-được)
16. [Phụ lục: Bảng quyền XECA](#phụ-lục-bảng-quyền-xeca)

---

## 1. Tổng quan quyền hạn

Hệ thống kế thừa phân quyền theo **vai trò** (role) của Lilog: mỗi vai trò là một bộ quyền, người dùng được gán một hoặc nhiều vai trò.

Ở XECA Kho vận, **mỗi bước của quy trình 20 bước là một quyền riêng** (vd `kv_b12_stock_in` — *b12 · Nhập kho trung chuyển*). Vai trò chỉ là bộ quyền tạo sẵn; muốn chia việc khác đi (vd thủ kho chỉ nhập kho) thì tạo vai trò mới với đúng quyền cần, không phải sửa phần mềm.

**Ba quy tắc:**
1. **Có quyền của bước thì làm được bước đó** — với bước của vận hành, không phân biệt người đó là ai.
2. **Bước của tài xế** (4, 6–11, 17–19) thêm điều kiện: phải là **tài xế được giao** cho yêu cầu đó.
3. **Mỗi người chỉ thấy dữ liệu trong phạm vi của mình:** người được gán vào kho trung chuyển (người của đối tác) chỉ thấy đơn, chuyến, tài xế của kho đó (mục 6); vận hành XECA không gán kho thấy tất cả.

| Nhóm người dùng | Vai trò mặc định | Bước |
|---|---|---|
| Vận hành XECA | XECA - Vận hành XECA | 5 (+ xem mọi kho) |
| Vận hành đối tác | XECA - Vận hành đối tác | 3, 12, 15, 16, 17 (in tờ khai), 20 |
| Tài xế XECA | XECA - Tài xế XECA | 6, 7, 8 |
| Tài xế đối tác | XECA - Tài xế đối tác | 4, 9, 10, 11, 17 (xuất kho), 18, 19 |
| Tài khoản tích hợp Lilog | XECA - Lilog BTCOM | 1, 14 |
| Quản trị XECA | XECA - Quản trị | Mọi quyền |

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
- **Kho trung chuyển** — Quản lý kho, người thuộc kho, nhóm Telegram, cấu hình tờ khai (quyền `kv_manage`)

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

Hệ thống **tự tạo / bổ sung** 6 vai trò mỗi lần khởi động. Vai trò đã có thì chỉ **thêm quyền còn thiếu** — quyền anh/chị tự thêm hoặc tự bớt được giữ nguyên.

| Vai trò | Quyền |
|---|---|
| **XECA - Vận hành XECA** | Xem, xem mọi chủ hàng, b5 phân công tài xế XECA |
| **XECA - Vận hành đối tác** | Xem, b3 (xác nhận / từ chối / đổi tài xế), b12 nhập kho, b15 (xác nhận / từ chối / đề xuất đổi lô), b16 (gắn / gỡ chuyến, tạo / sửa / đóng chuyến), b17 in tờ khai, b20 lưu trữ |
| **XECA - Tài xế XECA** | Xem, dùng app tài xế, b6 (nhận / từ chối việc), b7, b8 |
| **XECA - Tài xế đối tác** | Xem, dùng app tài xế, b4, b9 (nhận / từ chối tại bến), b10, b11, b17 xuất kho, b18, b19 |
| **XECA - Lilog BTCOM** | Xem, b1/b14 nhận yêu cầu từ Lilog |
| **XECA - Quản trị** | Mọi quyền `kv_*` |

### Tạo vai trò theo nhu cầu

Ví dụ **thủ kho đối tác chỉ nhập kho**:
1. Vào **Hệ thống → Vai trò → Tạo mới**, đặt tên "Sao Nghệ - Thủ kho".
2. Chỉ đánh dấu: *Xem yêu cầu, chuyến của chủ hàng được gán* và *b12–b13 · Nhập kho trung chuyển*.
3. Lưu, gán cho người dùng, rồi **gán người đó vào kho** (mục 6) để chỉ thấy đơn của kho mình.

Danh sách đầy đủ các quyền: [Phụ lục](#phụ-lục-bảng-quyền-xeca).

### Gán vai trò cho người dùng

1. Vào **Hệ thống → Người dùng**, mở tài khoản.
2. Ở mục **Vai trò**, chọn vai trò. Một người có thể có nhiều vai trò.
3. Nhấn **Lưu**. Quyền có hiệu lực khi người dùng tải lại trang.

**Không gán cùng lúc** "XECA - Tài xế XECA" và "XECA - Tài xế đối tác" cho một người — một tài xế chỉ thuộc một bên.

### Quyền cũ (trước 15/10/2026)

- Hệ thống đã **tự chuyển** các quyền cũ (`kv_ops_xeca`, `kv_ops_3pl`, `kv_driver_xeca`, `kv_driver_3pl`, `kv_integration`) trên mọi vai trò sang quyền theo bước tương ứng — người dùng không mất khả năng thao tác.
- Vai trò cũ **"XECA - Tài xế"** (chỉ "dùng app tài xế") không làm được bước nào; hệ thống ghi cảnh báo trong log nếu còn người được gán. Chuyển họ sang vai trò tài xế XECA hoặc tài xế đối tác.
- Tài khoản tích hợp có thể đã nhận nhiều quyền vận hành từ vai trò cũ — nên rút về chỉ còn *Xem* và *b1 nhận yêu cầu* (hoặc dùng vai trò "XECA - Lilog BTCOM") để không nhận thông báo vận hành.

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

1. Trên tài khoản vừa tạo, mục **Vai trò**, chọn **một** trong hai:
   - **XECA - Tài xế XECA** cho tài xế chặng Hà Nội.
   - **XECA - Tài xế đối tác** cho tài xế đối tác (Sao Nghệ, Văn Minh…).
2. Nhấn **Lưu**.

### Bước 5.5 — Gán tài xế đối tác vào kho trung chuyển

Chỉ với **tài xế đối tác**: vào **Kho trung chuyển**, chọn kho của đối tác → **Người thuộc kho** → thêm tài xế → **Lưu người thuộc kho** (mục 6).

- Kho **đã có tài xế** thì ở bước 3 và 16 chỉ chọn được tài xế thuộc kho đó — tài xế chưa gán sẽ **không hiện**.
- **Không** gán tài xế XECA vào kho: người thuộc kho được coi là người của đối tác và **không hiện** ở bước 5.

### Kiểm tra

- Tài xế XECA phải xuất hiện khi vận hành XECA **phân công tài xế XECA** (bước 5).
- Tài xế đối tác phải xuất hiện khi vận hành đối tác **xác nhận yêu cầu** (bước 3) của kho mình.
- Tài xế không hiện trong danh sách chọn, kiểm tra:
  - Tài khoản có **Hoạt động** không? Party của tài khoản trùng với bản ghi tài xế không?
  - Vai trò có quyền đúng bước không (tài xế XECA: *b7 · Nhận hàng tại kho tổng*; tài xế đối tác: *b9 · Đối tác nhận hàng tại bến*; tài xế chuyến: *b17 · Xuất kho trung chuyển*)?
  - Tài xế đối tác: đã được gán vào **đúng kho** chưa? Tài xế XECA: có bị gán nhầm vào kho nào không?

### Bảng tóm tắt loại tài xế

| Loại | Vai trò | Người thuộc kho? | Được chọn ở bước | Thao tác trên app |
|---|---|---|---|---|
| Tài xế XECA | XECA - Tài xế XECA | **Không** | 5 | 6, 7, 8 |
| Tài xế đối tác | XECA - Tài xế đối tác | **Có** — kho của đối tác | 3, 16 (chuyến) | 4, 9, 10, 11, 17, 18, 19 |

Tài xế chỉ thao tác được trên việc **được giao cho chính mình** — tài xế khác không bấm thay được.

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

**Thông báo:**
- **Nhóm Telegram của đối tác (chat_id)**: tin về các yêu cầu của kho này gửi vào nhóm này, kèm nhóm vận hành XECA. Cách lấy chat_id: mục 12.

**Lưu ý:**
- Toạ độ kho (`lat`, `lng`) dùng cho geofence bước 11 (tài xế đối tác đến kho).
- Kho chưa có toạ độ thì hệ thống **không kiểm tra** geofence (cho phép thao tác mà không cần vị trí).
- Thông tin người gửi (BTCOM) trên tờ khai lấy từ **Cài đặt hệ thống**, không phải từ kho.

### Người thuộc kho — tách dữ liệu giữa các đối tác

Nhiều đối tác (Sao Nghệ, Văn Minh…) cùng chạy hàng của BTCOM. **Người thuộc kho** quyết định ai là người của đối tác nào:

1. Chọn kho → khối **Người thuộc kho**.
2. Gõ tên hoặc username vào ô tìm → **Tìm** → bấm **+ tên** để thêm. Bấm **Bỏ** để gỡ.
3. Bấm **Lưu người thuộc kho**. Mỗi lần lưu được ghi nhật ký (ai sửa, trước và sau).

**Gán ai:** vận hành đối tác, thủ kho, tài xế đối tác của kho đó. **Không gán** vận hành XECA và tài xế XECA.

**Tác dụng:**

| Người | Thấy / làm được |
|---|---|
| Đã gán vào kho | Chỉ yêu cầu, chuyến, tài xế **của kho đó** (mọi chủ hàng trong kho). Mở đơn kho khác báo *Không tìm thấy* |
| Không gán kho | Như trước: vận hành XECA (quyền xem mọi chủ hàng) thấy tất cả; người chỉ có quyền "Xem" thấy theo chủ hàng được gán |

Kho **chưa gán ai** thì mọi thứ chạy như trước khi có tính năng này. Nên gán đủ người của đối tác trước khi có đối tác thứ hai.

---

## 7. Quản lý chuyến giao bưu điện

**Đường dẫn:** XECA Kho vận → Chuyến giao bưu điện
**Quyền cần có:** Xem; *b16 · Tạo, sửa, đóng chuyến giao bưu điện* để tạo / sửa / đóng

### Tạo chuyến giao

1. Vào **XECA Kho vận → Chuyến giao bưu điện**.
2. Điền ở khối **Tạo chuyến**:
   - **Kho trung chuyển**: người thuộc một kho thì tự chọn kho đó.
   - **Ngày giao**.
   - **Tài xế (đối tác)**: chỉ tài xế chuyến của kho đã chọn; kho có một tài xế thì tự chọn.
   - **Xe**, **Tải trọng** (để trống = theo xe), **Ghi chú** (hướng tuyến).
3. Nhấn **Tạo chuyến**. Chuyến ở trạng thái **Nháp**.

Vận hành đối tác cũng tạo được chuyến **ngay ở chi tiết yêu cầu** khi gắn chuyến (bước 16) — xem HDSD 20 bước.

### Gán yêu cầu vào chuyến

Ở **chi tiết yêu cầu** chặng 2 đang *Đã xác nhận* → **Gán vào chuyến giao** → chọn chuyến nháp **cùng kho** (chưa vượt tải) → **Xác nhận**.

### Đóng chuyến

- Nhấn **Chốt chuyến** khi không thêm yêu cầu nữa. Chuyến đã chốt không thêm yêu cầu được.
- Người của đối tác chỉ thấy và chốt được chuyến của kho mình. Chuyến tạo trước 15/10/2026 (chưa có kho) chỉ vận hành XECA thấy.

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

### Thông báo cho vận hành (chuông web)

- Khi đơn có việc của vận hành (xác nhận, phân công tài xế XECA, nhập kho, gắn chuyến, in tờ khai, lưu trữ), hệ thống gửi thông báo lên **chuông** cho người **có quyền làm việc đó** và **thuộc kho của đơn** (vận hành XECA: mọi kho).
- Người nhận được tính theo **vai trò** — quyền admin ngầm định không tính, nên admin chỉ nhận khi vai trò của họ có quyền đó.
- Không có ai nhận: vận hành XECA nhận cảnh báo "KHÔNG có tài khoản vận hành nào nhận việc…" → kiểm tra vai trò và người thuộc kho.
- Sau **5 phút** chưa ai đọc và đơn vẫn chờ: nhắc **một lần** qua Telegram (nhóm XECA + nhóm của kho), kèm tên người chưa đọc.

### Quy trình nhắc tự động (tài xế)

1. **Gửi thông báo**: ngay sau mỗi lần chuyển trạng thái, gửi push cho tài xế **được giao** việc tiếp theo.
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

## 12. Cấu hình Telegram

Tin Telegram gửi vào **nhóm vận hành XECA** và **nhóm của từng kho trung chuyển**. Chưa cấu hình thì hệ thống bỏ qua, không lỗi.

1. **Tạo bot:** trên Telegram chat với **@BotFather** → `/newbot` → lưu **token**.
2. **Khai báo bot:** *Hệ thống → Service Providers* → tạo bản ghi **id `telegram`**, class **`telegram`**, cấu hình:
   ```json
   {"baseURL": "https://api.telegram.org", "token": "<TOKEN>", "webhook_token": "", "parse_mode": "Markdown"}
   ```
3. **Thêm bot vào các nhóm** (nhóm XECA và nhóm của từng đối tác).
4. **Nhóm của kho** — ở màn *Kho trung chuyển*, chọn kho:
   - **Ghép nhóm** (khuyên dùng): bấm **Ghép nhóm** → màn hình hiện lệnh `/pair@<tên bot> <mã 6 số>` → dán lệnh vào nhóm Telegram trong **10 phút** → bot trả lời "✅ Đã ghép nhóm này với kho trung chuyển …" và chat_id tự điền.
   - Hoặc **Tìm nhóm**: liệt kê các nhóm bot thấy trong 24 giờ qua → **Chọn** → **Lưu**. Nhóm không hiện: gõ `/chatid@<tên bot>` trong nhóm rồi bấm **Tìm nhóm** lại.
5. **Nhóm vận hành XECA:** dùng **Tìm nhóm** để lấy chat_id rồi đặt vào setting **`xeca-khovan.telegram.ops_group`** (*Hệ thống → Cài đặt*).
6. **Mạng:** máy chủ phải gọi được `api.telegram.org`.

---

## 13. Lưu ảnh và file đính kèm

Ảnh tài xế chụp, file đính kèm, mẫu in mặc định lưu trên đĩa máy chủ. Khi chạy nhiều máy chủ (production), phải lưu lên **kho lưu trữ ngoài** (Google Cloud Storage, AWS S3 hoặc MinIO):

- *Hệ thống → Service Providers* → tạo bản ghi **id `file-storage`**, class **`object-storage`**:
  ```json
  {"driver": "minio", "endPoint": "<máy chủ>", "port": 443, "useSSL": true, "region": "us-east-1",
   "accessKey": "<khoá>", "secretKey": "<bí mật>", "bucket": "<bucket>", "prefix": "", "signedUrlTtl": 900}
  ```
  `driver` là `gcs`, `s3` hoặc `minio`. Bucket phải tạo trước. Bấm **Test** để kiểm tra ghi → đọc → ký URL → xoá.
- Khoảng 1 phút sau, mọi máy chủ chuyển sang lưu ngoài. Ảnh cũ vẫn mở được; muốn đẩy ảnh cũ lên bucket: `node scripts/xk/storage-sync.js --dryrun` rồi chạy không `--dryrun`.
- Khi lưu ngoài, **trình quản lý file (elFinder) tắt**; ô chọn ảnh đại diện tải thẳng lên máy chủ.

---

## 14. Tài khoản demo

Tạo nhanh mỗi vai trò mặc định một tài khoản để thử (`demo.vanhanh-xeca`, `demo.vanhanh-doitac`, `demo.taixe-xeca`, `demo.taixe-doitac`, `demo.lilog`, `demo.quantri`):

```bash
node scripts/xk/demo.js --yes --hub <MÃ_KHO>          # mật khẩu ngẫu nhiên, in ra 1 lần
node scripts/xk/demo.js --yes --reset --password '<mk>' # đặt lại mật khẩu
```

- `--hub`: gán vận hành đối tác + tài xế đối tác demo vào kho đó.
- Chạy lại nhiều lần an toàn (đã có thì giữ nguyên). Trên DB không phải `*_test` phải có `--yes`.

---

## 15. Thiết lập báo Lilog và khi bản mới không khởi động được

### 15.1. Báo Lilog khi tài xế XECA báo thiếu ở bước 7 (`xeca-khovan.lilog.pickup_shortage_events`)

Sửa ở Hệ thống → Thiết lập. Khi tài xế XECA nhận hàng ở kho tổng (bước 7) mà nhập số thực nhận **ít hơn** số đã xuất (ít nhất một dòng, không phải
mọi dòng đều bằng 0 thì vẫn gửi như thường), XECA có báo sang Lilog hay không tuỳ giá trị:

| Giá trị | XECA làm gì | Lilog làm gì (theo thiết lập của Lilog) | Cảnh báo khi Lilog chưa trả lời |
|---|---|---|---|
| `off` (mặc định) | Không gửi gì — như trước | — | — |
| `approve` | Gửi sự kiện báo thiếu, khoá nhận hàng chờ Lilog | Thủ kho bấm "Duyệt nhập lại" hoặc "Không đồng ý" | Sau 15 phút |
| `auto` | Gửi sự kiện báo thiếu, khoá nhận hàng chờ Lilog | Lilog tự nhập lại ngay dưới tài khoản dịch vụ | Sau 5 phút |

- **Luôn đặt giống** thiết lập `integ.xeca.pickup_shortage_mode` của Lilog. XECA dựa vào giá trị của mình để chọn mốc cảnh báo và lời thông báo;
  hai bên lệch nhau thì cảnh báo sai mốc hoặc sai lời.
- **Chỉ bật** sau khi Lilog đã cài gói integ-XECA nhận được sự kiện `transport_request.pickup_shortage` (gói 2.0.0 trở lên). Thứ tự bật và cách
  quay lui: ghi chú phát hành YCBS-03 đợt 1, mục J.3 và J.5.
- Lilog "Không đồng ý" (bắt buộc lý do): XECA mở khoá nhận hàng, báo tài xế XECA và nhóm Telegram XECA, BTCOM. Mọi dòng bằng 0: Lilog nhập lại toàn
  bộ, XECA khoá nhận hàng và báo BTCOM huỷ đơn.

### 15.2. Bản mới không khởi động được

Từ YCBS-03 đợt 2, máy chủ XECA chỉ mở cổng web **sau khi** sáu bước cài đặt xong: `thiết lập` → `mẫu in tờ khai` → `mẫu in phiếu xuất kho` →
`bảng giá mặc định` → `quyền vai trò` → `bộ kết nối mặc định`. Một bước lỗi thì máy chủ **thoát với mã lỗi 1, không mở cổng**. Trên production,
bản đang chạy vẫn phục vụ (bản mới không bao giờ "sẵn sàng"); `deploy/gcp/deploy.sh` báo "Rollout chưa xong" sau 10 phút.

Tìm bước lỗi:
```bash
kubectl -n xeca-khovan get pods -l app=xeca-khovan
kubectl -n xeca-khovan logs <tên vùng chứa mới> --previous | grep 'xeca-khovan'
```
Đọc dòng `xeca-khovan install failed ở bước "…"`: trường `step` là bước lỗi, `err` là lỗi gốc, `code` là mã lỗi cơ sở dữ liệu. Các dòng "xong
bước" phía trên cho biết bước nào đã xong. Quay lại bản cũ bằng `deploy/gcp/deploy.sh --rollback`, gửi dòng nhật ký cho nhóm phát triển.

Lỗi kết nối tạm thời tới cơ sở dữ liệu hoặc Redis trong lúc cài đặt không làm dừng máy chủ (dòng nhật ký có `"transient":true`); khởi động lại khi
kết nối ổn định để các bước bị bỏ chạy lại. Chi tiết: ghi chú phát hành YCBS-03 đợt 2, mục K.

---

## Phụ lục: Bảng quyền XECA

### Quyền theo bước

| Quyền | Bước · thao tác | Vai trò mặc định |
|---|---|---|
| `kv_b01_ingest` | b1/b14 · Nhận, sửa, huỷ yêu cầu từ Lilog BTCOM | Lilog BTCOM |
| `kv_b03_confirm`, `kv_b03_reject`, `kv_b03_reassign_sn` | b3 · Xác nhận / từ chối / đổi tài xế đối tác | Vận hành đối tác |
| `kv_b04_schedule` | b4 · Tài xế đối tác hẹn giờ lấy hàng | Tài xế đối tác |
| `kv_b05_assign_hn` | b5 · Phân công tài xế XECA | Vận hành XECA |
| `kv_b06_accept_hn`, `kv_b06_decline_hn` | b6 · Tài xế XECA nhận / từ chối việc | Tài xế XECA |
| `kv_b07_pick_up` | b7 · Nhận hàng tại kho tổng BTCOM | Tài xế XECA |
| `kv_b08_request_handover` | b8 · Yêu cầu bàn giao tại bến | Tài xế XECA |
| `kv_b09_receive_handover`, `kv_b09_refuse_handover` | b9 · Nhận / từ chối nhận tại bến | Tài xế đối tác |
| `kv_b10_start_transit` | b10 · Bắt đầu chở về kho trung chuyển | Tài xế đối tác |
| `kv_b11_request_stock_in` | b11 · Tới kho, yêu cầu nhập | Tài xế đối tác |
| `kv_b12_stock_in` | b12–b13 · Nhập kho trung chuyển | Vận hành đối tác |
| `kv_b15_confirm`, `kv_b15_reject`, `kv_b15_propose_lot_change` | b15 · Xác nhận / từ chối / đề xuất đổi lô | Vận hành đối tác |
| `kv_b16_assign_trip`, `kv_b16_unassign_trip` | b16 · Gắn / gỡ yêu cầu khỏi chuyến | Vận hành đối tác |
| `kv_b16_manage_trip` | b16 · Tạo, sửa, đóng chuyến | Vận hành đối tác |
| `kv_b17_mark_printed` | b17 · In tờ khai | Vận hành đối tác |
| `kv_b17_ship` | b17 · Xuất kho trung chuyển | Tài xế đối tác |
| `kv_b18_deliver` | b18 · Giao bưu điện | Tài xế đối tác |
| `kv_b19_complete` | b19 · Hoàn tất, nộp biên bản | Tài xế đối tác |
| `kv_b20_archive` | b20 · Lưu trữ | Vận hành đối tác |

### Quyền chung

| Quyền | Ý nghĩa |
|---|---|
| `kv_view` | Xem yêu cầu, chuyến của chủ hàng được gán (người thuộc kho: mọi chủ hàng của kho) |
| `kv_view_all` | Xem yêu cầu, chuyến của mọi chủ hàng (người thuộc kho vẫn chỉ trong kho của mình) |
| `kv_driver` | Dùng app tài xế — thấy việc được giao cho mình |
| `kv_manage` | Quản trị cấu hình: kho trung chuyển, người thuộc kho, nhóm Telegram, outbox, thiết bị |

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

# Hướng dẫn sử dụng Module Loyalty

Tài liệu này hướng dẫn người dùng cuối (admin/vận hành) các bước sử dụng module tích điểm (Loyalty) trong Lilog.

---

## 1. Yêu cầu trước khi bắt đầu

### 1.1. Phân quyền cần có
Vào **Quản trị → Người dùng / Nhóm quyền**, gán cho user/nhóm các quyền sau (tuỳ vai trò):

| Quyền | Mô tả | Dành cho |
|---|---|---|
| `loyalty_view` | Truy cập module | Mọi user dùng Loyalty |
| `loyalty_program` | Tạo/sửa chương trình | Marketing, vận hành CTKM |
| `loyalty_tier` | Cấu hình hạng thành viên | Admin |
| `loyalty_point_type` | Cấu hình loại điểm | Admin |
| `loyalty_member_view` | Xem danh sách thành viên | CSKH, kế toán |
| `loyalty_adjust` | Cộng/trừ điểm thủ công + import | CSKH có quyền duyệt |
| `loyalty_manage` | Quản trị tổng | Admin |
| `loyalty_all_storer` | Xem toàn bộ chủ hàng | Admin trung tâm |

> Mặc định, quyền truy cập chủ hàng (`wh.storer.user.has_access`) ràng buộc tất cả thao tác — chỉ thao tác được trên chủ hàng user có quyền.

### 1.2. Cấu hình hệ thống
Vào **Quản trị → Cài đặt hệ thống**, kiểm tra các key:

| Key | Mặc định | Khi nào chỉnh |
|---|---|---|
| `loyalty.order_trigger.default_status` | `7` (Hoàn thành) | Đổi nếu muốn tích điểm ở trạng thái khác (4=Duyệt, 5=Xuất kho) |
| `loyalty.maturity_days` | `0` | Số ngày chờ điểm có hiệu lực (vd: 7 — chống huỷ đơn) |
| `loyalty.expires_days` | `0` | Số ngày hết hạn điểm (vd: 365) |
| `loyalty.scheduler.cron` | `0 1 * * *` | Giờ chạy job sinh nhật / hết hạn hàng ngày |
| `loyalty.inactive_clear_months` | `12` | Số tháng không phát sinh điểm → clear (0 = tắt) |

---

## 2. Thiết lập cơ bản (1 lần / chủ hàng)

Trình tự khuyến nghị: **Loại điểm → Hạng thành viên → Chương trình**.

### Bước 2.1 — Tạo Loại điểm
**Menu:** `Loyalty → Cài đặt → Loại điểm` (`/admin/loyalty/point_types/list`)

1. Nhấn **+ Thêm**
2. Khai báo:
   - **Mã** (`code`): vd `BTNET_PT` — dùng cho import Excel
   - **Tên**: vd "Điểm BTNet"
   - **Chủ hàng** (`owner`): chọn chủ hàng hoặc để trống = **điểm global** (balance theo customer, dùng chung mọi chủ hàng)
   - **Đơn vị hiển thị**: vd "điểm"
3. **Lưu**.

> **Lưu ý:** Loại điểm gắn `owner` thì balance theo `(owner, customer)` — mỗi chủ hàng có sổ điểm riêng. Loại điểm `owner = NULL` thì balance theo `customer` (toàn hệ thống).

### Bước 2.2 — Tạo Hạng thành viên (Tier)
**Menu:** `Loyalty → Cài đặt → Hạng thành viên`

Mỗi hạng gắn với **1 loại điểm** và có **ngưỡng điểm tối thiểu**.

1. **+ Thêm**
2. Khai báo:
   - **Tên**: vd "Bạc", "Vàng", "Kim cương"
   - **Loại điểm**: chọn loại điểm vừa tạo
   - **Điểm tối thiểu** (`min_points`): vd Bạc=0, Vàng=1000, Kim cương=5000
   - **Mô tả ưu đãi**: tuỳ chọn
3. **Lưu**.

> Hệ thống **tự cập nhật hạng** sau mỗi giao dịch điểm. Không cần can thiệp tay.

### Bước 2.3 — Tạo Chương trình tích điểm
**Menu:** `Loyalty → Chương trình` (`/admin/loyalty/programs/list`)

1. **+ Thêm chương trình**
2. **Thông tin chung:**
   - **Tên chương trình**
   - **Chủ hàng**
   - **Hiệu lực từ / đến**: thời gian áp dụng
   - **Logic điều kiện**: `AND` (đủ tất cả) hoặc `OR` (đủ 1 trong các điều kiện)
3. **Trigger** — chọn 1 trong:
   - `order_created` — khi đơn hàng đạt trạng thái cấu hình
   - `birthday` — sinh nhật khách hàng (chạy 1 lần/ngày)
   - `established_date` — ngày thành lập KH (1 lần/ngày)
   - `manual` — chỉ chạy khi chương trình khác gọi (qua reward `run_program`)
4. **Điều kiện** (có thể thêm nhiều): xem mục 3
5. **Phần thưởng** (có thể thêm nhiều): xem mục 4
6. **Lưu & Kích hoạt**.

---

## 3. Cấu hình Điều kiện (Conditions)

Mỗi chương trình có 0..N điều kiện. Khi đủ theo logic AND/OR, chương trình tính phần thưởng.

| Loại điều kiện | Mô tả | Tham số UI cần điền |
|---|---|---|
| **Nhóm khách hàng** | KH thuộc nhóm | Chọn nhóm khách hàng |
| **Hạng thành viên** | Đang ở hạng nào | Chọn 1+ tier |
| **Sản phẩm** | Đơn có chứa SP | Chọn 1+ sản phẩm |
| **Nhóm sản phẩm** | Đơn có chứa SP thuộc nhóm | Chọn 1+ category |
| **Combo sản phẩm** | Loại SP trong đơn | `any_combo` / `only_combo` / ... |

---

## 4. Cấu hình Phần thưởng (Rewards)

Mỗi chương trình có 1..N phần thưởng. Khi điều kiện thoả, tất cả phần thưởng đều được tính.

| Loại phần thưởng | Cách tính | Tham số UI cần điền |
|---|---|---|
| **Điểm cố định** | Tặng N điểm/lần | Số điểm |
| **Theo giá trị đơn** | `floor(total / per_amount) × points_per_step` | Bước giá trị, điểm/bước, [tối đa], [chọn field: total/subtotal] |
| **Theo giá trị SP cụ thể** | Tương tự nhưng chỉ tính trên các SP chọn | SP, bước, điểm/bước, [tính cả discount?] |
| **Theo giá trị combo** | Chỉ tính trên SP combo | Bước, điểm/bước, [tối đa] |
| **Chạy chương trình khác** | Delegation — call sang chương trình `manual` khác | Chọn chương trình đích |

> Mỗi phần thưởng gắn với **1 loại điểm** (mặc định lấy loại điểm của tier hoặc cấu hình tại reward).

---

## 5. Quản lý Thành viên & Điểm

### 5.1. Danh sách thành viên
**Menu:** `Loyalty → Thành viên` (`/admin/loyalty/members/list`)

Mỗi dòng = cặp `(chủ hàng, khách hàng)`. Hiển thị: tên KH, hạng, **điểm khả dụng**, **điểm chờ**, **tổng tích luỹ**.

- **Bộ lọc:** theo chủ hàng, hạng, khoảng điểm, ngày tham gia
- **Tìm kiếm:** theo mã/tên khách hàng

### 5.2. Chi tiết thành viên
Click 1 dòng → trang chi tiết:
- Thông tin KH + hạng hiện tại
- 3 số dư: **khả dụng** / **chờ mature** / **tổng cộng**
- **Lịch sử giao dịch**: append-only, mới nhất trên cùng
- **Lịch sử hạng**: lên/xuống hạng
- Nút **Điều chỉnh** (yêu cầu quyền `loyalty_adjust`) — xem mục 6

### 5.3. Ý nghĩa các cột số dư
| Cột | Công thức | Khi nào dùng |
|---|---|---|
| Khả dụng | `SUM(remaining)` đã mature + chưa expire | Để **tiêu** (đổi quà, trừ điểm) |
| Chờ | `SUM(remaining)` chưa mature | Theo dõi điểm đang chờ |
| Tổng tích luỹ | `balance_after` của giao dịch mới nhất | Báo cáo, xét tier |

---

## 6. Điều chỉnh điểm thủ công

Yêu cầu quyền `loyalty_adjust`. Mọi thao tác **không idempotent** — chạy lại sẽ cộng/trừ tiếp.

### 6.1. Điều chỉnh từng người (qua UI)
1. Vào **chi tiết thành viên** → nút **Điều chỉnh**
2. Modal:
   - **Loại điểm**: chọn
   - **Số điểm**: dương = cộng, âm = trừ
   - **Ghi chú**: lý do (lưu vào meta)
   - **Hạn dùng** (tuỳ chọn): ngày hết hạn áp riêng cho khoản này
3. **Xác nhận** → tạo bút toán ngay, hiệu lực tức thời.

> Khi **trừ điểm**, hệ thống kiểm tra điểm khả dụng theo FEFO (trừ khoản hết hạn sớm trước). Báo lỗi nếu không đủ.

### 6.2. Import điểm hàng loạt (Excel)
**Menu:** `Loyalty → Import điểm` (đường dẫn `loyalty-import`)

1. Bấm **Tải template mẫu**
2. Điền theo cột:

   | Cột | Bắt buộc | Ghi chú |
   |---|---|---|
   | `owner_code` | ✓ | Mã `wh.storer.code` — user phải có quyền chủ hàng này |
   | `customer_code` | ✓ | Mã `wh.customer.code` — tự tạo member nếu chưa có |
   | `point_type_code` | ✓ | Mã loại điểm (ưu tiên của chủ hàng, fallback global) |
   | `points` | ✓ | Số nguyên — dương cộng, âm trừ |
   | `note` |  | Ghi chú |
   | `expires_at` |  | Ngày hết hạn (YYYY-MM-DD) |

3. **Upload file → Preview → Xác nhận**
4. Hệ thống xử lý theo từng dòng, báo cáo dòng lỗi (nếu có).

> ⚠️ **Không idempotent**: import lại cùng file → cộng/trừ thêm 1 lần nữa. Tách file đã import vào thư mục riêng để tránh nhầm.

---

## 7. Vận hành — Các flow chính

### 7.1. Tích điểm tự động khi có đơn hàng
1. KH lên đơn → đơn chuyển sang trạng thái **Hoàn thành** (status = `loyalty.order_trigger.default_status`)
2. Worker bắt event `sale.order:update` → tìm các chương trình `order_created` active của chủ hàng
3. Đánh giá điều kiện → tính reward → cộng điểm vào sổ
4. Tự động cập nhật hạng thành viên (nếu vượt ngưỡng)

**Idempotency:** mỗi cặp `(program, order, reward)` chỉ award đúng 1 lần (unique index trên `event_ref`). Nếu đơn bị set lại trạng thái, **không cộng lặp**.

### 7.2. Tích điểm sinh nhật / ngày thành lập
- Job chạy hàng ngày theo `loyalty.scheduler.cron` (mặc định 1h sáng)
- Quét `wh_customer.birthday` / `wh_customer.established_at` khớp ngày hôm nay
- Award điểm theo các chương trình `birthday` / `established_date` active

### 7.3. Hết hạn điểm
- Job daily chạy `expire_points()`: với mỗi TX `expires_at <= NOW()` và `remaining > 0` → tạo TX `EXPIRY_DEDUCT` trừ phần còn lại
- Idempotent qua `event_ref = expiry:${tx_id}`

### 7.4. Hoàn đơn (trả hàng)
- Worker bắt `sale.order.return:update` → tự trừ điểm tương ứng đơn gốc
- Ưu tiên trừ vào TX của đơn gốc (`source_tx`), tránh ảnh hưởng FEFO của các đơn khác

---

## 8. Các trường hợp đặc biệt cần lưu ý

| Tình huống | Hệ thống xử lý | Việc của vận hành |
|---|---|---|
| Đơn về `Hoàn thành` rồi đổi sang `Huỷ` sau khi đã award | KHÔNG tự thu hồi điểm | Vào *Điều chỉnh* trừ tay, ghi chú |
| KH chưa từng có member | Tự tạo khi award/import | Không cần tạo trước |
| Trừ điểm khi không đủ khả dụng | Báo lỗi, không ghi nhận | Kiểm tra điểm khả dụng trước |
| Maturity > 0 — KH yêu cầu dùng ngay | Điểm vẫn nằm "chờ" | Dùng *Điều chỉnh* tạo bút toán matures_at = now |
| Lặp chương trình do user cấu hình sai | Idempotency chặn cùng order, không chặn 2 chương trình khác nhau | Kiểm tra chồng chéo điều kiện |

---

## 9. Trouble-shooting nhanh

| Triệu chứng | Nguyên nhân thường gặp | Cách kiểm tra |
|---|---|---|
| Đơn hoàn thành không lên điểm | Chương trình hết hạn / sai trigger status / điều kiện không thoả | Mở chương trình → check hiệu lực + status; test 1 KH với điều kiện đơn giản |
| Số dư khả dụng < tổng tích luỹ nhiều | Có TX `EXPIRY_DEDUCT` (điểm hết hạn) | Xem lịch sử giao dịch của thành viên |
| Import báo "không có quyền chủ hàng" | User chưa được gán access storer trong file | Bổ sung quyền hoặc bỏ dòng đó |
| Hạng không lên dù đủ điểm | Tier gắn loại điểm khác | Check Tier dùng đúng `point_type` |
| Trigger sinh nhật không chạy | Cron lệch giờ / `wh_customer.birthday` chưa nhập | Kiểm tra setting cron + dữ liệu KH |

---

## 10. Trang tham chiếu nhanh

| Trang | URL |
|---|---|
| Danh sách chương trình | `/admin/loyalty/programs/list` |
| Chi tiết chương trình | `/admin/loyalty/programs/edit/:id` |
| Danh sách thành viên | `/admin/loyalty/members/list` |
| Chi tiết thành viên | `/admin/loyalty/members/detail/:id` |
| Loại điểm | `/admin/loyalty/point_types/list` |
| Hạng thành viên | `/admin/loyalty/tiers/list` |
| Import điểm | `/admin/loyalty/members/import` |
| Help (tài liệu kỹ thuật) | Menu *Loyalty → Help* |

---

*Tài liệu kỹ thuật chi tiết (model, provider pattern, FEFO, idempotency, concurrency) xem [`modules/loyalty/docs/readme.md`](../modules/loyalty/docs/readme.md).*

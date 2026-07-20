# Hướng dẫn sử dụng Loyalty cho người dùng cuối

Tài liệu dành cho nhân viên **CSKH / Sales / Kế toán** — những người sử dụng module Loyalty hàng ngày để **tra cứu điểm, điều chỉnh điểm, hỗ trợ khách hàng**. Không bao gồm phần thiết lập hệ thống (xem tài liệu admin).

---

## 1. Đăng nhập & vào module

1. Mở trình duyệt → vào địa chỉ Lilog của công ty
2. Đăng nhập bằng tài khoản đã cấp
3. Trên menu trái, chọn **Loyalty** (biểu tượng huy chương 🏅)

Nếu không thấy menu Loyalty → liên hệ admin để cấp quyền `loyalty_view`.

---

## 2. Tra cứu thành viên & điểm

### 2.1. Mở danh sách thành viên
Menu: **Loyalty → Thành viên**

Mỗi dòng là 1 khách hàng đã có sổ điểm với 1 chủ hàng. Các cột chính:

| Cột | Ý nghĩa |
|---|---|
| Khách hàng | Mã + tên KH |
| Chủ hàng | Storer áp dụng điểm |
| Hạng | Bạc / Vàng / Kim cương... |
| **Điểm khả dụng** | Điểm KH có thể tiêu **ngay** |
| **Điểm chờ** | Điểm đang chờ có hiệu lực (sau N ngày) |
| Tổng tích luỹ | Tổng điểm cộng dồn từ trước đến nay |

### 2.2. Tìm 1 khách hàng cụ thể
- Ô **Tìm kiếm**: gõ mã hoặc tên KH → Enter
- Bộ lọc bên trái:
  - Chủ hàng
  - Hạng thành viên
  - Khoảng điểm (từ ... đến ...)
  - Ngày tham gia

### 2.3. Xem chi tiết 1 thành viên
Click vào dòng KH → mở trang chi tiết. Bạn sẽ thấy:

- Thông tin KH + hạng hiện tại
- **3 số dư**: Khả dụng / Chờ / Tổng tích luỹ
- **Lịch sử giao dịch điểm** (mới nhất trên cùng):
  - Cộng điểm khi mua hàng
  - Cộng điểm sinh nhật
  - Trừ điểm khi đổi quà / hoàn hàng
  - Điểm hết hạn
  - Điều chỉnh thủ công
- **Lịch sử lên/xuống hạng**

> **Mẹo:** Khi KH gọi hỏi "tôi còn bao nhiêu điểm?", hãy đọc **Điểm khả dụng** (đây là số KH thực sự dùng được), KHÔNG đọc Tổng tích luỹ.

---

## 3. Trả lời các câu hỏi thường gặp của khách

### "Tôi mua hàng hôm qua sao chưa thấy điểm?"
1. Mở chi tiết thành viên → xem **Lịch sử giao dịch**
2. Kiểm tra:
   - Đơn hàng đã ở trạng thái **Hoàn thành** chưa? (chưa hoàn thành = chưa cộng)
   - Có cấu hình `loyalty.maturity_days > 0`? → điểm đang ở cột **Điểm chờ**, cần chờ N ngày
   - Đơn có thuộc chương trình nào không? (xem mục Chương trình)
3. Nếu vẫn không thấy → báo admin kiểm tra log

### "Tôi có điểm sinh nhật chưa?"
Job sinh nhật chạy **1 lần/ngày** (mặc định 1h sáng). Vào ngày sinh nhật, mở chi tiết → tìm dòng "Sinh nhật" trong lịch sử.

### "Tôi muốn dùng điểm bây giờ"
Đối chiếu **Điểm khả dụng**:
- Đủ → tiến hành đổi quà / áp dụng vào đơn (theo quy trình của doanh nghiệp)
- Không đủ → giải thích phần đang **chờ mature** sẽ khả dụng sau ngày X (xem cột Ngày hiệu lực trong giao dịch)

### "Điểm của tôi mất đâu rồi?"
Tìm dòng **EXPIRY_DEDUCT** (Hết hạn) hoặc **DEDUCT** trong lịch sử. Đây là cách hệ thống đã trừ điểm hết hạn / điểm do hoàn hàng.

---

## 4. Tạo chương trình tích điểm

> **Yêu cầu quyền** `loyalty_program`. Nếu menu *Chương trình* hiện màn trắng / không cho tạo, bạn chưa được cấp quyền.

Chương trình tích điểm là **luật chơi**: *Khi nào* cộng điểm + *Điều kiện gì* + *Tặng bao nhiêu*.

### 4.1. Mở màn tạo chương trình
Menu: **Loyalty → Chương trình** → nhấn nút **+ Thêm** (góc phải)

Màn hình chia 2 cột:
- **Cột trái** — Thông tin chung
- **Cột phải** — Điều kiện + Phần thưởng

### 4.2. Điền "Thông tin chung" (cột trái)

| Trường | Bắt buộc | Hướng dẫn |
|---|---|---|
| **Tên chương trình** | ✓ | Đặt tên dễ hiểu, có ngày/tháng. Vd: *"CT Tích điểm BTNet Quý IV.2026"* |
| **Chủ hàng** | ✓ | Chọn chủ hàng áp dụng. Mỗi chương trình chỉ 1 chủ hàng |
| **Ngày bắt đầu** | ✓ | Ngày chương trình bắt đầu có hiệu lực |
| **Ngày kết thúc** |  | Để trống = chạy mãi. Có ngày = sau ngày này không cộng nữa |
| **Trigger** | ✓ | *Khi nào* cộng điểm — chọn 1 trong 5 loại, xem mục 4.3 |
| **Ưu tiên** |  | Số càng lớn càng chạy trước (khi nhiều CT cùng kích hoạt). Mặc định 9 |
| **Giới hạn award/member** |  | Tối đa N lần award/thành viên trong toàn bộ chương trình. Để trống = không giới hạn |
| **Hoạt động** | ✓ | **Tick để bật**. Bỏ tick = pause |
| **Ghi chú** |  | Ghi nội bộ, không hiển thị cho KH |

### 4.3. Chọn Trigger (khi nào cộng điểm?)

| Trigger | Khi nào kích hoạt | Cấu hình thêm |
|---|---|---|
| **Tạo đơn hàng** (`order_created`) | Khi đơn về trạng thái cấu hình | • Trạng thái đơn (mặc định Hoàn thành = 7)<br>• Trạng thái thanh toán yêu cầu<br>• Số ngày chờ điểm có hiệu lực<br>• Số ngày hết hạn điểm |
| **Sinh nhật KH** (`birthday`) | Đúng ngày sinh nhật (chạy 1h sáng) | (không) |
| **Ngày thành lập KH** (`established_date`) | Đúng ngày thành lập (KH doanh nghiệp) | (không) |
| **Kỷ niệm thành viên** (`member_anniversary`) | Theo số năm sau ngày tham gia | • Số năm tối thiểu kể từ ngày tham gia |
| **Thủ công** (`manual`) | Không tự chạy. Chỉ chạy khi chương trình khác gọi qua reward *"Chạy CT khác"* | (không) |

> **Mẹo cho `order_created`:**
> - **Trạng thái thanh toán** = "Đã thanh toán" → chỉ cộng khi KH đã trả tiền (tránh đơn công nợ chưa thu)
> - **Maturity = 7 ngày** → tránh KH huỷ đơn ngay sau khi mua mà điểm vẫn đã chạy
> - **Hết hạn điểm = 365** → điểm hết hạn sau 1 năm

### 4.4. Thêm Điều kiện (cột phải, trên)

Điều kiện = *Ai/cái gì* mới được tính. Có thể bỏ trống = mọi đơn đều khớp.

1. Chọn logic: **AND** (đủ tất cả) hoặc **OR** (chỉ cần 1)
2. Nhấn **+ Thêm điều kiện** → side panel mở ra bên phải
3. Chọn **Loại điều kiện**:

   | Loại | Dùng khi | Cấu hình |
   |---|---|---|
   | **Nhóm khách hàng** | Chỉ cộng cho KH thuộc nhóm | Chọn nhóm |
   | **Hạng thành viên** | Chỉ cho KH ở hạng X | Chọn 1+ hạng |
   | **Sản phẩm** | Đơn phải có SP cụ thể | Chọn 1+ SP |
   | **Nhóm sản phẩm** | Đơn phải có SP thuộc nhóm | Chọn 1+ nhóm |
   | **Combo sản phẩm** | Theo combo | Chọn chế độ (có combo / chỉ combo / ...) |

4. Điền cấu hình → nhập **Ghi chú** ngắn (mô tả hiển thị trong list)
5. Nhấn **Lưu** trên panel

> **Ví dụ:** *AND* + 2 điều kiện: `Nhóm KH = VIP` + `Sản phẩm = SP A, B` → chỉ KH VIP mua A hoặc B mới được điểm.

### 4.5. Thêm Phần thưởng (cột phải, dưới)

Phần thưởng = *Cộng bao nhiêu điểm, loại điểm nào*. **Bắt buộc có ít nhất 1**.

1. Nhấn **+ Thêm phần thưởng** → side panel
2. Chọn **Loại phần thưởng**:

   | Loại | Cách tính | Cấu hình |
   |---|---|---|
   | **Điểm cố định** | Tặng N điểm/lần | Số điểm |
   | **Theo giá trị đơn** | Mỗi X đồng = Y điểm | Bước (per_amount), Điểm/bước, [Tối đa], [Chọn field: total/subtotal] |
   | **Theo giá trị SP cụ thể** | Tương tự nhưng chỉ tính trên SP chọn | SP, Bước, Điểm/bước, [Tính cả discount?] |
   | **Theo giá trị combo** | Chỉ tính trên SP combo trong đơn | Bước, Điểm/bước, [Tối đa] |
   | **Chạy chương trình khác** | Gọi sang CT `manual` khác (chain) | Chọn CT đích |

3. **Loại điểm**: chọn sổ điểm sẽ ghi vào (vd: *Điểm BTNet*)
4. Điền cấu hình → **Ghi chú** → **Lưu** trên panel

> **Ví dụ phổ biến:**
> - *Theo giá trị đơn*: `per_amount = 10.000đ`, `points_per_step = 1` → cứ 10K = 1 điểm
> - *Tối đa*: 500 → 1 đơn tối đa được 500 điểm dù mua bao nhiêu

### 4.6. Lưu chương trình

Sau khi điền xong:
1. Nhấn nút **💾 Lưu** (góc phải trên cùng)
2. Hệ thống báo *"Đã lưu"* + URL chuyển sang dạng `?id=...`
3. Kiểm tra: tick **Hoạt động** đã bật chưa

### 4.7. Test chương trình
Trước khi áp dụng diện rộng, **luôn test với 1 KH**:
1. Tạm bỏ trống *Ngày kết thúc* hoặc đặt 1 tuần
2. Tạo đơn test cho KH mẫu → đẩy về trạng thái cấu hình
3. Mở chi tiết thành viên → xem có dòng cộng điểm không
4. Nếu OK → bật rộng. Nếu không → quay lại sửa

### 4.8. Sửa / Nhân đôi / Xoá chương trình

Trong màn chi tiết chương trình:
- **Sửa**: chỉnh trực tiếp → nhấn 💾 Lưu
- **Nhân đôi** (menu *Actions → Nhân đôi*): tạo bản copy (mặc định Tắt) — tiện cho làm CT mới giống CT cũ
- **Xoá** (menu *Actions → Xoá*): xoá mềm (chương trình ẩn nhưng lịch sử điểm đã cộng vẫn còn)

> **CỰC KỲ LƯU Ý khi sửa CT đang chạy:**
> - **Đổi reward / cấu hình tính điểm** → chỉ áp cho các đơn **sắp tới**, không tính lại đơn cũ
> - **Tắt chương trình** → đơn mới không cộng, đơn đã cộng KHÔNG bị thu hồi
> - **Đổi chủ hàng / trigger** → coi như tạo CT mới, nên **tạo bản nhân đôi** thay vì sửa

### 4.9. Lỗi thường gặp khi tạo chương trình

| Lỗi | Nguyên nhân | Sửa |
|---|---|---|
| Không lưu được, báo *"Tên không được trống"* | Quên tên | Điền tên |
| Đã bật mà đơn không lên điểm | Quên chọn Chủ hàng / Ngày bắt đầu sau hôm nay | Kiểm tra lại |
| Lên điểm ít hơn dự kiến | `points_per_step` sai vị trí, `per_amount` thiếu/dư số 0 | Tính lại công thức |
| 1 đơn lên 2 lần điểm | 2 chương trình cùng điều kiện | Đặt ưu tiên hoặc xoá 1 |
| Reward `run_program` không chạy | Program đích không phải trigger `manual` hoặc đã tắt | Đổi target / bật lại |

---

## 5. Điều chỉnh điểm thủ công (cộng/trừ tay)

> **Yêu cầu quyền** `loyalty_adjust`. Nếu không thấy nút **Điều chỉnh**, bạn chưa được cấp quyền.

Dùng khi:
- KH khiếu nại điểm đúng → cộng bù
- Đơn bị huỷ sau khi đã cộng điểm → trừ tay
- Tặng điểm theo chương trình ngoài hệ thống

### 4.1. Các bước
1. Vào **chi tiết thành viên**
2. Nhấn nút **Điều chỉnh** (góc phải)
3. Modal hiện ra, điền:
   - **Loại điểm**: chọn loại điểm cần điều chỉnh
   - **Số điểm**:
     - Số dương → **cộng** (vd: `100`)
     - Số âm → **trừ** (vd: `-50`)
   - **Ghi chú**: BẮT BUỘC ghi rõ lý do (sẽ lưu lại cho audit)
   - **Hạn dùng** (tuỳ chọn): nếu để trống = dùng default hệ thống
4. Nhấn **Xác nhận**

### 4.2. Điểm cần lưu ý
- **Cộng điểm** → có hiệu lực **ngay lập tức** (không qua maturity)
- **Trừ điểm** → hệ thống kiểm tra **điểm khả dụng** trước:
  - Đủ: trừ theo nguyên tắc FEFO (điểm hết hạn sớm trừ trước)
  - Không đủ: báo lỗi, không ghi nhận
- **KHÔNG có nút Undo** — sai thì phải tạo bút toán ngược lại

> ⚠️ **CẨN THẬN với số âm**: gõ `-` trước số. Nếu quên → vô tình cộng thay vì trừ.

---

## 6. Import điểm hàng loạt (Excel)

Dùng khi cần cộng/trừ điểm cho **nhiều khách cùng lúc** (vd: bù điểm sai sót lịch sử, tặng điểm CTKM offline).

### 5.1. Tải template
Menu: **Loyalty → Import điểm** → nhấn **Tải template mẫu**

### 5.2. Điền file Excel

| Cột | Bắt buộc | Hướng dẫn | Ví dụ |
|---|---|---|---|
| `owner_code` | ✓ | Mã chủ hàng | `BTNET` |
| `customer_code` | ✓ | Mã khách hàng | `KH001` |
| `point_type_code` | ✓ | Mã loại điểm | `BTNET_PT` |
| `points` | ✓ | Dương = cộng, âm = trừ | `100` hoặc `-50` |
| `note` |  | Ghi chú | "Bù điểm CTKM 5/2026" |
| `expires_at` |  | Ngày hết hạn (YYYY-MM-DD) | `2026-12-31` |

### 5.3. Upload
1. Lưu file Excel
2. Trên trang Import điểm → **Chọn file** → upload
3. Xem **Preview** (xem trước, kiểm tra cột & dữ liệu)
4. Nhấn **Xác nhận import**
5. Đợi xử lý → hệ thống báo:
   - Số dòng thành công
   - Số dòng lỗi (có chi tiết)

### 5.4. Sửa dòng lỗi
- Tải file lỗi về → sửa các dòng báo lỗi → upload lại **CHỈ các dòng đã sửa** (không upload toàn bộ file)

> ⚠️ **CỰC KỲ QUAN TRỌNG:** Import **KHÔNG idempotent**. Nếu upload lại cùng file → cộng/trừ thêm **1 lần nữa**, gây sai lệch.
> **Cách an toàn:**
> - Đặt tên file rõ: `loyalty-import-2026-06-22-NV-Linh.xlsx`
> - Chuyển file đã import vào thư mục `done/`
> - Trước khi upload, hỏi lại: *"File này đã upload chưa?"*

---

## 7. Các tình huống thường gặp

| Tình huống | Cách xử lý |
|---|---|
| KH huỷ đơn sau khi đã được cộng điểm | Vào chi tiết KH → **Điều chỉnh** → nhập số âm bằng đúng số điểm đã cộng, ghi chú "Huỷ đơn #..." |
| KH khiếu nại điểm sinh nhật không có | Kiểm tra `wh_customer.birthday` đã nhập chưa; chương trình sinh nhật có active không. Nếu admin xác nhận lỗi → cộng tay |
| Hoàn 1 phần đơn | Hệ thống tự trừ tỷ lệ qua event hoàn hàng. Không cần làm tay. Nếu chưa thấy trừ → báo admin |
| Đổi quà bằng điểm | Theo quy trình riêng — sau khi giao quà, vào **Điều chỉnh** → trừ số điểm tương ứng, ghi rõ quà |
| KH có 2 mã (gộp khách) | Báo admin gộp khách hàng trên hệ thống KH trước, KHÔNG tự cộng điểm 2 lần |
| Hết hạn điểm nhưng KH muốn gia hạn | Quyết định theo chính sách. Nếu OK → **Điều chỉnh** cộng lại số đã hết hạn, ghi chú lý do |

---

## 8. Các báo cáo / màn hình hữu ích

| Mục đích | Vào đâu |
|---|---|
| Xem KH nào sắp đến hạng cao hơn | Thành viên → lọc theo hạng + sắp xếp giảm dần theo điểm |
| Xem KH lâu không phát sinh điểm | Thành viên → lọc theo Ngày giao dịch gần nhất |
| Xem bút toán điều chỉnh tay của 1 ngày | Chi tiết thành viên → lịch sử → filter loại "Adjust" |

---

## 9. Quy tắc làm việc — Đọc kỹ

1. **Luôn ghi chú lý do** khi điều chỉnh tay. Audit sẽ truy lại được ai làm, làm gì.
2. **Không cộng/trừ điểm hộ** ai khác — nếu được nhờ, yêu cầu họ tự thao tác bằng tài khoản của họ.
3. **Trước khi import** Excel: hỏi lại trưởng nhóm/admin để chắc.
4. **Không tự can thiệp** vào trạng thái đơn hàng để "ép" cộng điểm — báo admin xử lý qua chương trình.
5. **Khi nghi ngờ số liệu** sai: chụp ảnh màn hình + ghi giờ + báo admin trước khi tự sửa.

---

## 10. Khi nào báo admin / IT

Báo ngay nếu gặp:

- Điểm cộng/trừ không đúng nhiều lần liên tiếp
- Trang load lỗi, không vào được module
- Modal Điều chỉnh không mở
- Import báo lỗi không hiểu nghĩa
- KH khiếu nại số điểm rất lớn (>10.000 điểm sai)
- Cần xoá / sửa 1 bút toán đã ghi (chỉ admin/DB mới làm được, không thao tác tay)

**Thông tin cần cung cấp khi báo lỗi:**
- Tài khoản đang dùng
- Mã KH gặp vấn đề
- Giờ gặp lỗi
- Ảnh chụp màn hình
- Mô tả hành động đã làm

---

*Cần hướng dẫn thiết lập chương trình, hạng, loại điểm? — xem tài liệu admin: [`docs/loyalty-user-guide.md`](loyalty-user-guide.md).*

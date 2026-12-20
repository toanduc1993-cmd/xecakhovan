# Ghi chú phát hành — bản vá `ycbs03-rc.4` (XECA Kho vận) và ứng dụng tài xế 1.1.1+8

Ngày 20/12/2026. Quyết định của anh Toàn: bỏ mọi điều kiện thời gian **chặn** thao tác ở các bước. Lý do gấp: tài xế Sao Nghệ đang bị chặn ở bước chốt lịch.

| | |
|---|---|
| XECA Kho vận | Nhãn **`ycbs03-rc.4`** trên nhánh `sua-loi/ycbs03-bo-chan-thoi-gian`, tách từ `ycbs03-rc.3`. Chỉ có phần sửa dưới đây, không có mã đợt 3 |
| Ứng dụng tài xế | **1.1.1 (bản dựng 8)**, nhánh `sua-loi/1.1.1-bo-chan-thoi-gian` của App-drive, tách từ `main` (1.1.0+7 đang phát hành) |
| Gói integ-XECA (Lilog) | Không đổi |
| Dữ liệu, cấu trúc bảng, thiết lập | Không đổi. Không cần chạy migration, không có thiết lập mới |
| Thứ tự | Máy chủ trước, ứng dụng sau. Ứng dụng 1.1.0 cũ vẫn dùng được với máy chủ mới, nhưng vẫn tự chặn "4 giờ" trên máy; muốn hết chặn ở bước 4 thì tài xế phải cài 1.1.1 |
| Chính thức | Sau khi anh Toàn thử trên lab đạt, gắn nhãn không có đuôi `-rc` trên **cùng commit** |

## 1. Điều kiện đã bỏ

| Bước | Ở đâu | Điều kiện đã bỏ | Câu báo không còn xuất hiện |
|---|---|---|---|
| 4 — Chốt lịch nhận tại bến | Máy chủ | Giờ nhận phải sau thời điểm chốt ít nhất 4 giờ | "Giờ nhận phải sau thời điểm chốt ít nhất 4 giờ" |
| 4 — Chốt lịch nhận tại bến | Máy chủ | Ngày nhận lệch quá 1 ngày so với ngày mong muốn thì phải ghi lý do. Lý do nay không bắt buộc; có ghi thì vẫn lưu vào nhật ký như cũ | "Ngày nhận lệch quá 1 ngày so với ngày mong muốn: phải ghi lý do" |
| 4 — Chốt lịch nhận tại bến | Ứng dụng | Giờ nhận phải sau hiện tại ít nhất 4 giờ | "Giờ nhận phải sau hiện tại ít nhất 4 giờ" |
| 5 — Phân công tài xế XECA | Máy chủ | Giờ có mặt tại bến phải sớm hơn giờ nhận ít nhất 30 phút | "Giờ có mặt tại bến phải sớm hơn giờ tài xế đối tác nhận ít nhất 30 phút" |
| 5 — Phân công tài xế XECA | Máy chủ | Phải phân công trước giờ nhận ít nhất 30 phút | "Phải phân công trước giờ nhận ít nhất 30 phút" |

## 2. Thay đổi đi kèm trên màn hình

- **Ứng dụng, bước 4:**
  - ô chọn ngày nhận cho chọn từ 7 ngày trước tới 60 ngày sau (cũ: từ hôm nay tới 30 ngày sau);
  - ngày gợi ý sẵn là ngày mong muốn của đơn, không cộng thêm 5 giờ (cũ: hiện tại + 5 giờ);
  - câu hướng dẫn bỏ phần "(sau thời điểm chốt ít nhất 4 giờ)".
- **Web, bước 5:**
  - nhãn ô đổi thành "Giờ có mặt tại bến", bỏ phần "(sớm hơn giờ nhận ≥ 30 phút)";
  - ô vẫn điền sẵn giờ nhận trừ 30 phút, các nút 30 / 45 / 60 phút giữ nguyên. Đây chỉ là gợi ý.

## 3. Giữ nguyên

- **Bước 4:**
  - bắt buộc chọn ngày giờ nhận, và ngày giờ phải hợp lệ;
  - chuyến xe tối đa 50 ký tự.
- **Bước 5:**
  - bắt buộc chọn tài xế XECA hợp lệ;
  - bắt buộc nhập giờ có mặt.
- Nhắc và cảnh báo SLA.
- Cờ "đồng hồ máy lệch".
- Kiểm hạn dùng ở bước 12.
- Hạn 05 ngày làm việc để phản hồi bảng kê.

## 4. Kiểm thử trước khi gắn nhãn

**Máy chủ:**
- Kiểm thử đơn vị: 376 bài, 375 đạt, 1 bỏ qua như cũ.
- Kiểm thử tích hợp: 69/69 đạt.
- Soát mã không lỗi.
- Cả hai loại kiểm thử chạy trong container Linux, trên cơ sở dữ liệu thử dùng một lần.

**Các bài kiểm thử mới:**
- chốt lịch với giờ nhận ngay sau hiện tại, lệch ngày mong muốn 5 ngày, không ghi lý do: qua;
- phân công sát giờ nhận, kể cả sau giờ nhận: qua;
- vẫn báo lỗi khi thiếu ngày giờ, thiếu tài xế hoặc thiếu giờ có mặt;
- một bài trên luồng thật.

Các bài mới trượt khi chạy trên mã `ycbs03-rc.3`.

**Ứng dụng:**
- `flutter test` 67/67 đạt, phân tích mã không lỗi.
- Bài mới về khoảng chọn ngày và ngày gợi ý trượt khi chạy trên mã 1.1.0.
- Đã dựng thử bản debug.
- `pubspec.lock` cập nhật 5 gói đi kèm bộ Flutter 3.47 trên máy dựng: intl, matcher, meta, test_api, vector_math. Không thêm thư viện mới.

## 5. Cách thử trên lab

1. Đơn ở trạng thái "Đối tác đã xác nhận", ngày mong muốn cách hôm nay 5 ngày. Tài xế đối tác chốt lịch với giờ nhận cách hiện tại khoảng 10 phút, không ghi lý do. Kết quả mong đợi: chốt được.
2. Vận hành XECA phân công tài xế XECA ngay, giờ có mặt bằng giờ nhận. Kết quả mong đợi: phân công được.
3. Trên ứng dụng 1.1.1, ô chọn ngày lùi được 7 ngày, tiến được 60 ngày, và gợi ý sẵn ngày mong muốn.

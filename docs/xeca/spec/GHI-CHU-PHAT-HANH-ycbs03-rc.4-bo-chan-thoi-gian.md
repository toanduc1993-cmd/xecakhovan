# Ghi chú phát hành — bản vá `ycbs03-rc.4` (XECA Kho vận) và ứng dụng tài xế 1.1.1+8

Ngày 20/12/2026. Quyết định của anh Toàn: bỏ mọi điều kiện thời gian **chặn** thao tác ở các bước. Lý do gấp: tài xế Sao Nghệ đang bị chặn ở bước chốt lịch.

| | |
|---|---|
| XECA Kho vận | Nhãn **`ycbs03-rc.4`** trên nhánh `sua-loi/ycbs03-bo-chan-thoi-gian`, tách từ `ycbs03-rc.3`. Chỉ có phần sửa dưới đây, không có mã đợt 3 |
| Ứng dụng tài xế | **1.1.1 (bản dựng 8)**, nhánh `sua-loi/1.1.1-bo-chan-thoi-gian` của App-drive, tách từ `main` (1.1.0+7 đang phát hành). Nhãn **`v1.1.1-rc.2`** = commit `2732e68` (đầu nhánh). **`v1.1.1-rc.1` trỏ commit ngoài nhánh (`0246f9d`, cùng mã) — dựng bản ký từ `v1.1.1-rc.2`.** Nhãn chính thức `v1.1.1` sau này gắn trên `2732e68` |
| Gói integ-XECA (Lilog) | **Không cần gói đi kèm** — xem mục 1a |
| Dữ liệu, cấu trúc bảng, thiết lập | Không đổi. Không cần chạy migration, không có thiết lập mới |
| Thứ tự | Máy chủ trước, ứng dụng sau. Ứng dụng 1.1.0 cũ vẫn dùng được với máy chủ mới, nhưng vẫn tự chặn "4 giờ" trên máy; muốn hết chặn ở bước 4 thì tài xế phải cài 1.1.1 |
| Chính thức | **Đã gắn 22/12/2026** (anh Quân thống nhất cách đặt nhãn 21/12, anh Toàn duyệt sau khi thử lab đạt — mục 5a): **`ycbs03`** trên `0d4f1bd2` (đầu nhánh `sua-loi/ycbs03-bo-chan-thoi-gian` lúc gắn). Các commit sau `ycbs03-rc.4` chỉ sửa tài liệu (README, ghi chú này), mã giống hệt rc.4. Ứng dụng **`v1.1.1`** trên `2732e68` (cùng commit `v1.1.1-rc.2`). Các nhãn rc giữ nguyên, không dời: `ycbs03-rc.4` ở `e21d673d`, `v1.1.1-rc.1` ở `0246f9d`, `v1.1.1-rc.2` ở `2732e68` |
| Chính thức đang chạy | **`ycbs03-rc.2`, gói integ-XECA 2.1.0** (anh Quân xác nhận 21/12) → áp dụng dòng "`ycbs03-rc.2`, gói integ-XECA 2.1.0" của mục 1a: **không cần gói, không migration** |

## 1a. Gói và nhãn cần lên cùng, theo bản đang chạy chính thức

`ycbs03-rc.4` chỉ sửa điều kiện kiểm ở bước 4, 5 của XECA:
- không đổi dữ liệu trao đổi với Lilog;
- không đổi cấu trúc bảng: từ `ycbs03-rc.1`, `rc.2` hay `rc.3` lên `rc.4` đều không có migration;
- không có thiết lập mới.

Vì vậy **rc.4 không cần gói integ-XECA 2.1.1**. Gói đang chạy (2.1.0 hoặc 2.1.1) giữ nguyên được.

**Chính thức (anh Quân xác nhận 21/12/2026): đang chạy `ycbs03-rc.2`, gói integ-XECA 2.1.0 → làm theo dòng thứ hai của bảng.**
- Lên nhãn `ycbs03` cho XECA và ứng dụng `v1.1.1`. Không cần gói, không migration, không thiết lập mới.
- Từ rc.2 lên thẳng `ycbs03` là có luôn 4 sửa lỗi rc.3 phía XECA.
- Gói `v2.1.1` không bắt buộc cho bản này, lên riêng theo kế hoạch rc.3.

| Chính thức đang ở | Cần đưa lên cùng `ycbs03-rc.4` |
|---|---|
| `ycbs03-rc.3` (gói 2.1.0 hoặc 2.1.1) | Không gì thêm. Ứng dụng tài xế 1.1.1+8 |
| `ycbs03-rc.2`, gói integ-XECA 2.1.0 | Không cần gói. Lên rc.4 là có luôn 4 sửa lỗi của rc.3 phía XECA: dòng số kiện khi tắt, cột "Số kiện" bảng kê, nút chốt bảng kê theo quyền, câu hướng dẫn bảng kê. Ghi chú: `GHI-CHU-PHAT-HANH-ycbs03-rc.3-integ-xeca-2.1.1.md` mục 1 điểm 1–4 và mục 3 điểm 1. Gói `v2.1.1` (sửa "Xuất kho XECA" đơn đã nhận hàng làm lệch tồn và 4 lỗi khác phía Lilog) nên lên riêng theo kế hoạch rc.3, không phụ thuộc rc.4. Ứng dụng tài xế 1.1.1+8 |
| `ycbs03-rc.1` | Như dòng trên, cộng việc của rc.2 nếu chưa làm: chạy thử lại lệnh chuyển đổi lượt phí bằng mã mới, gửi số cho anh Toàn, chỉ ghi thật khi được đồng ý (`BAO-CAO-PHAT-HANH-ycbs03-02-12-2026.md` mục 0, R3–R5) |
| Bản trước YCBS-03 (chưa có nhãn `ycbs03-*`) | Không phải bản vá nhỏ. Phải làm đủ phát hành YCBS-03 theo `BAO-CAO-PHAT-HANH-ycbs03-02-12-2026.md` mục 4 và 5: XECA trước, sau đó gói `v2.1.0` hoặc `v2.1.1`. Báo anh Toàn trước khi làm |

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

## 5a. Kết quả thử trên lab — 22/12/2026: đạt

Lab chạy `ycbs03-rc.4` (web hiện nhãn mới "Giờ có mặt tại bến"), ứng dụng 1.1.1 (8) bản STAGING trỏ lab. Đơn tạo mới cho lần thử, không đụng đơn khác.

| Việc thử | Đơn | Kết quả |
|---|---|---|
| Mục 5.1: chốt lịch giờ nhận sau hiện tại 10 phút, lệch ngày mong muốn 5 ngày, không lý do | KV1-261222-00048 | Đạt |
| Mục 5.2: phân công trước giờ nhận 9 phút, giờ có mặt bằng giờ nhận | KV1-261222-00048 | Đạt |
| Mục 5.3: ô chọn ngày từ 15/12/2026 tới 20/02/2027, gợi ý sẵn 27/12 (ngày mong muốn) | KV1-261222-00048 | Đạt |
| Phân công sau giờ nhận 2 phút, giờ có mặt sau giờ nhận 16 phút | KV1-261222-00050 | Đạt |
| Chặng 1 tới hết (bước 6 → 12), Lilog nhận hàng vào kho trung chuyển | KV1-261222-00048 | Đạt |
| Chặng 2 tới hết (bước 14 → 20), Lilog "Hoàn tất", phiếu xuất "Đã xuất kho" | KV2-261222-00049 | Đạt |

Thấy thêm trên lab, có từ trước, không do bản vá này:
- Đăng nhập bằng ứng dụng không ghi lần đăng nhập cuối, nên tài xế chỉ dùng ứng dụng bị tự khoá sau 60 ngày; tài khoản bị khoá báo "Sai tên hoặc mật khẩu". Hai tài khoản tài xế demo trên lab đã bị khoá như vậy.
- Sau bước 11, ứng dụng gợi ý "Xác nhận biên bản chênh lệch tại bến" dù không có biên bản.

# Đề xuất YCBS-03 đợt 3 (việc nhỏ, mục 19): lượt phí lưu mã đối tác thay cho tên đối tác

| | |
|---|---|
| Tình trạng | **Chỉ đề xuất, chưa làm** — chờ anh chọn phương án |
| Liên quan | Rủi ro ghi ở `CHOT-DOT-1-ycbs03.md` mục 6 và tiến độ mục 5 số 5 (Gói B) |
| Kho mã nếu làm | `xecakhovan`; phương án A thêm `integ-XECA` |

## 1. Vấn đề

Đối tác (Sao Nghệ, Văn Minh…) hiện chỉ có **tên**, không có mã:

- Lilog: `xeca_hub.partner` là chữ do BTCOM nhập trên màn *Kho trung chuyển*, gửi sang XECA trong `payload.hub.partner`.
- XECA: `kv_hub.partner` (chép từ Lilog); lượt phí `kv_charge.partner`, bảng kê `kv_statement.party` (quan hệ XECA – đối tác), bảng giá
  `kv_tariff.party`, phạm vi xem bảng kê (`lib/statement-scope.js`) đều so theo **tên**.

Đổi tên đối tác trên Lilog (vd "Sao Nghệ" → "Công ty Sao Nghệ") thì: lượt phí mới mang tên mới, bảng kê tháng tách thành **hai bên**; đơn giá
riêng của đối tác (nếu có) không còn khớp, quay về đơn giá chung; người của kho trung chuyển không thấy bảng kê cũ.

## 2. Phương án

| | A. Mã đối tác do Lilog cấp (đề xuất) | B. XECA tự giữ danh mục đối tác | C. Giữ nguyên, cấm đổi tên |
|---|---|---|---|
| Cách làm | Lilog thêm ô **Mã đối tác** (ngắn, không đổi, vd `SN`, `VM`) trên màn Kho trung chuyển, gửi kèm `payload.hub.partner_code`. XECA lưu mã ở `kv_hub`, `kv_charge`, `kv_statement`, `kv_tariff`; tên chỉ để hiển thị | XECA thêm bảng đối tác (mã, tên, các tên cũ). Tên lạ từ Lilog thì báo Vận hành XECA gán vào mã có sẵn hoặc tạo mã mới | Ghi vào hướng dẫn: không đổi tên đối tác; nếu buộc phải đổi thì chạy lệnh đổi tên trên XECA |
| Nguồn đúng | Lilog (cùng chỗ tạo kho trung chuyển) | XECA | Không có |
| Lilog | Gói 2.2.x: cột `xeca_hub.partner_code` (migration), ô nhập, gửi kèm | Không đổi | Không đổi |
| XECA | Cột mã ở 4 bảng; lệnh chuyển dữ liệu cũ (tên → mã); bảng kê, phạm vi, giá so theo mã | Bảng mới + màn quản lý + bước gán khi nhận tên lạ; vẫn sửa 4 bảng như A | Lệnh đổi tên (cập nhật 4 bảng trong một giao dịch) |
| Dữ liệu cũ / mới | XECA nhận cả hai: không có mã thì dùng tên như hiện nay | Không phụ thuộc Lilog | — |
| Công | XECA ~2 ngày, gói ~0,5 ngày, kiểm thử + chuyển dữ liệu ~1 ngày | ~3 ngày | ~0,5 ngày |
| Rủi ro | Phải nhập mã cho các kho trung chuyển đang có trước khi bật | Thêm một việc tay cho Vận hành XECA; dễ gán nhầm | Rủi ro còn nguyên nếu quên hướng dẫn |

## 3. Đề xuất: phương án A, làm theo thứ tự

1. **XECA** (phát hành trước): cột `partner_code` ở `kv_hub`, `kv_charge`, `kv_statement`, `kv_tariff`; nhận `payload.hub.partner_code` nếu
   có. Bảng kê, giá, phạm vi so theo mã khi có mã, theo tên khi chưa có (dữ liệu cũ). Lệnh `scripts/xk/…-ma-doi-tac.js` (mặc định chạy thử,
   `--apply` mới ghi, một giao dịch, chạy lại không đổi gì thêm) điền mã cho dữ liệu cũ theo bảng tên → mã do anh duyệt.
2. **Gói integ-XECA**: migration `xeca_hub.partner_code` (chỉ DDL), ô nhập trên màn Kho trung chuyển (bắt buộc khi tạo mới, không sửa được
   sau khi đã có lượt phí), gửi kèm trong `payload.hub`. Không ghi bảng của Lilog.
3. Bật: nhập mã cho các kho trung chuyển đang có → chạy lệnh chuyển dữ liệu trên XECA → từ đó đổi tên đối tác không còn tách bảng kê.

Không đổi số tiền, kỳ bảng kê hay cách tính lượt phí; bảng kê, Excel vẫn in **tên** đối tác (lấy tên mới nhất theo mã).

## 4. Cần anh quyết

1. Chọn A, B hay C (đề xuất A).
2. Nếu A: bảng mã cho các đối tác hiện có (vd Sao Nghệ = `SN`, Văn Minh = `VM`) và ai nhập mã trên Lilog.
3. Đưa vào đợt nào (đề xuất đợt 4, sau khi đợt 3 chạy ổn trên lab).

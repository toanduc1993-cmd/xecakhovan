# Đặc tả — "luồng đúng tròn" chặng 1 (bước 6 – bước 12)

**Ngày:** 22/12/2026 · **Quyết định thiết kế:** anh Toàn, 22/12/2026 · **Nhãn thử:** `ycbs03.1-rc.2` (XECA), `v2.1.2-rc.2` (gói), `v1.1.2-rc.1` (ứng dụng) · **Triển khai:** [GHI-CHU-PHAT-HANH-ycbs03-luong-tron.md](GHI-CHU-PHAT-HANH-ycbs03-luong-tron.md)

Tài liệu này **thay thế** các đoạn sau ở những chỗ nói khác: SPEC-ycbs01-giai-doan-1.md §5.3 (bước 7: in tờ khai, ảnh tờ khai đã ký),
SPEC-ycbs03-goi-H-van-don-cho-xac-nhan.md bước 4.3 (XECA chỉ nhận báo xuất kho ở bước 6), SPEC-ycbs03-goi-J-bao-thieu-buoc-7.md (thủ kho
phải in tờ khai mới sau khi nhập lại). Các phần khác của ba đặc tả đó giữ nguyên.

## 1. Mục tiêu

Một đơn chặng 1 phải đi hết bước 1 → 12 dù kho tổng xuất kho bằng cách nào (nút "Xuất kho XECA" hay chức năng xuất kho thường, một đợt hay
nhiều đợt, một lô hay nhiều lô), xuất trước hay sau khi tài xế XECA nhận việc, và dù kho trung chuyển đã nhập tay trên Lilog hay chưa —
không kẹt, không nhập đôi, không lệch tồn kho.

## 2. Ba quyết định

| # | Quyết định | Hệ quả |
|---|---|---|
| 1 | Tờ khai gửi hàng là **tờ khai điện tử do XECA tự cấp** khi nhận báo xuất kho | Bước 7 không chờ in, không bắt buộc ảnh tờ khai đã ký. In giấy là tuỳ chọn. Mã bàn giao bước 8 vẫn dẫn xuất từ số tờ khai |
| 2 | Mọi lần nhập kho trung chuyển đi qua XECA bước 12 | Lilog chặn nhập tay phiếu đã gửi XECA — **chưa làm, cần lõi Lilog; anh Toàn chốt 22/12: bản này không chặn, đội Lilog làm sau** (§7). Phiếu lỡ nhập tay: bước 12 không nhập lại |
| 3 | Kho tổng được xuất kho trước khi tài xế XECA nhận việc | XECA nhận và giữ báo xuất kho từ "Đối tác đã xác nhận". Thiết lập Lilog `integ.xeca.require_driver_accepted` mặc định tắt |

## 3. Gói tích hợp trên Lilog (integ-XECA 2.1.2)

### 3.1. Nhận diện dòng gốc và dòng tách (`lib/lines.js`)

Lõi Lilog tách dòng phiếu khi xuất một phần hoặc xuất nhiều lô, và ghi `org_line_id` của một dòng thành chính nó khi dòng đó xuất hết hoặc
nhận hết. Vì vậy `org_line_id` **không** dùng làm căn cứ duy nhất. Một hàm dùng chung cho báo xuất kho, nhập lại phần chênh, nhập kho bước 12:

Dòng gốc (dòng đã gửi sang XECA trong yêu cầu), lấy theo thứ tự ưu tiên:

1. `xeca_link.request_lines` — gói lưu `[{id, product}]` mỗi lần gửi hoặc sửa yêu cầu (cột mới, từ 2.1.2);
2. dòng phiếu gắn với dòng vận đơn (`tp_order_wh`) — cho yêu cầu tạo trước 2.1.2; bảng này chỉ do vận đơn ghi, tách dòng không đụng tới.
   Phòng khi dữ liệu chính thức khác (bảng chứa cả dòng tách): một sản phẩm có nhiều dòng trong bảng mà chỉ một phần tạo cùng lúc với
   phiếu thì chỉ giữ phần đó; dòng tạo sau là dòng tách;
3. các dòng tạo cùng lúc với dòng đầu tiên của phiếu (trong 5 giây);
4. quy tắc cũ (`org_line_id` trống hoặc trỏ chính nó).

Dòng tách gán về dòng gốc: đi theo chuỗi `org_line_id` tới một dòng gốc; không tới được thì gán theo **sản phẩm**. Hai dòng gốc cùng sản
phẩm (hiếm — màn tạo yêu cầu không cho): gán về dòng gốc có mã nhỏ nhất và ghi nhận "không rõ". Dòng thuộc sản phẩm không có trong yêu cầu:
không báo XECA.

### 3.2. Báo xuất kho

- Mỗi dòng báo: mã dòng gốc, **mã sản phẩm** (mới), lô, hạn dùng, số lượng, số kiện. Các dòng tách cùng lô cộng lại.
- **"Gửi lại báo xuất kho"** lập lại lần báo từ các dòng hiện có của phiếu (dòng đã xuất và dòng đã nhận), không gửi lại bản đang lưu.
  Số lần báo: chưa có → 1; XECA chưa nhận bản đang lưu → giữ số; XECA đã nhận và số liệu đổi → tăng 1 (XECA huỷ tờ khai cũ, cấp tờ mới).
- **Tự gửi** (`integ.xeca.auto_ship_report`, mặc định bật): phiếu chặng 1 đổi trạng thái và **mọi** dòng chưa huỷ đã xuất → gửi lần báo đầu.
  Xuất một phần: chưa gửi. Chỉ khi đơn XECA ở "Đối tác đã xác nhận" … "Tài xế XECA đã nhận việc". Đối tác xác nhận sau khi phiếu đã xuất
  đủ: gửi ngay lúc xác nhận. Soát lại mỗi 5 phút phòng khi lỡ tín hiệu.

### 3.3. Nhập kho bước 12

Lấy dòng theo sản phẩm và lô. Dòng còn ở trạng thái "đã xuất": nhập như cũ. Phiếu đã nhập trên Lilog từ trước: **không nhập lại**, sự kiện
vẫn thành công, ghi lịch sử "phiếu đã nhập kho trên Lilog từ trước — không nhập lại"; so số XECA với số Lilog đã nhận theo từng sản phẩm,
từng lô — khác thì ghi lịch sử và báo người quản lý tích hợp. Hệ thống không tự sửa tồn kho.

## 4. XECA Kho vận

### 4.1. Nhận báo xuất kho

- Nhận ở các trạng thái: Đối tác đã xác nhận, Đã có lịch nhận, Đã phân công tài xế XECA, Tài xế XECA đã nhận việc. Ngoài khoảng đó: từ chối
  "chỉ nhận báo xuất kho từ khi đối tác đã xác nhận tới trước khi tài xế XECA nhận hàng".
- Nhận sớm không đổi trạng thái đơn; số đã xuất theo lô được lưu để bước 7 đối chiếu.
- Dòng báo mang mã dòng không có trong đơn: tìm theo mã sản phẩm. Đúng **một** dòng của đơn khớp → nhận, ghi cảnh báo "Dòng phiếu X không
  có trong đơn — nhận theo mã sản phẩm …" vào mốc xử lý và tin báo cho Vận hành XECA. Không khớp hoặc khớp nhiều dòng → từ chối, nêu lý do.

### 4.2. Tờ khai điện tử (`lib/tokhai-auto.js`)

- Cấp ngay trong cùng giao dịch nhận báo xuất kho. Cấp lỗi không làm hỏng việc nhận báo; khi đó hệ thống cấp lại ngay trước bước 7.
- Lần báo sau: huỷ tờ khai cũ và cấp tờ mới (số có hậu tố lần sửa).
- Thiếu cấu hình bên gửi / bên nhận / đơn vị vận tải: **vẫn cấp** để hàng đi được, kèm cảnh báo cho Vận hành XECA; **in** thì chờ bổ sung
  đủ cấu hình (bản in dựng lại nội dung, giữ nguyên số).
- "In tờ khai" (từ Lilog hoặc web XECA) dùng tờ khai đã cấp; chỉ cấp mới khi chưa có và đơn chưa qua bước 7.

### 4.3. Bước 7

Điều kiện: đã có báo xuất kho; không có báo thiếu đang chờ; số thực nhận bằng số đã xuất ở mọi dòng (khác thì dùng "Báo chênh lệch"); có
ảnh hàng. **Bỏ** hai điều kiện "đã in tờ khai" và "ảnh tờ khai đã ký". Xác nhận bước 7 chuyển tờ khai sang "đã bàn giao".

### 4.4. Rà các chỗ khác còn phụ thuộc tờ khai in

- Bỏ nhắc quá hạn "đã xuất kho 15 phút nhưng chưa in tờ khai".
- Tin báo đổi câu: "đã cấp tờ khai điện tử"; thêm dòng "CẢNH BÁO: …" khi nhận theo mã sản phẩm hoặc thiếu cấu hình.
- Màn chi tiết đơn: nhãn "Tờ khai gửi hàng (điện tử)". Mẫu in tờ khai không đổi.
- Bước 17 (in phiếu giao chặng 2) và bước 20 (lưu trữ biên bản) không liên quan, giữ nguyên.

## 5. Ứng dụng tài xế 1.1.2

Bước 7: ảnh bắt buộc chỉ còn ảnh hàng; hiện "Tờ khai điện tử số …"; ô "Ảnh tờ khai (nếu có bản giấy)" không bắt buộc; chưa có tờ khai:
"Chưa có tờ khai điện tử — chờ kho tổng xuất kho trên Lilog". Ứng dụng 1.1.0 / 1.1.1 tương thích với máy chủ mới (vẫn tự đòi một ảnh ở ô
"Ảnh tờ khai đã ký").

## 6. Chỗ mã thực tế khác mô tả thiết kế

| Mô tả | Thực tế | Cách xử lý |
|---|---|---|
| "Trên chính thức dòng nào cũng có dòng gốc là chính nó" như một khác biệt của bản chính thức | Là hành vi của lõi Lilog khi dòng xuất hết / nhận hết, bản thử cũng vậy | Không dựa `org_line_id`; xem §3.1 |
| Gói chặn nhập tay phiếu đã gửi XECA | Lõi không có điểm móc trước khi nhập; gói không được ghi đè hàm lõi | Không làm; báo phương án (§7) |
| Mọi hành vi mới mặc định tắt | `integ.xeca.auto_ship_report` mặc định **bật** | Là phần sửa lỗi chính; tắt được bằng một thiết lập |
| Mang các sửa của gói 2.1.1-rc.1 | Không mang | Giữ bản sửa nhỏ; các sửa đó đi cùng đợt 3 |

## 7. Việc ngoài phạm vi gói: chặn nhập tay

Cần đội Lilog thêm điểm móc trước `wh.inventory.receive` để gói từ chối nhập tay phiếu có vận đơn XECA chặng 1 chưa tới bước 12. Chi tiết ba
phương án: ghi chú phát hành, mục 7. Tới khi có: §3.3 bảo đảm không nhập đôi.

## 8. Kiểm thử

| Mã | Nội dung | Ở đâu |
|---|---|---|
| D1 | Dựng đúng ba phiếu kẹt (mã dòng, số lượng, đợt tách thật): báo cũ bị từ chối, gửi lại được nhận, tờ khai tự cấp, bước 7 → 12, tồn Lilog không đổi, cước | gói `test/test_luong_tron.js`; XECA `test/it_flow.js`; chạy trọn vòng trên bản thử cặp |
| D2 | Luồng chuẩn, phiếu tách nhiều lô, xuất hai đợt, chưa nhận: bước 12 nhận đủ mọi lô | gói `test/test_luong_tron.js`; bản thử cặp |
| D3 | Xuất trước khi tài xế nhận việc: XECA giữ báo; xuất một phần không báo | gói, XECA, bản thử cặp |
| D4 | Chặn nhập tay | **không có** — chưa làm (§7) |
| D5 | Ứng dụng 1.1.1 với máy chủ mới | XECA `test/it_flow.js` (mức máy chủ); ứng dụng dựng từ nhãn `v1.1.1` trên máy ảo Android với bản thử cặp: bước 7 → 11 trên ứng dụng, bước 12 trên web — đạt (22/12/2026) |

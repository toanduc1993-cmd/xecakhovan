# Ghi chú phát hành — ycbs03.4: máy chủ cho ứng dụng 1.3.0, người nhận tại bến là tài xế đối tác

**Ngày soạn:** 25/12/2026.
**Trạng thái:** nhãn thử `ycbs03.4-rc.2` (thay `ycbs03.4-rc.1`, nhãn rc.1 giữ nguyên). Đã thử trên cặp bản thử trong máy, **chưa thử
trên lab**.
**Người quyết định:** anh Toàn (phụ trách sản phẩm XECA). Anh Toàn duyệt bản 1.3.0 ngày 25/12/2026. Anh Toàn quyết "người nhận
tại bến là tài xế đối tác được gán, không nhập tay từng đơn" cùng ngày.

| Thành phần | Nhánh | Đặt trên | Nhãn thử |
|---|---|---|---|
| XECA Kho vận (kho `xecakhovan`) | `tinh-nang/giao-dien-moi` | nhãn chính thức `ycbs03.3` (d69ff36d) | `ycbs03.4-rc.2` |
| Ứng dụng tài xế (kho `App-drive`) | `tinh-nang/giao-dien-moi` | — | `v1.3.0-rc.2` (1.3.0, bản dựng 22) |
| Gói tích hợp Lilog (kho `integ-XECA`) | — | — | **không đổi**, giữ `v2.1.2` |

## 1. Bản này làm gì

### 1.1. Người nhận tại bến là tài xế đối tác được gán

Trước đây, Vận hành đối tác nhập tay người nhận tại bến (họ tên, số điện thoại) cho từng đơn chặng 1. Từ bản này:

1. **Nguồn duy nhất là hồ sơ tài xế đối tác.** Máy chủ lấy họ tên và số điện thoại từ hồ sơ của tài xế (bảng `res_party`, cột
   `name` và `mobile`). Máy chủ tự ghi vào đơn ở bước 3 "Xác nhận" và khi "Đổi tài xế đối tác", trong cùng giao dịch. Nơi gọi cũ còn
   gửi họ tên / số thì máy chủ bỏ qua. Đổi tài xế thì thay cả tên lẫn số, không giữ số của người cũ.
2. **Tài xế chưa có số, hoặc số sai định dạng:** máy chủ từ chối "Xác nhận" và "Đổi tài xế đối tác" với câu: "Tài xế <tên> chưa có số
   điện thoại. Khai số cho tài xế này trước (chỉ khai một lần)."
3. **Khai số điện thoại tài xế** (lưu vào hồ sơ tài xế):
   - Quản trị XECA khai và sửa được số của mọi tài xế.
   - Vận hành đối tác chỉ khai được khi số đang trống, và chỉ với tài xế thuộc kho trung chuyển của mình. Muốn sửa số đã có thì báo
     Quản trị XECA.
   - Máy chủ kiểm quyền, không chỉ ẩn nút.
   - Mỗi lần khai đều ghi lịch sử: ai khai, lúc nào, số đã che (ví dụ "090*****43"). Mục lịch sử là "Khai số điện thoại tài xế đối
     tác", loại `kv.driver.phone`.
4. **Số hoặc tên trong hồ sơ đổi:** máy chủ cập nhật mọi đơn chặng 1 đang gán tài xế đó mà chưa bàn giao tại bến. Đơn đã bàn giao giữ
   nguyên. Nếu hồ sơ bị sửa ở màn Parties (ngoài mô-đun), máy chủ lấy lại số mới khi mở chi tiết đơn, hoặc ở bước 6.
5. **Bước 6, tài xế XECA nhận việc:** đơn thiếu người nhận thì máy chủ tự lấy từ hồ sơ tài xế đối tác rồi cho nhận việc. Chỉ chặn khi
   hồ sơ chưa có số, với câu: "Tài xế <tên> chưa có số điện thoại — báo vận hành đối tác khai số."
6. **Lilog gửi sửa đơn:** đơn đã gán tài xế đối tác thì người nhận do BTCOM gửi không ghi đè. Đơn chưa gán thì vẫn lưu như cũ.
7. **Không đổi:** không gửi thêm hay bớt trường nào về Lilog. Không ghi số điện thoại vào nhật ký máy chủ. Phạm vi người được xem số
   giữ như cũ.

**Trên web:**
- Hộp "Xác nhận" và hộp "Đổi tài xế đối tác" bỏ các ô người nhận, giờ hẹn, ghi chú. Chọn tài xế xong, hộp hiện một dòng chỉ đọc:
  "Người nhận tại bến: <tên> · <số>".
- Tài xế chưa có số thì hộp hiện ô "Số điện thoại tài xế (chỉ khai một lần)" và nút "Lưu số". Lưu xong mới bấm được "Xác nhận".
- Bỏ nút "Người nhận tại bến" trên chi tiết yêu cầu.
- Màn Kho trung chuyển, bảng "Người thuộc kho" có thêm cột "Số điện thoại". Tài xế chưa có số được đánh dấu vàng "Chưa có số". Quản trị
  sửa số ngay trên bảng.

**Ghi chú cho đợt 3 (Gói D).** Cách làm này **thay phần người nhận tại bến chặng 1 của Gói D** (`lib/receiver.js` trên nhánh
`dot-3/ycbs03`). Khi ghép đợt 3 sau này, không được làm ngược lại:
- người nhận tại bến chặng 1 luôn lấy từ hồ sơ tài xế đối tác (`lib/station-receiver.js`). Không quay về "chưa gán thì dùng người
  nhận BTCOM nhập ở bước 1";
- bước 6 chỉ chặn khi hồ sơ tài xế chưa có số. Không dùng thiết lập "chặn từ ngày" (`xeca-khovan.receiver.block_from`) cho chặng 1;
- sự kiện đổi người nhận từ Lilog không được ghi đè người nhận chặng 1 của đơn đã gán tài xế đối tác. Quy tắc này giống `ingest.js`
  ở bản này;
- phần còn lại của Gói D (khối người nhận theo người xem, chặng 2) ghép được như đặc tả.

### 1.2. Bước 10 tự động — mặc định TẮT

Thiết lập `xeca-khovan.flow.auto_start_transit`, mặc định `false`, tức là giữ như bản đang chạy.
- **Khi bật:** tài xế đối tác nhận hàng ở bến xong thì hệ thống ghi luôn bước 10 và đơn sang "Đang về kho". Người làm ghi là `system`.
- Sự kiện gửi Lilog không đổi.
- Ứng dụng cũ còn bấm "Bắt đầu" thì máy chủ trả thành công và không ghi thêm.

Thiết lập `xeca-khovan.sla.transit_hours`, mặc định `-`, là ngưỡng nhắc "đang về kho quá lâu". Giá trị `-` nghĩa là 18 giờ khi tắt
bước 10 tự động, 24 giờ khi bật.

### 1.3. "Việc của tôi" thêm trường cho ứng dụng 1.3.0

Chỉ thêm trường, không đổi hay bỏ trường cũ. Ứng dụng 1.1.x bỏ qua các trường mới.

### 1.4. Thêm ở rc.2: tên bưu điện không lặp

Tin Zalo ghi tên bưu điện chặng 2. Tên điểm giao trống hoặc đúng bằng "Bưu điện" mà địa chỉ đã bắt đầu bằng "Bưu điện …" thì máy chủ
dùng luôn phần tên đó, ví dụ "Bưu điện Cửa Lò", không còn ghép thành "Bưu điện Bưu điện Cửa Lò". Ứng dụng 1.3.0 bản dựng 22 dùng cùng
quy tắc. Các trường hợp khác giữ như rc.1.

## 2. Thay đổi kỹ thuật

| Hạng mục | Nội dung |
|---|---|
| Bảng mới | **Không có.** Không chạy `db --sync` |
| Migration | Không có |
| Thiết lập mới (máy chủ tự tạo khi khởi động, chỉ tạo nếu chưa có) | `xeca-khovan.flow.auto_start_transit` = `false` · `xeca-khovan.sla.transit_hours` = `-`. Hai thiết lập của ycbs03.3 (`zalo.daily_summary`, `zalo.daily_sent`) vẫn còn |
| Ghi dữ liệu | Khai số: ghi `res_party.mobile` (bảng hồ sơ dùng chung của hệ thống). Người nhận: ghi `kv_request.receiver_name`, `receiver_phone`, `receiver_changed_at` |
| Lịch chạy | Không đổi. Việc 01:30 và tin tổng hợp Zalo 12:00 giữ nguyên |
| Gói Lilog | Không đổi, giữ `v2.1.2` |

## 3. Triển khai — máy chủ trước, ứng dụng sau

**Trước khi lên bản (chỉ đọc):** lấy danh sách tài xế đối tác chưa có số. Vận hành sẽ khai số cho những người này ngay sau khi lên
bản:

```sql
SELECT h.name AS kho, p.id, p.name AS tai_xe,
       CASE WHEN coalesce(trim(p.mobile), '') = '' THEN 'chưa có số' ELSE 'có số' END AS so_dien_thoai
FROM kv_hub_user hu JOIN kv_hub h ON h.id = hu.hub
JOIN tp_driver d ON d.id = hu.party JOIN res_party p ON p.id = d.id
ORDER BY 1, 3;
```

1. Lên mã XECA nhãn `ycbs03.4-rc.2` trên cả hai máy. Gói Lilog giữ nguyên.
2. Tránh hai khung giờ: **11:45–12:35** (tin tổng hợp Zalo) và **01:20–01:45** (việc hằng ngày 01:30). Lý do như ghi chú
   ycbs03.3.
3. Khởi động lại máy chủ XECA. Nhật ký phải có dòng `TỔNG KẾT KHỞI ĐỘNG XECA Kho vận: ĐẠT`. Kiểm thiết lập:
   `SELECT id, _value FROM res_setting WHERE id IN ('xeca-khovan.flow.auto_start_transit', 'xeca-khovan.sla.transit_hours')`.
   Kết quả phải là `false` và `-`.
4. **Khai số điện thoại tài xế đối tác:** vào XECA Kho vận → Kho trung chuyển → bảng "Người thuộc kho". Mỗi dòng vàng "Chưa có số"
   phải được khai số, mỗi người chỉ một lần. Người khai:
   - Quản trị XECA: sửa ngay trên bảng;
   - Vận hành đối tác: khai trong hộp "Xác nhận" khi chọn tài xế đó.

   Trong lúc chưa khai, đơn mới **không xác nhận được** với tài xế đó. Đơn đã xác nhận mà thiếu người nhận thì tài xế XECA **không
   nhận việc được** (bước 6).
5. **Sau khi máy chủ chạy ổn**, mới phát hành ứng dụng 1.3.0 (bản dựng 21). Ứng dụng 1.1.1 vẫn chạy được với máy chủ này, nên không
   cần ép tài xế cập nhật cùng lúc.

Đơn chặng 1 đang chờ lúc lên bản: người nhận được lấy lại từ hồ sơ tài xế đối tác khi mở chi tiết, ở bước 6, hoặc khi khai số.
Tên hoặc số đã nhập tay trước đó sẽ bị thay bằng hồ sơ tài xế.

## 4. Bật bước 10 tự động (khi anh Toàn quyết, không bắt buộc)

Bản này để tắt. Muốn bật thì đặt `xeca-khovan.flow.auto_start_transit` = `true` (System → Settings). Không cần khởi động lại. Có thể
đặt thêm `xeca-khovan.sla.transit_hours` nếu muốn ngưỡng khác 24 giờ.

## 5. Quay lui

**Ứng dụng:** gỡ bản 1.3.0 khỏi kênh phát hành, giữ 1.1.1. Ứng dụng 1.3.0 đã thử chạy được với máy chủ ycbs03.2, nên tài xế đã cài
1.3.0 vẫn làm việc được nếu máy chủ hạ về bản trước.

**Máy chủ:** hạ về `ycbs03.3`. Tránh hai khung giờ như mục 3. Không cần gỡ gì thêm:
- Không có bảng mới, không có migration. Hai thiết lập mới ở lại trong `res_setting`; `ycbs03.3` bỏ qua chúng.
- Số điện thoại đã khai nằm trong hồ sơ tài xế, vẫn đúng với bản cũ. Người nhận đã ghi vào đơn cũng vẫn hợp lệ.
- Sau khi hạ, hộp "Xác nhận" trên web trở lại như cũ: Vận hành đối tác lại nhập tay người nhận.
- Nếu đã bật bước 10 tự động thì sau khi hạ, tài xế đối tác lại phải bấm "Bắt đầu" như trước. Đơn đã sang "Đang về kho" giữ nguyên.

## 6. Kiểm thử đã chạy (cặp bản thử trong máy, 25/12/2026)

**rc.2:**
- **Kiểm thử tự động máy chủ:** 524 kiểm thử, 516 đạt, 6 không đạt, cùng sáu lỗi môi trường như rc.1 (in PDF và `reset_prod_data`
  của máy thử); không có lỗi mới. Thêm kiểm thử tên bưu điện không lặp.
- **Chạy chặng 1 và chặng 2 bằng ứng dụng 1.3.0 bản dựng 22:** đạt. Máy chủ vẫn bắt buộc vị trí ở bước giao bưu điện và vẫn giữ
  quy tắc khoảng cách khi về tới kho.

**rc.1:**
- **Kiểm thử tự động máy chủ:** 523 kiểm thử, 515 đạt, 6 không đạt. Trên `ycbs03.3`: 487 kiểm thử, 479 đạt, 6 không đạt. Sáu lỗi
  này là cùng các lỗi môi trường in PDF và `reset_prod_data` của máy thử; không có lỗi mới.
- **Người nhận tại bến:** đạt cả 11 trường hợp:
  1. tài xế có số;
  2. chưa có số;
  3. khai số rồi xác nhận;
  4. đổi tài xế;
  5. đổi số khi đơn đang chờ;
  6. đổi số khi đơn đã bàn giao (giữ nguyên);
  7. sửa hồ sơ ngoài mô-đun rồi mở chi tiết;
  8. đơn cũ thiếu người nhận tới bước 6;
  9. vận hành đối tác sửa số đã có (bị từ chối);
  10. vận hành kho khác khai số (bị từ chối);
  11. Lilog gửi lại đơn (không ghi đè).
- **Chạy hết chặng 1 và chặng 2 bằng ứng dụng 1.3.0:** đạt. Chạy chặng 1 bằng ứng dụng 1.1.1: đạt, và 1.1.1 hiện đúng câu chặn mới ở
  bước 6.
- Sự kiện gửi Lilog có cùng bộ trường như trước.

## 7. Điểm cần biết

- Khai hoặc đổi số một tài xế thì máy chủ ghi lại người nhận trên **mọi** đơn chặng 1 đang chờ của tài xế đó, ngay trong lần bấm.
- Vận hành đối tác không sửa được số đã có, kể cả số sai định dạng. Việc này phải báo Quản trị XECA.
- Lệnh "Người nhận tại bến" (`set_receiver`) vẫn còn cho nơi gọi cũ. Với đơn đã gán tài xế đối tác, lệnh này bỏ qua họ tên và số.
- Danh sách "Việc của tôi" của tài xế chỉ lấy 100 đơn cập nhật gần nhất. Giới hạn này có từ trước. Đổi số một tài xế có nhiều đơn
  đang chờ sẽ đẩy các đơn đó lên đầu danh sách.

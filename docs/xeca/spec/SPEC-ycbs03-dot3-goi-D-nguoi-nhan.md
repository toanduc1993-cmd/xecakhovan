# Đặc tả – YCBS-03 đợt 3, Gói D: Người nhận (YC3-03, YC3-06; tài liệu mục 6)

| Mục | Nội dung |
|---|---|
| Kho mã | `xecakhovan` (máy chủ, trang web), `integ-XECA` (gói 2.2.0), `App-drive` (ứng dụng 1.2.0 — gói ứng dụng của Phần 3) |
| Thứ tự | XECA Kho vận trước (nhận sự kiện mới), gói sau, ứng dụng sau cùng |
| Thiết lập (mặc định tắt) | XECA: `xeca-khovan.receiver.enabled`, `xeca-khovan.receiver.partner_ops_phone`, `xeca-khovan.receiver.block_from` (`-` = chỉ cảnh báo). Gói: `integ.xeca.receiver_update` |

## 1. Khối người nhận (XECA, `lib/receiver.js`) — mục 6.2.1–6.2.3, 6.2.6

Chi tiết yêu cầu trả thêm `receiver_block` (chỉ khi bật `xeca-khovan.receiver.enabled`; tắt thì không có khóa này — trang web, ứng dụng như cũ):

| Người xem | Người nhận | Người giao |
|---|---|---|
| Chặng 1, tài xế XECA | tài xế đối tác được gán ở bước 3 (họ tên, di động); chưa gán thì người nhận BTCOM nhập ở bước 1; nơi gặp: điểm bàn giao tại bến; giờ hẹn | — |
| Chặng 1, tài xế đối tác | kho trung chuyển: tên kho, người phụ trách, số điện thoại của kho (màn Kho trung chuyển), địa chỉ | tài xế XECA được gán |
| Chặng 2 (tài xế đối tác, vận hành) | người nhận tại bưu điện từ điểm giao Lilog gửi (`contact_name`, `contact_phone`), địa chỉ, ghi chú | — |

**Số điện thoại:** tài xế được gán và đơn chưa đóng; Vận hành XECA; Vận hành đối tác chỉ khi bật `xeca-khovan.receiver.partner_ops_phone`
(quyết định đợt 3). Không đủ điều kiện: máy chủ không trả số (không chỉ ẩn trên màn hình). Ứng dụng xoá số khỏi dữ liệu lưu trên máy khi đơn đóng
(phần ứng dụng). Khối có `missing` (thiếu họ tên hoặc số điện thoại) và `changed_at` (lần đổi người nhận gần nhất).

## 2. Thiếu người nhận — mục 6.2.4

Luôn cảnh báo (`missing`, nhãn "thiếu người nhận" trên trang web, băng trên ứng dụng). Từ ngày `xeca-khovan.receiver.block_from` (YYYY-MM-DD, giờ Việt
Nam) bước 6 tài xế XECA nhận việc (chặng 1) bị chặn khi thiếu người nhận tại bến. Đặt ngày = ngày phát hành + 14 ngày (ghi chú phát hành). Vận hành
XECA đổi được; mỗi lần **lùi** ngày, việc hằng ngày báo nhóm Telegram XECA (`xeca-khovan.receiver.block_from_notified` ghi ngày đã báo).
Chặng 2 không có bước nhận việc của tài xế; thiếu người nhận đã chặn in phiếu xuất kho (Gói A).

## 3. Đổi người nhận — mục 6.2.5, 6.4

**Gói** (`lib/receiver-update.js`, quyền `integ_xeca_manage`, bật `integ.xeca.receiver_update`): nút "Đổi người nhận" ở vận đơn chặng 2 đã tới XECA,
chưa giao xong (không ở delivered / completed / archived / returned / cancelled / rejected), vận đơn chưa huỷ. Hộp thoại ba ô (họ tên, số điện
thoại bắt buộc; ghi chú). Kiểm như mục 2.5 (`lib/drop-check.js`). Vận đơn còn Nháp: hàm ghi của Lilog (`tp.order.write`); đã khoá: lưu ở bảng
của gói `xeca_link.receiver_override` (migration mới, chỉ DDL) — **không cần sửa Lilog** (mục 6.4.3 không phát sinh việc ngoài gói). Lịch sử vận đơn
(hàm lịch sử của Lilog) ghi trước / sau. Gửi `transport_request.receiver_updated` `{source_id, receiver: {name, phone, note}, by}` qua hàng đợi gửi
hiện có (gửi lại khi lỗi). Gửi lại vận đơn về sau (sự kiện updated) mang người nhận hiện hành. Chi tiết đơn hàng hiện người nhận hiện hành và người
nhận trên vận đơn Lilog.

**XECA** (`lib/ingest.js` `handleReceiverUpdated`): chỉ đổi họ tên, số điện thoại, ghi chú (chặng 2: điểm giao; chặng 1: người nhận tại bến BTCOM
nhập); không đổi trạng thái, dòng hàng; đơn đã đóng thì từ chối; mốc nhật ký `receiver_updated` (trước / sau); thông báo đẩy "Người nhận đã thay
đổi — mở đơn để xem" cho mọi tài xế đang giữ đơn. XECA nhận sự kiện này kể cả khi tắt `xeca-khovan.receiver.enabled` (bên nhận hiểu dữ liệu mới).

## 4. Tiêu chí nghiệm thu → kiểm thử

| Tiêu chí | Kiểm thử |
|---|---|
| 1. Tài xế XECA và tài xế đối tác mở cùng đơn chặng 1 thấy đúng người | XECA `test_receiver.js` (máy chủ); ứng dụng: gói ứng dụng |
| 2. Chặng 2: họ tên, số điện thoại người nhận tại bưu điện | `test_receiver.js`; ứng dụng |
| 3. Đơn đóng không còn số điện thoại, kể cả khi mất mạng | máy chủ không trả số (`test_receiver.js`); ứng dụng xoá số đã lưu |
| 4. Đổi người nhận khi đơn ở bước 16: ứng dụng hiện băng trong 60 giây, trạng thái giữ nguyên | gói `test_receiver_update.js` + XECA `test_receiver.js` (tệp mẫu chung `test/fixtures/dot3-goi-d/`); băng và thông báo: ứng dụng |

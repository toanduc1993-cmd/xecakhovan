# Đặc tả – YCBS-03 đợt 3, Gói E: "Hàng đang đi đường" (YC3-02; tài liệu mục 9)

## Phần 1 (mục 9.1) — trong `integ-XECA`

| Mục | Nội dung |
|---|---|
| Thiết lập | `integ.xeca.in_transit_screen` (mặc định `false`). Tắt: không có menu, trang và tệp CSV trả 404, hàm từ chối — như 2.1.1. Bật xong **khởi động lại Lilog** để menu hiện |
| Quyền | `integ_xeca_view` |
| Dữ liệu | `lib/in-transit.js`, chỉ đọc: chặng 1 = dòng phiếu chuyển kho trạng thái "Đã xuất" (rời kho tổng, kho trung chuyển chưa nhập); chặng 2 = dòng phiếu xuất kho "Đã xuất" mà đơn XECA chưa giao xong (không ở delivered / completed / archived / returned / cancelled). Chỉ đơn đối tác đã xác nhận, vận đơn chưa huỷ (quy tắc Gói H `lib/link-status.js`) |
| Hai cách xem | Theo mặt hàng: mã, tên, lô, hạn dùng, đơn vị, số lượng, số kiện (số Lilog; trống nếu có dòng chưa có số), số vận đơn. Theo vận đơn: vận đơn (mã XECA, phiếu), chặng, trạng thái XECA, kho đi, nơi đến, ngày xuất, số dòng, số kiện, khối lượng |
| Lọc | chặng, kho trung chuyển, mã / tên hàng, khoảng ngày xuất (giờ Việt Nam) |
| Xuất Excel | Tệp CSV UTF-8 có BOM (mở thẳng bằng Excel) — cùng cách Gói G việc 5 (quyết định số 29: không dùng thư viện in chỉ chạy trên Linux) |
| Giới hạn | 5.000 dòng mới nhất một lần (báo trên màn hình) |

"Ngày xuất" lấy theo lần cập nhật cuối của dòng phiếu đã xuất (Lilog không có cột ngày xuất riêng trên dòng).

## Phần 2 (mục 9.2) — cổng vị trí hàng trong XECA, cột trong gói

| Mục | Nội dung |
|---|---|
| XECA (9.2.1) | `kv.request.locations({source_ids})` qua API v2 (cùng đường gói đang gọi `ingest`, `tokhai`), quyền `kv_b01_ingest` (tài khoản dịch vụ Lilog). Tối đa 200 vận đơn. Mỗi vận đơn: bước (mốc gần nhất), trạng thái, bên đang giữ hàng (kho tổng, tài xế XECA, tài xế đối tác, kho trung chuyển, bưu điện), họ tên người giữ — **không trả số điện thoại**, thời điểm mốc gần nhất, cảnh báo chậm theo `lib/sla.js`; vận đơn không có trên XECA ở `missing`. Bốn câu truy vấn cho cả lô (`lib/locations.js`) |
| Gói (9.2.2) | `providers/xeca-khovan.js` `locations`; thiết lập `integ.xeca.in_transit_location` (mặc định `false`; chỉ bật khi XECA đợt 3 đã lên). Bật: màn "Hàng đang đi đường" thẻ "Theo vận đơn" thêm cột "Vị trí (XECA)", gọi khi mở và khi bấm "Tải lại", theo lô 200 |
| 9.2.3 | Không lấy được (XECA tắt, lỗi mạng, XECA cũ): phần 1 vẫn hiện, cột để trống, dòng "Chưa lấy được vị trí từ XECA, bấm tải lại" |
| Tiêu chí | 200 vận đơn trả lời dưới 2 giây (`test_locations.js`); cặp: 40 vận đơn 0,16 giây; tắt XECA phần 1 vẫn hiện; không có số điện thoại (kiểm cả hai phía) |


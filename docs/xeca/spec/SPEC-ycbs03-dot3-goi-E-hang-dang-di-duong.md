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

Bổ sung khi làm Gói E phần 2 (mục dưới).

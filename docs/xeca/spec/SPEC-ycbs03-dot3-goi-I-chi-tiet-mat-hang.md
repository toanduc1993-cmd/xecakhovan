# Đặc tả – YCBS-03 đợt 3, Gói I phần còn lại (mục 7.1–7.3, 7.5): chi tiết mặt hàng khi tạo lệnh giao chặng 2

| Mục | Nội dung |
|---|---|
| Kho mã | `integ-XECA` (`dot-3/ycbs03`, gói 2.2.0). XECA không đổi |
| Thiết lập | `integ.xeca.out_detail_table` (mặc định `false`). Tắt: màn hình và dữ liệu trả về như 2.1.1 |
| Mục 7.4 | Đã làm ở đợt 1 (chi tiết đơn hàng từ "Vận đơn gửi XECA") |

**7.1–7.3.** Màn "Tạo yêu cầu XECA", chặng 2, chọn một phiếu xuất kho có sẵn → dưới khối người nhận hiện bảng: mã hàng, tên hàng, đơn vị, số lượng,
quy cách (số đơn vị một thùng), số kiện, khối lượng (kg = kg/đơn vị cơ bản × số cơ bản), lô và hạn dùng **dự kiến** (đúng cách giữ lô khi tạo
lệnh: hết hạn trước xuất trước, bỏ lô thiếu hạn dùng, một vị trí — `lib/request.js` `planOutHolds`). Dòng tổng: số lượng, số kiện (trống nếu có
dòng chưa có số), khối lượng. Dòng có vấn đề tô đỏ, kèm lý do và "sẽ không tạo được lệnh" / "cảnh báo":
- thiếu khối lượng → chặn (đợt 3 Phần 1, lỗi 5);
- thiếu quy cách → chặn khi bật `integ.xeca.block_missing_pack`, không thì cảnh báo;
- không đủ tồn có hạn dùng ở một vị trí → chặn (như khi tạo lệnh).

**7.5 — KHÁC tài liệu (theo quyết định Ban sản phẩm 01/12/2026 lần 2, Gói C):** số kiện là **số Lilog** (`qty_box`), không tính "x thùng + y lẻ"
bằng công thức `lib/packs.js` cũ. Bật `integ.xeca.packs_from_packaging` (đợt 3 việc 12) thì dòng Lilog trống được gói tính, ghi "(gói tính)".
Tiêu chí "25 chai, 12 chai một thùng: 2 thùng + 1 chai" thay bằng: bảng hiện **2,08** đúng số Lilog, trùng phiếu xuất kho (bật số kiện) và ứng dụng.

**Kiểm thử** `integ-XECA/test/test_out_detail.js` (đường thật `previewOut`).

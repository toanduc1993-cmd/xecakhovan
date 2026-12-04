# Ghi chú phát hành – YCBS-03 đợt 3 (bản nháp, cộng dồn theo từng phần)

| Mục | Nội dung |
|---|---|
| Gửi | Đội triển khai XECA Kho vận; Đội quản trị Lilog (Quantv); Đối soát; Ban sản phẩm |
| Kho mã | Nhánh trên máy `dot-3/ycbs03` của `xecakhovan`, `integ-XECA`, `App-drive` — **chưa phát hành** |
| Phiên bản | Gói `@liberico-ai/integ-xeca` **2.2.0** (gồm toàn bộ 2.1.1); ứng dụng tài xế 1.2.0 (phiên bản tối thiểu không nâng) |
| Thứ tự | **XECA Kho vận đợt 3 trước** → gói 2.2.0 → (ứng dụng). XECA hiểu cả dữ liệu cũ và mới |
| Nguyên tắc | Mọi hành vi mới sau thiết lập, **mặc định tắt**; tắt hết thì màn hình, bản in, dữ liệu trao đổi giống hệt bản `ycbs03-rc.3` / gói 2.1.1 |

## Phần 1 — sửa lỗi kiểm thử lab 03/12/2026

Đã phát hành riêng: XECA `ycbs03-rc.3`, gói `v2.1.1-rc.1` — [ghi chú bản vá](GHI-CHU-PHAT-HANH-ycbs03-rc.3-integ-xeca-2.1.1.md). Đợt 3 chứa
nguyên các sửa này. Lỗi 9 (trang 404 lộ đường dẫn mã nguồn) làm trong đợt 3 — bổ sung vào tệp này khi xong.

## Phần 2 — việc Lilog chuyển về gói (C1–C4)

Đặc tả: [SPEC-ycbs03-dot3-phan-2-viec-lilog-ve-goi.md](SPEC-ycbs03-dot3-phan-2-viec-lilog-ve-goi.md). C5 nằm trong Gói D (Phần 3); C6 bỏ.

### 2.1. Thay đổi người dùng thấy (khi đã bật)

- **Tự đóng phần đã nhập lại (C1):** sau "Duyệt nhập lại" / "Nhập lại phần chênh", khi kho trung chuyển nhập kho xong, phiếu chuyển kho không còn
  treo phần đã về kho tổng; lịch sử vận đơn "XECA: tự đóng phần đã nhập lại kho tổng trên phiếu chuyển kho", lý do nêu phiếu nhập trả. Còn treo
  nhiều hơn số đã nhập lại (hàng mất thật) thì không tự đóng, chuông báo thủ kho chốt tay.
- **Số kiện theo dòng gốc (C2, C3):** báo xuất kho gửi XECA tổng số kiện các lô đúng bằng số Lilog của dòng gốc (2,08 thay cho 2,09); chi tiết đơn
  hàng trên Lilog đúng số dòng gốc kể cả sau khi kho trung chuyển nhập kho.
- **Gói tính số kiện (C4):** dòng Lilog để trống mà mặt hàng có quy cách → số tính từ quy cách, hiện **"(gói tính)"** trên Lilog (chi tiết đơn hàng)
  và XECA (chi tiết yêu cầu; tổng ghi "(có số gói tính)"). Bản in không đổi mẫu.
- Sửa kèm: chi tiết đơn hàng trên Lilog không còn mất dòng hàng khi dòng gốc bị huỷ sau "Chốt chênh lệch" (phần đã nhận ở dòng tách).

### 2.2. Thiết lập mới

| Thiết lập | Hệ thống | Mặc định | Điều kiện bật |
|---|---|---|---|
| `integ.xeca.auto_close_returned` | Lilog | `false` | Đã cấp quyền `wh_inv_close_shortage` cho tài khoản dịch vụ (`integ.xeca.service_user`, vai trò "XECA - tài khoản dịch vụ") |
| `integ.xeca.packs_by_origin` | Lilog | `false` | Khi đã bật số kiện (Gói C). Không đổi kiểu dữ liệu gửi XECA |
| `integ.xeca.packs_from_packaging` | Lilog | `false` | **Chỉ sau khi XECA Kho vận đợt 3 đã lên** (XECA cũ từ chối trường `qty_box_source`) |

### 2.3. Dữ liệu và cấu trúc

| Hệ thống | Thay đổi | Cách lên |
|---|---|---|
| XECA Kho vận | Cột mới `kv_request_line.qty_box_source` (chuỗi, cho phép trống) | Đồng bộ bảng của bản triển khai (`deploy.sh`): chạy thử chỉ có một dòng `ADD COLUMN qty_box_source`, không có lệnh xoá |
| Gói | Migration mới `1796500000000_integ-xeca-dot3-ship-origins.js` (chỉ DDL): `xeca_link.ship_origins JSONB` | Lệnh cập nhật của Lilog chép migration, `npm run migrate`; bước cài đặt của gói kiểm cột (thiếu thì khung đỏ) |
| Dữ liệu trao đổi | Trường mới không bắt buộc `qty_box_source` ("lilog" / "package") trên dòng hàng (tạo / sửa yêu cầu, báo xuất kho) | XECA nhận từ đợt 3; gói chỉ gửi khi bật `integ.xeca.packs_from_packaging` |

Không có lệnh chạy tay. Quyền `wh_inv_close_shortage` cho tài khoản dịch vụ: quản trị Lilog cấp trên màn vai trò (lệnh dựng môi trường của gói
`scripts/setup-xeca.js` đang đóng băng nên không tự cấp).

### 2.4. Hạn chế đã biết

- Lịch sử phiếu Lilog vẫn ghi "Chốt chênh lệch (hao hụt)" cho phần gói tự đóng, và báo cáo hao hụt của Lilog vẫn có dòng này (chức năng của Lilog,
  gói không sửa); lý do ghi rõ mã phiếu nhập trả.
- Số kiện "gói tính" là số ước tính từ quy cách hiện tại, không phải số Lilog đã ghi trên phiếu.

### 2.5. Kiểm trên Lilog thử / lab

| # | Kiểm | Đạt khi |
|---|---|---|
| P1 | Tắt cả ba thiết lập: một đơn chặng 1 từ tạo tới nhập kho | Như gói 2.1.1: không có dấu "gói tính", báo xuất kho cộng dòng tách, phần đã nhập lại vẫn treo |
| P2 | Bật `auto_close_returned`, tài xế báo thiếu, duyệt nhập lại, kho trung chuyển nhập phần còn lại | Phiếu chuyển kho hoàn tất; lý do nêu phiếu nhập trả; không có chuông "THIẾU" |
| P3 | Như P2 nhưng chưa cấp quyền cho tài khoản dịch vụ | Nhập kho vẫn xong; chuông và lịch sử nêu lỗi quyền và cách chốt tay |
| P4 | Bật `packs_by_origin`, xuất một dòng từ hai lô | Tổng số kiện hai lô bằng số dòng gốc trên XECA |
| P5 | Bật `packs_from_packaging` (sau khi XECA đợt 3 lên), dòng Lilog trống số kiện có quy cách | XECA hiện "(gói tính)"; Lilog chi tiết đơn hàng hiện "(gói tính)" |

### 2.6. Quay lui

- Tắt thiết lập là quay về hành vi 2.1.1 (không cần đổi mã). Cột `ship_origins`, `qty_box_source` để nguyên (bản cũ không đọc).
- Phần đã tự đóng là hao hụt trong Lilog (hàm của Lilog), không tự mở lại được.

### 2.7. Đã kiểm (04/12/2026)

- Kiểm thử tự động: XECA 380 bài (379 đạt, 1 bỏ qua như cũ), tích hợp 68/68; gói 337/337 cả giờ Việt Nam và giờ UTC (gồm ranh giới mô-đun).
- Cặp bản thử riêng (XECA 3713 ↔ Lilog giả lập 3717), một đơn chặng 1 (VD105, KV1-261204-00336: BIA330 72, NUOC500 25, GAO25 2) đi trọn
  bước 3–12 với cả ba thiết lập bật: Lilog tách NUOC500 thành 5 (0,42) + 20 (1,67), gói gửi 0,42 + 1,66 = 2,08; GAO25 Lilog trống → gói tính 2,
  XECA lưu "package"; tài xế báo BIA330 nhận 48, duyệt nhập lại 24 (NK24), phần còn lại gói tính 2; kho trung chuyển nhập 48 → 24 lon đã nhập lại
  được gói tự đóng, phiếu CK61 hoàn tất. Lilog đổi mối nối dòng tách khi nhập kho (C3) → chi tiết đơn hàng vẫn đúng 2,08.

# Ghi chú phát hành – bản vá lỗi kiểm thử lab 03/12/2026: XECA Kho vận `ycbs03-rc.3`, gói integ-XECA `v2.1.1-rc.1`

| Mục | Nội dung |
|---|---|
| Gửi | Đội triển khai XECA Kho vận; Đội quản trị Lilog (Quantv); Đối soát |
| Ngày | 04/12/2026 |
| XECA Kho vận | Nhãn **`ycbs03-rc.3`** trên nhánh `phat-hanh/ycbs03-2026-12` = `ycbs03-rc.2` + 4 commit sửa lỗi + commit tài liệu này |
| Gói integ-XECA | Nhánh **`sua-loi/2.1.1`** tách từ `v2.1.0` (`7988b56e`), nhãn thử **`v2.1.1-rc.1`**, phiên bản gói **2.1.1**. **Chưa gộp `main`, chưa gắn `v2.1.1`**: Quantv gộp và gắn nhãn chính thức sau khi lab đạt |
| Ứng dụng tài xế | Không đổi |

## 1. Sửa những gì (người dùng thấy)

**XECA Kho vận (web)**
1. Chi tiết yêu cầu: khi **tắt** số kiện (`xeca-khovan.packs.enabled = false`) không còn dòng "Chưa có tổng số kiện thực giao — tài xế nhập từng dòng".
2. Bảng kê tháng và tệp Excel: khi tắt số kiện **không còn cột "Số kiện"** (trước đây cột trống).
3. Bảng kê tháng: nút "Chốt bảng kê" chỉ Đối soát thấy (trước đây Vận hành đối tác cũng thấy, bấm thì bị từ chối); "Xác nhận" và cột "Khiếu nại"
   chỉ bên được xác nhận của đúng quan hệ thấy.
4. Bảng kê tháng: câu hướng dẫn khi tháng chưa có lượt nói đúng cách tính hiện hành (lượt tính khi nhập kho trung chuyển ở bước 12, giao lại / trả
   về kho ở bước 18; bảng kê tạm tính cập nhật trong vài phút).

**Gói integ-XECA (Lilog → Vận chuyển → XECA)**
5. "Vận đơn gửi XECA": **không còn nút "Xuất kho XECA"** ở đơn chặng 1 mà tài xế XECA **đã nhận hàng** (từ "Đang chuyển ra bến"), kể cả khi lần
   báo xuất kho trước bị XECA từ chối; máy chủ từ chối, tồn kho không đổi. Trước đây bấm được và xuất thêm hàng — lệch tồn.
6. "Tạo yêu cầu XECA": mặt hàng **thiếu khối lượng** bị báo ngay, không lập phiếu, vận đơn (cả lệnh chặng 2 tạo từ phiếu xuất kho có sẵn).
   Vận đơn đã tạo mà gửi XECA bị lỗi, chưa tới XECA (vd thiếu khối lượng) có nút **"Huỷ"** và dòng nhắc "Bổ sung khối lượng … rồi bấm Gửi lại".
7. "Chốt chênh lệch" chỉ hiện khi đủ điều kiện (mục 3); máy chủ cũng kiểm.
8. Lỗi gửi XECA ghi cả câu lỗi gốc (vd "ENOTFOUND | getaddrinfo ENOTFOUND …"); gửi lại "Không đồng ý báo thiếu" thành công thì lỗi cũ mất.
9. Hỏi xác nhận / lý do bằng **hộp thoại trong trang** thay hộp của trình duyệt (Vận đơn gửi XECA, Đề xuất đổi lô).

Hướng dẫn sử dụng Lilog cập nhật bản 1.9: `docs/xeca/HDSD_Lilog_BTCOM_Module_XECA.md` (mục 2, 3, 7, 11).

## 2. Không đổi

- **Không đổi cấu trúc dữ liệu** ở cả hai hệ thống: XECA không có thay đổi bảng; gói không có migration mới.
- **Không có lệnh chạy tay**, không có thiết lập mới, không có quyền mới.
- Dữ liệu trao đổi XECA ↔ Lilog không đổi. Hai bản **không phụ thuộc nhau**.

## 3. Ba thay đổi hành vi cần báo người dùng

| # | Thay đổi | Ai cần biết |
|---|---|---|
| 1 | Tệp Excel bảng kê (và bảng trên màn hình) **bỏ cột "Số kiện"** khi tắt số kiện: các cột sau dịch sang trái một cột. Bật số kiện thì như cũ | Đối soát, ai có mẫu đọc tệp Excel theo vị trí cột |
| 2 | Màn "Đề xuất đổi lô từ đối tác": bấm "Duyệt" rồi **"Không"** ở hộp ghi chú thì **không duyệt** (trước đây hộp của trình duyệt huỷ vẫn duyệt với ghi chú rỗng) | Vận hành BTCOM |
| 3 | Nút "Chốt chênh lệch" chỉ hiện khi: đơn chặng 1 **đã "Xuất kho XECA"**, XECA **đã nhập kho trung chuyển xong** (trạng thái "Đã nhập kho …" trở đi), phiếu **còn dòng đã xuất chưa nhận**. Nút gọi qua gói (cần quyền "XECA - Xuất kho, in tờ khai"), gói gọi hàm `wh.inventory.close_shortage` của Lilog như trước (Lilog vẫn đòi quyền `wh_inv_close_shortage`, lý do bắt buộc) | Thủ kho kho tổng |

## 4. Thứ tự triển khai

| Số | Làm gì | Đạt khi |
|---|---|---|
| T1 | **Lab XECA:** triển khai `ycbs03-rc.3` bằng `deploy/gcp/deploy.sh` (như R2 của `ycbs03-rc.2`). Chạy thử đồng bộ bảng **không có lệnh nào**; có lệnh bất kỳ thì **dừng** | Nhật ký khởi động đủ sáu dòng "xong bước" rồi "server listening" |
| T2 | **Lab Lilog:** `scripts/bump-integ-xeca.sh v2.1.1-rc.1` (tệp `SOURCE` ghi nhãn và commit), khởi động lại Lilog. `npm run migrate` không có migration mới | `GET /version` → `modules["integ-xeca"]` = **2.1.1**; `integ.xeca.install_status` = `{"ok":true,…}`; không có khung đỏ cài đặt |
| T3 | Kiểm trên lab (mục 5) | Đạt hết; việc nào không đạt: báo anh Toàn, **chưa lên chính thức** |
| T4 | Quantv gộp `sua-loi/2.1.1` vào `main` của integ-XECA, gắn **`v2.1.1`** cùng commit với `v2.1.1-rc.1` | Có nhãn `v2.1.1` |
| T5 | **Chính thức:** gói `v2.1.1` **trước hoặc cùng lúc** với XECA `ycbs03-rc.3` (hai bản không phụ thuộc nhau; gói trước vì lỗi "Xuất kho XECA" đơn đã nhận hàng — mục 1 điểm 5, xuất thêm làm lệch tồn — nằm ở gói) | Như T1, T2 trên môi trường chính thức |

## 5. Kiểm trên lab

Tài khoản thử theo lab. Mỗi việc ghi đạt / không đạt.

| # | Kiểm | Đạt khi |
|---|---|---|
| L1 | XECA, số kiện **tắt**: mở chi tiết một yêu cầu chặng 1 | Không có chữ "Số kiện", "Chưa có tổng số kiện thực giao" |
| L2 | XECA, Đối soát: Bảng kê tháng → một bảng kê → "Xuất Excel" | Màn hình và tệp không có cột "Số kiện"; dòng tổng đúng cột khối lượng, thành tiền |
| L3 | XECA, Vận hành đối tác: bảng kê kỳ đã qua đang Nháp | Không có nút "Chốt bảng kê"; Đối soát thì có |
| L4 | XECA: Bảng kê tháng bằng tài khoản không có bảng kê tháng hiện tại | Câu "… nhập kho trung chuyển (bước 12), và khi giao lại hoặc trả về kho (bước 18) …" |
| L5 | Lilog: đơn chặng 1 tài xế XECA đã nhận hàng ("Đang chuyển ra bến") | Không có nút "Xuất kho XECA" |
| L6 | Lilog: đơn chặng 1 tài xế XECA đã nhận việc, chưa xuất kho | Vẫn có nút "Xuất kho XECA"; bấm hiện hộp thoại trong trang; "Không" thì không xuất |
| L7 | Lilog: tạo yêu cầu XECA với một mặt hàng thử chưa có khối lượng | Báo "… thiếu khối lượng (kg) trên danh mục sản phẩm …"; không có phiếu, vận đơn mới |
| L8 | Lilog: vận đơn kẹt "thiếu khối lượng" (nếu lab còn đơn như vậy từ 03/12) | Thẻ "Chưa gửi / đã huỷ" có "Gửi lại", "Huỷ", dòng nhắc. "Huỷ": vận đơn Đã huỷ, lô nhả, phiếu do gói tạo huỷ, XECA không nhận gì. Hoặc bổ sung khối lượng rồi "Gửi lại": đơn sang XECA |
| L9 | Lilog: thẻ "Đã xác nhận" | "Chốt chênh lệch" chỉ có ở đơn đã nhập kho trung chuyển còn phần chưa nhận; không có ở đơn chưa xuất kho / đang đi đường |
| L10 | Lilog: "Không đồng ý báo thiếu", "Gửi lại không sửa", "Chốt chênh lệch" để trống lý do | Hộp thoại báo "Phải nhập lý do", không gửi |
| L11 | Lilog: đề xuất đổi lô → "Duyệt" → "Không" | Đề xuất vẫn chờ duyệt |
| L12 | Lilog: chuyển đơn thử khi XECA lab tạm không truy cập được (nếu làm được) | Cột lỗi có câu lỗi gốc; XECA truy cập lại thì tự gửi được, lỗi mất |

## 6. Quay lui

- **XECA:** `deploy/gcp/deploy.sh --rollback` về ảnh `ycbs03-rc.2` — chỉ đổi ảnh, bản này không đổi bảng.
- **Gói:** `scripts/bump-integ-xeca.sh v2.1.0` rồi khởi động lại Lilog — không có migration để gỡ.
- Dữ liệu sinh ra trong lúc chạy bản vá giữ nguyên và bản cũ đọc được: vận đơn đã huỷ bằng nút "Huỷ" mới vẫn Đã huỷ; phần đã "Chốt chênh lệch"
  vẫn là hao hụt (hàm của Lilog). Không có gì cần dọn.

## 7. Đã kiểm trước khi phát hành (04/12/2026)

- XECA: `ycbs03-rc.2` + 4 commit: kiểm thử đơn vị 377 bài (376 đạt, 1 bỏ qua như cũ); kiểm thử tích hợp 68/68 và soát mã sạch trên nhánh làm việc
  có cùng mã.
- Gói: `v2.1.0` + 5 commit + phiên bản: 312/312 bài đặt cạnh mã `ycbs03-rc.3`, giờ Việt Nam và giờ UTC (gồm `test_module_boundary.js`).
- Chạy trên cặp bản thử riêng (XECA thử ↔ Lilog giả lập): nút và máy chủ chặn "Xuất kho XECA" đơn đã nhận hàng (tồn kho không đổi); chặn thiếu
  khối lượng (không tạo phiếu); "Huỷ" đơn chưa tới XECA; XECA tạm tắt rồi bật lại — đơn tự gửi lại, lỗi mất; "Chốt chênh lệch" bị từ chối đúng lý do.
- **Chưa kiểm trên Lilog thật** (lab là lần đầu): các hàm Lilog gói gọi không đổi so với `v2.1.0`, riêng "Chốt chênh lệch" nay gọi qua gói.

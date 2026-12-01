# Đặc tả YCBS-03 – Gói C: Số kiện và đối chiếu kiện khi bàn giao (YC3-04)

| Mục | Nội dung |
|---|---|
| Căn cứ | Tài liệu yêu cầu `XECA_YCBS-03_PhanXECATuPhatTrien_v1.2.md` mục 5 (và mục 7.5, mục 12 số 3); quyết định mặc định của người quản lý dự án ngày 01/12/2026 (đợt 2) |
| Kho mã | `xecakhovan` (máy chủ, web), `integ-XECA` (gói 2.1.0), `App-drive` (ứng dụng 1.2.0) — nhánh `feature/ycbs03-goi-c-so-kien` tách từ `dot-2/ycbs03` |
| Tình trạng | Đã làm, chờ bấm thử nghiệm thu |

## 1. Hiện trạng (đọc mã ngày 01/12/2026, nhánh `dot-1/ycbs03`)

- Công thức "x thùng + y đơn vị" có ở `lib/px.js` (`packText`), chỉ dùng cho phiếu xuất kho; tổng số kiện của phiếu chỉ cộng **số thùng nguyên**, không có kiện gom lẻ.
- Quy cách (`kv_request_line.pack_size`, đơn vị dòng) đến từ Lilog (`product.items_per_box` đổi theo đơn vị dòng, `integ-XECA/lib/payload.js`).
- Luồng trạng thái, tờ khai, màn hình, ứng dụng chưa có số kiện. Ứng dụng chọn biểu mẫu theo tên thao tác (`action_spec.dart`); máy chủ chỉ trả danh sách thao tác.
- **Lỗi có sẵn phát hiện khi làm:** khi Lilog báo xuất kho, XECA tách dòng theo lô và **ghi rỗng quy cách và đơn giá** của dòng (`lib/ingest.js` không giữ hai trường này). Chặng 1 trước đây không dùng hai trường nên không lộ ra.

## 2. Thiết kế

### 2.1. Một hàm tính dùng chung

`xecakhovan/modules/xeca-khovan/lib/packs.js`:
- phần thuần (`boxesOf`, `restOf`, `packText`, `summary`) **chép nguyên** sang `integ-XECA/lib/packs.js`;
- hai bên chạy cùng tệp ca mẫu `test/fixtures/goi-c/packs-cases.json`; gói chạy cạnh mã XECA thì so cả đoạn mã và tệp ca mẫu.

Số kiện = tổng số thùng nguyên của các dòng + số kiện gom hàng lẻ. Chặng 2 có thể có **tổng sửa tay** thay cho phép tính.
Mặt hàng thiếu quy cách: không tính được thùng → không có tổng (hiện "thiếu quy cách").

### 2.2. Kiện gom hàng lẻ

| Chặng | Ai nhập | Ở đâu | Lưu |
|---|---|---|---|
| 1 | Thủ kho kho tổng (không bắt buộc) | Lilog, ô "Kiện gom lẻ" cạnh nút "Xuất kho XECA" (thiết lập `integ.xeca.loose_packs_input`) | `xeca_link.loose_packs` (migration Gói C); gửi kèm **mọi** lần báo xuất kho (`loose_packs`), kể cả "Gửi lại" |
| 1 | Vận hành XECA (nếu thủ kho không nhập) | XECA, thao tác "Nhập kiện gom lẻ" (`set_loose_packs`, quyền `kv_b07_set_loose_packs`), trước bước 7 | `kv_request.meta.packs` (người nhập, nguồn) |
| 2 | Vận hành đối tác | XECA, thao tác "Số kiện" ở bước 17 (`set_packs`, quyền `kv_b17_set_packs`): kiện gom lẻ và tổng số kiện | `kv_request.meta.packs` (người sửa; tổng khác số tính theo quy cách thì bắt buộc lý do) |

Báo xuất kho của Lilog có `loose_packs` thì ghi đè số Vận hành XECA đã nhập; không có thì giữ số đang có.

### 2.3. Xác nhận theo kiện

Máy chủ quyết định cách nhập theo thao tác (`detail.packs.modes`); ứng dụng hiện theo.

| Bước | Thao tác | Cách nhập | Khớp số kiện | Lệch số kiện |
|---|---|---|---|---|
| 7 | `pick_up` | xác nhận nhanh | Một thao tác; hệ thống tự ghi số từng dòng = số đã xuất | Không xác nhận; chỉ dẫn "Báo chênh lệch" (Gói J) |
| 7 | `report_pickup_diff` | ghi lại | — | Ghi số kiện nếu có |
| 9 | `receive_handover` | xác nhận nhanh | Một thao tác; số từng dòng = số đã nhận ở bước 7 | Bắt buộc lý do, ảnh, số từng dòng; lập biên bản chênh lệch (kể cả khi từng dòng khớp), biên bản ghi số kiện |
| 12 | `stock_in` (web) | thêm ô số kiện | Vẫn nhập từng dòng | Vẫn nhập từng dòng |
| 18 | `deliver` | thêm ô số kiện thực giao | Vẫn nhập từng dòng | Vẫn nhập từng dòng |

- Số kiện phải nhận của một bước = số kiện thực nhận đã ghi ở bước trước; chưa ghi thì tính theo quy cách từ số tham chiếu của bước.
- Số kiện thực nhận ghi ở điểm kiểm (`kv_checkpoint.meta.packs`) và biên bản. **Không gửi Lilog** (sự kiện không có trường số kiện).
- Ứng dụng: ô số kiện ở đầu biểu mẫu. Khớp: ẩn bảng từng dòng. Lệch: hiện bảng, ô lý do bắt buộc. Thao tác vẫn qua `SyncQueue.submit` (`op_id` một lần) nên dùng được khi mất mạng.

### 2.4. Hiển thị

- **Web XECA:** danh sách yêu cầu (cột "Số kiện"); chi tiết (tổng, kiện gom lẻ, người nhập / sửa, cảnh báo thiếu quy cách hoặc chưa nhập kiện gom lẻ, cột số kiện theo dòng); ô nhập ở thao tác bước 7, 12, 17.
- **Ứng dụng:** "Số kiện phải nhận" và số kiện từng dòng ở màn chi tiết việc; khung số kiện ở biểu mẫu.
- **Chứng từ:** phiếu xuất kho (cột theo dòng có sẵn, tổng = thùng + kiện gom lẻ / tổng sửa tay); tờ khai (ô G29 "Số kiện: n" ở dòng tổng, ghi lúc cấp số).
- **Bảng kê tháng:** cột "Số kiện" (số thực nhận ở bước 12 / thực giao ở bước 18 mới nhất, không có thì tính theo quy cách). Chỉ hiển thị, không dùng để tính tiền.
- **Lilog:** chi tiết đơn hàng trên "Vận đơn gửi XECA" có cột số kiện theo dòng, tổng số kiện, đánh dấu đỏ mặt hàng thiếu quy cách.

### 2.5. Thiết lập (mặc định tắt)

| Thiết lập | Hệ thống | Mặc định | Tác dụng khi bật |
|---|---|---|---|
| `xeca-khovan.packs.enabled` | XECA | `false` | Toàn bộ mục 2.3, 2.4 phía XECA và ứng dụng; hai thao tác nhập số kiện |
| `integ.xeca.loose_packs_input` | Lilog | `false` | Ô "Kiện gom lẻ" khi "Xuất kho XECA", gửi kèm báo xuất kho |
| `integ.xeca.block_missing_pack` | Lilog | `false` | Không tạo yêu cầu XECA (cả hai cách tạo) khi có mặt hàng thiếu quy cách |

Tắt `xeca-khovan.packs.enabled`: mọi thứ như đợt 1; trường số kiện ứng dụng gửi lên bị bỏ qua.

### 2.6. Dữ liệu và tương thích

- Dữ liệu trao đổi: thêm `loose_packs` (không bắt buộc) vào `transport_request.stock_shipped` (mục 12 số 3). XECA đợt 2 hiểu cả kiểu cũ; gói 2.1.0 chỉ gửi khi có số.
- **Ứng dụng bản cũ** (1.1.0) vẫn dùng được khi máy chủ bật số kiện: vẫn gửi số từng dòng như trước, máy chủ nhận; không có xác nhận nhanh.
- **Ứng dụng 1.2.0 với máy chủ cũ / chưa bật:** không có phần `packs` → biểu mẫu như cũ, không gửi số kiện.
- Cơ sở dữ liệu: XECA không đổi bảng nghiệp vụ; tạo lại bảng tổng hợp `kv_mv_charge_month` (thêm cột `packs`). Lilog: migration `1796400000000_integ-xeca-ycbs03-goi-c` (`xeca_link.loose_packs INTEGER`, chỉ đổi cấu trúc).

## 3. Tiêu chí nghiệm thu và kiểm thử đi đường thật

| Tiêu chí | Kiểm thử |
|---|---|
| 1 — 25 chai, 12 chai một thùng: mọi nơi "2 thùng + 1 chai"; thêm 1 kiện gom lẻ → 3 kiện | Tệp ca mẫu hai kho; XECA: phiếu xuất kho, tờ khai; gói: "Xuất kho XECA" có kiện gom lẻ → `push` → sự kiện (tệp mẫu `stock_shipped_loose_1.json`) → XECA `handleStockShipped` → 3 kiện; chi tiết đơn hàng Lilog; ứng dụng đọc tệp mẫu chi tiết (XECA so tệp này với hàm máy chủ); kiểm thử tích hợp (tờ khai có 3 kiện) |
| 2 — Bước 9 nhập đúng 3: một thao tác, tự điền; nhập 2: lý do, ảnh, từng dòng, có biên bản | XECA: `transition.packsStep` (đúng hàm `act()` gọi) → máy trạng thái; kiểm thử tích hợp; ứng dụng: biểu mẫu |
| 3 — Bước 12, 18 vẫn nhập từng dòng dù khớp | XECA: `packsStep` → máy trạng thái; ứng dụng: bước 18 |
| 4 — Bước 9 mất mạng, có mạng lại lên đúng một lần | Ứng dụng: hàng đợi, đồng bộ hai lần chỉ gửi một lần cùng `op_id`; kiểm thử tích hợp: gửi lặp cùng `op_id` → một điểm kiểm |

## 4. Quyết định đã tự chọn

1. **Nơi lưu trên XECA:** `kv_request.meta.packs` và `kv_checkpoint.meta.packs` (cột JSON có sẵn) — không thêm cột vào bảng nghiệp vụ, không phải đồng bộ bảng có xoá cột.
2. **Lilog lưu kiện gom lẻ trên `xeca_link`** (migration) để "Gửi lại báo xuất kho" và báo xuất kho lần sau (Gói J) vẫn mang số.
3. **Ô kiện gom lẻ trên Lilog đặt cạnh nút "Xuất kho XECA"** (không mở hộp thoại riêng), để trống được.
4. **Thao tác nhập số kiện của người vận hành là thao tác máy trạng thái không đổi trạng thái** (như "Người nhận tại bến"), có quyền theo bước, được thêm tự động vào vai trò mặc định "XECA - Vận hành XECA" / "XECA - Vận hành đối tác".
5. **Chặng 2 sửa được tổng tới khi tài xế nhận phiếu xuất kho**; tổng khác số tính theo quy cách thì bắt buộc lý do; xoá ô tổng = bỏ sửa tay.
6. **Bước 7 lệch kiện không xác nhận được** (giữ quy tắc "số thực nhận phải bằng số đã xuất" của đợt 1); chỉ dẫn sang "Báo chênh lệch".
7. **Bước 9 lệch kiện mà từng dòng khớp vẫn lập biên bản** (đếm nhầm hoặc gộp kiện phải có người xác nhận).
8. **Số kiện phải nhận của bước sau = số thực nhận đã ghi ở bước trước** (không tính lại theo quy cách), để biên bản các bước nối tiếp nhau.
9. **Tờ khai ghi số kiện lúc cấp số** (cùng bản chụp với số lượng); kiện gom lẻ nhập sau khi đã cấp tờ khai thì phải in tờ khai mới mới có số mới.
10. **Bảng kê:** cột số kiện lấy số thực nhận / thực giao đã ghi, không có thì tính theo quy cách; chỉ hiển thị, không đổi cách tính tiền.
11. **Chặn mặt hàng thiếu quy cách đặt ở Lilog** (khi tạo yêu cầu) vì đó là nơi sửa danh mục; XECA chỉ cảnh báo.
12. **Đơn vị trong chữ số kiện theo mã đơn vị** XECA nhận từ Lilog, để chi tiết đơn hàng trên Lilog trùng chữ với phiếu xuất kho và ứng dụng.
13. **Sửa lỗi có sẵn** mất quy cách / đơn giá khi tách dòng theo lô (mục 1): giữ hai trường trong bản lưu dòng đơn gốc.

## 5. Khác tài liệu yêu cầu

| Chỗ | Tài liệu | Đã làm | Lý do |
|---|---|---|---|
| 5.2 mục 3 | Hiện số kiện trên ứng dụng ở mọi bước 7–11, 17–18 | Hiện ở màn chi tiết việc mọi bước (theo số máy chủ tính); ô nhập chỉ ở bước 7, 9, 18 | Bước 8, 10, 11, 17 không có kiểm đếm |
| 5.2 mục 7 | Chặn bằng thiết lập (không nêu nơi chặn) | Chặn ở Lilog khi tạo yêu cầu (`integ.xeca.block_missing_pack`); XECA cảnh báo | Quyết định tự chọn 11 |
| 5.2 mục 8 | Kiểu nhập mới trong `action_spec.dart` | Kiểu nhập theo `detail.packs.modes` do máy chủ trả, không thêm cấu hình cứng theo thao tác | Máy chủ quyết định (quy ước của ứng dụng) |

## 6. Hạn chế

- Đơn chặng 1 **đã được Lilog báo xuất kho trước khi phát hành** đã mất quy cách ở dòng (lỗi có sẵn) → hiện "thiếu quy cách", không xác nhận nhanh được (nhập từng dòng như cũ).
- Tờ khai đã cấp trước khi nhập kiện gom lẻ không tự cập nhật số kiện (quyết định 9).
- Số kiện trên tờ khai, phiếu xuất kho chỉ có khi bật `xeca-khovan.packs.enabled`.

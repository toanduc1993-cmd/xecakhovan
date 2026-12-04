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
nguyên các sửa này. Lỗi 9 (trang 404 lộ đường dẫn mã nguồn) làm trong đợt 3 — mục 3.7 bên dưới.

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

## Phần 3 — các gói tính năng, ứng dụng, việc nhỏ, trang 404

Đặc tả: `SPEC-ycbs03-dot3-goi-I-chi-tiet-mat-hang.md`, `SPEC-ycbs03-dot3-goi-D-nguoi-nhan.md`, `SPEC-ycbs03-dot3-goi-E-hang-dang-di-duong.md`,
`SPEC-ycbs03-dot3-goi-F-ton-kho-trung-chuyen.md`; đề xuất chưa làm `DE-XUAT-ycbs03-dot3-luot-phi-ma-doi-tac.md`.

### 3.1. Thay đổi người dùng thấy (khi đã bật)

- **Gói I (Lilog):** tạo yêu cầu chặng 2 từ phiếu xuất kho có sẵn hiện bảng mặt hàng, lô / hạn dùng "dự kiến", dòng Tổng, dòng đỏ khi thiếu quy
  cách / hạn dùng / khối lượng.
- **Gói D:** Lilog có nút "Đổi người nhận" cho vận đơn chặng 2 đã khoá; XECA nhận, đổi người nhận trên yêu cầu (trạng thái giữ nguyên), ghi nhật ký
  trước / sau, báo tài xế đang giữ đơn. Trang web và ứng dụng hiện khối người nhận / người giao theo người xem; đơn đóng không còn số điện thoại;
  Vận hành đối tác chỉ thấy số khi bật thiết lập riêng. Thiếu người nhận: cảnh báo; từ ngày chặn đặt sẵn thì chặn tài xế XECA nhận việc.
- **Gói E (Lilog):** menu "Hàng đang đi đường" (theo mặt hàng / vận đơn, lọc, xuất Excel dạng CSV); cột vị trí hàng lấy từ XECA.
- **Gói F (XECA):** menu "Tồn kho trung chuyển": tồn hiện tại (số Lilog), nhật ký nhập xuất, nhập – xuất – tồn theo kỳ ≤ 31 ngày, đối chiếu tồn
  lập phiếu "Báo lệch tồn" gửi Telegram. Vận hành đối tác chỉ thấy kho của mình. XECA không sửa số trên Lilog.
- **Ứng dụng 1.2.0+9:** thẻ người nhận / người giao, băng "Người nhận đã thay đổi", xoá số điện thoại của đơn đã xong trên máy; nút bước 7
  đổi tên "Báo thiếu hàng" (Gói J). **Chưa thử trên điện thoại.**
- **Việc nhỏ:** Lilog "Vận đơn gửi XECA" theo chủ hàng được gán; XECA nút "Gửi lại theo thứ tự" cho tin gửi Lilog đã dừng (quyền Quản trị cấu hình).
- **Trang 404 (lỗi 9):** trang tiếng Việt, không địa chỉ, không vết lỗi (mục 3.7).

### 3.2. Thiết lập mới

| Thiết lập | Hệ thống | Mặc định | Ghi chú |
|---|---|---|---|
| `integ.xeca.out_detail_table` | Lilog | `false` | Gói I |
| `integ.xeca.receiver_update` | Lilog | `false` | Gói D — **chỉ bật khi XECA đợt 3 đã lên** (sự kiện mới) |
| `integ.xeca.in_transit_screen` | Lilog | `false` | Gói E phần 1 — đổi xong khởi động lại Lilog |
| `integ.xeca.in_transit_location` | Lilog | `false` | Gói E phần 2 — chỉ bật khi XECA đợt 3 đã lên (cổng mới) |
| `integ.xeca.links_by_owner` | Lilog | `false` | Việc nhỏ |
| `xeca-khovan.receiver.enabled` | XECA | `false` | Gói D — khối người nhận (web, ứng dụng) |
| `xeca-khovan.receiver.partner_ops_phone` | XECA | `false` | Gói D — Vận hành đối tác thấy số điện thoại |
| `xeca-khovan.receiver.block_from` | XECA | `-` | Gói D — ngày bắt đầu chặn nhận việc khi thiếu người nhận. **Để trống (`-`, chỉ cảnh báo) khi lên; Ban sản phẩm chốt ngày sau** |
| `xeca-khovan.hub_inventory.enabled` | XECA | `false` | Gói F — cần gói 2.2.0; đổi xong khởi động lại |
| `xeca-khovan.outbox.resend_button` | XECA | `false` | Việc nhỏ — nút gửi lại tin đã dừng |
| `show_error_stack` (tệp cấu hình) | XECA | `false` | Lỗi 9 — chỉ máy lập trình; lab / chính thức để `false` hoặc bỏ trống |

### 3.2a. Việc của quản trị Lilog trước khi bật (quyết định 04/12/2026)

| Việc | Trước khi bật |
|---|---|
| Cấp quyền `wh_inv_close_shortage` cho tài khoản dịch vụ (`integ.xeca.service_user`, vai trò "XECA - tài khoản dịch vụ") trên màn vai trò Lilog — `scripts/setup-xeca.js` đóng băng nên gói không tự cấp | `integ.xeca.auto_close_returned` (Phần 2, việc 10) |
| Khởi động lại Lilog sau khi đổi | `integ.xeca.in_transit_screen` (menu đọc lúc khởi động) |

### 3.3. Dữ liệu và cấu trúc

| Hệ thống | Thay đổi | Cách lên |
|---|---|---|
| XECA | Bảng mới `kv_stock_report` (phiếu Báo lệch tồn) | Đồng bộ bảng (`deploy.sh`): chạy thử chỉ có `CREATE TABLE kv_stock_report`, không lệnh xoá |
| Gói | Migration mới `1796600000000_integ-xeca-dot3-goi-d.js` (chỉ DDL): `xeca_link.receiver_override JSONB` | `npm run migrate` của Lilog; bước cài đặt kiểm cột |
| Trao đổi | Sự kiện mới Lilog → XECA `transport_request.receiver_updated`; cổng mới XECA `kv.request.locations` (quyền tích hợp, ≤ 200, không số điện thoại); cổng mới Lilog `GET /integ/xeca/:provider/journal` (≤ 31 ngày); cổng tra tồn trả thêm `items_per_box`, `held` | XECA lên trước gói; mỗi bên chỉ gọi cổng mới khi bật thiết lập |

Không có lệnh chạy tay.

### 3.4. Thay đổi ngoài mô-đun `xeca-khovan` (kho `xecakhovan`)

`core/index.js`, `core/lib/error-page.js` (mới), `views/metronic/error404.pug` (mới), `config/template.js` (khoá `show_error_stack: false`) — lỗi 9,
cách (b). Cách (a) (chạy lab với `env: "production"`) đội kỹ thuật làm riêng.

### 3.5. Hạn chế đã biết

Các điểm dưới đây Ban sản phẩm đã chấp nhận ngày 04/12/2026:

- Gói I: số kiện là số Lilog (quyết định Gói C), không hiện "2 thùng + 1 chai" như tài liệu mục 7.5.
- Gói E, F: "Xuất Excel" là tệp CSV UTF-8 (mở bằng Excel) như quyết định số 29; không làm tệp .xlsx.
- Gói F: "Số kiện quy đổi" chỉ hiện khi bật số kiện (`xeca-khovan.packs.enabled`).
- Menu Gói E (Lilog) và Gói F (XECA) đọc thiết lập lúc khởi động.
- Lượt phí vẫn lưu tên đối tác; đổi sang mã đối tác do Lilog cấp (phương án A) làm ở đợt 4.
- Ứng dụng: nhãn "Báo thiếu hàng" không nằm sau thiết lập (ứng dụng không có thiết lập); chỉ đổi chữ, cùng thao tác.
- Lỗi chi tiết đơn hàng mất dòng (có từ 2.1.1) sửa trong 2.2.0, không làm bản vá riêng.

### 3.6. Kiểm trên lab

| # | Việc | Đạt khi |
|---|---|---|
| Q1 | Tắt mọi thiết lập mới, đi một đơn chặng 1 và một đơn chặng 2 | Như `ycbs03-rc.3` / gói 2.1.1 / ứng dụng 1.2.0+8 |
| Q2 | Bật Gói D hai phía, đổi người nhận đơn chặng 2 ở bước 16 | XECA đổi trong vài giây, trạng thái giữ nguyên; ứng dụng hiện băng "Người nhận đã thay đổi" |
| Q3 | Bật Gói E hai thiết lập, khởi động lại Lilog | Menu "Hàng đang đi đường", cột vị trí; tắt XECA thì phần 1 vẫn hiện |
| Q4 | Bật Gói F, khởi động lại XECA | Tồn từng lô khớp Lilog; nhập – xuất – tồn đúng đẳng thức; phiếu Báo lệch tồn tới Telegram |
| Q5 | Mở một địa chỉ không có trên XECA lab | Trang "Không tìm thấy trang", không có đường dẫn mã nguồn |

### 3.7. Lỗi 9 — trang 404

Trước: máy chạy `env: "development"` (lab) in thông điệp "Not Found: <địa chỉ>" kèm vết lỗi có đường dẫn mã nguồn. Nay: vết lỗi chỉ khi
`env: "development"` **và** `show_error_stack: true`; 404 luôn dùng trang tiếng Việt riêng; địa chỉ chỉ ghi nhật ký máy chủ. 403 và lỗi khác như
trang `production` trước đây.

### 3.8. Quay lui

Tắt thiết lập là về hành vi cũ. Bảng `kv_stock_report`, cột `receiver_override` để nguyên. Lỗi 9 quay lui bằng bản cũ của bốn tệp mục 3.4.

### 3.9. Đã kiểm (04/12/2026)

Kiểm thử tự động: XECA 415 bài (413 đạt, 2 bỏ qua), tích hợp 68/68, lint không lỗi; gói 368/368 cả giờ Việt Nam và UTC; ứng dụng 86/86,
phân tích mã không lỗi. Từng gói chạy trên cặp bản thử riêng (XECA 3713 ↔ Lilog giả lập 3717) — chi tiết ở tệp tiến độ mục 9.4.

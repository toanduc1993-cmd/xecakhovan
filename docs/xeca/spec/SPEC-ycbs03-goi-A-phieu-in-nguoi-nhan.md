# Đặc tả Gói A – Phiếu xuất kho, tờ khai gửi hàng, người nhận (YC3-07, một phần YC3-03)

| Mục | Nội dung |
|---|---|
| Căn cứ | XECA-KV-YCBS-03-XK01 phiên bản 1.2, mục 2 (2.1–2.5) |
| Kho mã | `xecakhovan` (nhánh `feature/ycbs03-goi-a-phieu-in`, tách từ `dot-1/ycbs03`) và `integ-XECA` (nhánh `feature/ycbs03-goi-a-nguoi-nhan`, tách từ `dot-1/ycbs03`) |
| Trạng thái | **Đã duyệt ngày 01/12/2026** kèm quyết định ở mục 8 |
| Ngày viết | 01/12/2026 |

## 1. Kiểm chứng hiện trạng (mục 2.1 và 2.5)

Đường dẫn `xecakhovan` tính từ `modules/xeca-khovan/`; đường dẫn gói tính từ `integ-XECA/`.

| Mô tả trong tài liệu | Kết luận | Bằng chứng |
|---|---|---|
| Hai mẫu ghi cứng "Times New Roman" | **Đúng** | `print-templates/phieu-xuat-kho.js` dòng 41, `print-templates/to-khai.js` dòng 46 |
| `Dockerfile` chỉ có `fonts-liberation`, `fonts-dejavu-core`; chữ có dấu bị thay bằng DejaVu | **Đúng** | In thử bằng mã hiện tại trong vùng chứa dựng từ `Dockerfile`, `pdffonts` cả hai tệp ra **6 phông trộn**: `LiberationSerif` (thường, đậm, nghiêng) + `DejaVuSans` (thường, đậm, nghiêng) |
| `missingFields` chỉ chặn ô trống | **Đúng** | `lib/px.js` dòng 29–43: chỉ kiểm `trim()` rỗng |
| Người nhận và số điện thoại là một ô `drop_point.contact` | **Đúng**, và thêm một điểm quan trọng | Lược đồ điểm giao `lib/validators.js` dòng 8–19 đặt `additionalProperties: false`: gói gửi `contact_name` / `contact_phone` khi XECA **chưa** cập nhật thì XECA **từ chối cả yêu cầu**. Bắt buộc XECA phát hành trước gói |
| "Hàm cài đặt chỉ tạo mẫu khi chưa có; phát hành mã mới **không** tự thay mẫu đang dùng" | **Khác một phần** | `index.js` hàm `ensureTemplate`: nếu bản ghi `res_printable` **vẫn trỏ tới tệp mặc định của mô-đun** (`modules/xeca-khovan/print-templates/*.xlsx`) thì bản phát hành mới **tự dùng tệp .xlsx mới** (tệp nằm trong ảnh) và tự cập nhật ánh xạ ô. Chỉ khi người dùng **đã tải mẫu khác lên** ở Cài đặt hệ thống → Mẫu In thì mới phải tải tay. Bước làm tay ở mục 2.4 của tài liệu chỉ cần cho trường hợp sau; kiểm bằng truy vấn ở mục 6 |
| Gói: `dropContact` ghép họ tên và số điện thoại thành một chuỗi | **Đúng** | `lib/payload.js` dòng 189–192, phân cách `' · '` |
| Gói: `create_from_out` lấy thẳng người mua / danh mục khách hàng, không kiểm tra; số điện thoại trống vẫn tạo được lệnh | **Đúng** | `lib/create-request.js` dòng 396–397: `receiver_phone: buyer.phone \|\| point.contact_number \|\| ''` |
| Gói: `create_request` | **Có kiểm một phần** | `lib/request.js` dòng 37–38: họ tên bắt buộc, số điện thoại theo mẫu `^[0-9+ .-]{8,20}$` — chặn ô trống nhưng **vẫn cho** `0000000000` và chữ giữ chỗ trong họ tên |

**Phát hiện thêm**

1. Cột "Mã vụ việc" in cứng chữ "Bán" cho mọi dòng (`lib/px.js` dòng 56).
2. Ô mã số thuế dùng định dạng `'MST: {}'` nên in "MST:" trống khi kho trung chuyển chưa khai.
3. Cột Giá, Tiền đang căn trái; số lượng và trọng lượng in dấu chấm thập phân kiểu số máy (vd `26.25`).
4. Hai bài `test_payload.js` của gói lệch một ngày khi tiến trình chạy giờ quốc tế (đạt khi giờ Việt Nam, như ứng dụng thật). Mốc gói: 139/139 trên Mac và trong vùng chứa đặt `TZ=Asia/Ho_Chi_Minh`. Không sửa trong gói này.
5. Tài liệu `HDSD_Lilog_BTCOM_Module_XECA.md` nằm ở `xecakhovan/docs/xeca/`, không nằm trong kho gói.

## 2. Thiết kế phía `xecakhovan`

### 2.1. Phông Tinos

- Đóng gói 4 tệp `Tinos-Regular.ttf`, `Tinos-Bold.ttf`, `Tinos-Italic.ttf`, `Tinos-BoldItalic.ttf` và tệp giấy phép (Apache 2.0) vào `print-templates/fonts/`. Nguồn: kho phông của Google (`google/fonts`, thư mục `apache/tinos`) — xem câu hỏi 4. Trước khi dùng, kiểm bảng mã của từng tệp có đủ chữ tiếng Việt (U+00C0–U+1EF9 cần dùng), ghi mã băm SHA-256 vào `print-templates/fonts/README.md`.
- `Dockerfile` (giai đoạn chạy): thêm gói hệ điều hành `fontconfig` (để có `fc-cache`, `fc-list`; không phải thư viện của dự án), chép `modules/xeca-khovan/print-templates/fonts/*.ttf` vào `/usr/share/fonts/truetype/tinos/`, chạy `fc-cache -f`. Giữ `fonts-liberation`, `fonts-dejavu-core` cho mẫu in khác của Lilog.
- Hai mẫu: `setName('Tinos')`; sinh lại `phieu-xuat-kho.xlsx`, `to-khai-gui-hang.xlsx` bằng chính hai tệp `.js` (chạy trong vùng chứa Linux).

### 2.2. Kiểm phông trước khi in (`lib/print.js`)

- Trước khi gọi tiến trình in: kiểm máy chủ có đủ 4 kiểu Tinos (`fc-list Tinos style` một lần, nhớ 10 phút). Thiếu: **không in**, trả lỗi mã `PRINT_FONT_MISSING`, nội dung "Máy chủ thiếu phông chữ in chứng từ".
- Gửi cảnh báo qua `lib/notifier.js` (người nhận: câu hỏi 2), tối đa một lần mỗi giờ để không dồn tin khi nhiều người bấm in.

### 2.3. Chặn dữ liệu giữ chỗ (`lib/px.js` hàm `missingFields`)

- Thiết lập mới `xeca-khovan.print.invalid_values`, mặc định `Không có|Không|0|N/A|-|.` (phân cách bằng `|` vì giá trị có dấu chấm, gạch). Sửa ở Cài đặt XECA Kho vận, không cần phát hành.
- Bốn ô bắt buộc của điểm giao: tên bưu điện, địa chỉ, họ tên người nhận, số điện thoại. Ô rỗng, hoặc trùng một giá trị trong danh sách (không phân biệt hoa thường, bỏ khoảng trắng đầu cuối) → lỗi.
- Số điện thoại: chuẩn hoá (câu hỏi 3) rồi kiểm chỉ gồm chữ số, 9–11 chữ số, không phải một chữ số lặp lại (`0000000000`, `1111111111`).
- Thông báo nêu đúng ô và giá trị đang có, vd: `Địa chỉ bưu điện không hợp lệ: "Không có" — báo Vận hành BTCOM sửa điểm giao trên Lilog`; `Số điện thoại người nhận không hợp lệ: "0000000000" (cần 9–11 chữ số, không lặp một chữ số)`. Không ghi số điện thoại vào nhật ký máy chủ.
- Các kiểm tra dòng hàng hiện có (đơn vị tính, quy cách, đơn giá, hạn dùng) giữ nguyên.

### 2.4. Tách họ tên và số điện thoại

- Tệp mới `lib/contact.js`, hàm `splitContact(drop)` → `{name, phone}`:
  1. có `contact_name` / `contact_phone` → dùng;
  2. chỉ có `contact` → tách theo `' · '` (cách gói đang ghép);
  3. dữ liệu cũ không có `' · '` (vd "Chị Lan 0911222333") → lấy dãy số cuối chuỗi làm số điện thoại, phần còn lại làm họ tên (câu hỏi 5).
- `lib/validators.js`: lược đồ điểm giao nhận thêm `contact_name` (≤ 200) và `contact_phone` (≤ 30), vẫn nhận `contact`. Nhận được cả kiểu cũ và kiểu mới, nên XECA phát hành trước gói.
- Phiếu xuất kho: hai dòng riêng "Người nhận:" và "Số điện thoại:" (thay dòng gộp "Người nhận / SĐT:"); các dòng dưới dời xuống một hàng.
- Mọi nơi khác đang hiện `drop_point.contact` (chi tiết yêu cầu trên web, dữ liệu trả cho ứng dụng) dùng `splitContact`. Phạm vi hiện số điện thoại giữ nguyên quy tắc đang có.

### 2.5. Trình bày phiếu xuất kho

| Yêu cầu | Cách làm |
|---|---|
| Giá: số nguyên, phân cách nghìn bằng dấu chấm, căn phải; tiền = số lượng × đơn giá, làm tròn đồng | Đã đúng phần số (`vnd`, `money`); thêm căn phải cho cột Giá, Tiền và ô tổng tiền |
| Số lượng, trọng lượng: tối đa 3 chữ số thập phân, bỏ số 0 thừa, dấu phẩy thập phân | Hàm `vnNum` trong `lib/px.js`: `26.25` → `"26,25"`, `25` → `"25"`, `0.1235` → `"0,124"`; in dạng chữ, căn phải. Áp cho dòng và dòng tổng |
| Bỏ dòng mã số thuế khi kho chưa khai | `buildPx` trả `header.tax_text` = `"MST: <số>"` hoặc rỗng; ô A3 định dạng `'{}'`. Hàng vẫn còn nhưng trống (câu hỏi 7) |
| Cột "Mã vụ việc" | Theo câu hỏi 1. Mặc định đề xuất: **bỏ cột** (giá trị luôn "Bán") và dồn độ rộng cho cột Tên hàng |
| ≤ 15 dòng hàng nằm trọn một trang A4 ngang; nhiều hơn thì lặp tiêu đề bảng ở trang sau | Mẫu đặt hàng tiêu đề bảng làm hàng lặp khi in (`PageSetup.setPrintTitleRows`), chỉnh chiều cao hàng và lề để 15 dòng + phần chân vừa một trang; giữ "vừa 1 trang ngang" |

Tờ khai: chỉ đổi phông (tài liệu không yêu cầu đổi trình bày).

### 2.6. Biên bản chênh lệch (`views/bbcl.pug`)

Khai `@font-face` Tinos, tệp phông phục vụ từ một đường dẫn mới của mô-đun (`/admin/xeca-khovan/fonts/<tệp>`, chỉ 4 tệp trong danh sách cho phép); `font-family: Tinos` cho trang in.

## 3. Thiết kế phía `integ-XECA` (mục 2.5) — phiên bản 2.0.0 (major: đổi dữ liệu gửi XECA, theo README của gói)

1. `lib/payload.js`: điểm giao chặng 2 gửi thêm `drop_point.contact_name`, `drop_point.contact_phone`; giữ `drop_point.contact` (chuỗi ghép như cũ) trong phiên bản này để XECA cũ vẫn đọc được.
2. Tệp mới `lib/drop-check.js`: cùng quy tắc với XECA (bốn ô, định dạng số điện thoại, danh sách giá trị giữ chỗ). Thiết lập mới, khai trong `install()` của gói:
   - `integ.xeca.invalid_values` — mặc định giống phía XECA;
   - `integ.xeca.block_invalid_drop` — mặc định **tắt** (chỉ cảnh báo).
3. Áp ở cả hai đường tạo lệnh **chặng 2**: `create_request` (khi `leg = 2`) và `create_from_out`.
   - Chặn bật: không tạo lệnh, trả lỗi nêu ô sai và giá trị đang có.
   - Chặn tắt: vẫn tạo lệnh, kết quả trả kèm `warnings`, màn hình hiện cảnh báo vàng.
4. `create_from_out`: thêm hai ô không bắt buộc `receiver_name`, `receiver_phone` để Vận hành BTCOM **nhập đè** trên màn hình "Tạo yêu cầu XECA" khi chọn phiếu xuất kho. Giá trị nhập đè ghi vào **vận đơn** (`tp_order.receiver_name/receiver_phone`, qua `TpOrder.write` như hiện nay), **không** sửa danh mục khách hàng (câu hỏi 9). Màn hình hiện trước họ tên, số điện thoại sẽ dùng và lỗi (nếu có) ngay khi chọn phiếu.
5. Không đổi bảng, không có migration.
6. `package.json` 1.0.0 → **2.0.0** (góp ý 01/12/2026: thêm trường vào dữ liệu gửi là thay đổi major theo README); `CHANGELOG.md` mục v2.0.0 (thiết lập mới, trường mới trong dữ liệu gửi, điều kiện: XECA phát hành trước). Cập nhật `xecakhovan/docs/xeca/HDSD_Lilog_BTCOM_Module_XECA.md` phần Tạo yêu cầu XECA chặng 2.

Gói không phải sửa gì ngoài gói (không đụng mô-đun Vận chuyển, kho).

## 4. Tệp sẽ sửa

| Kho | Tệp |
|---|---|
| `xecakhovan` | `Dockerfile`; `modules/xeca-khovan/`: `print-templates/fonts/*` (mới), `print-templates/phieu-xuat-kho.js` + `.xlsx`, `print-templates/to-khai.js` + `to-khai-gui-hang.xlsx`, `lib/print.js`, `lib/px.js`, `lib/contact.js` (mới), `lib/validators.js`, `lib/notifier.js`, `index.js` (thiết lập mới, đường dẫn phông), `views/bbcl.pug`, nơi hiện người nhận (`models/kv.request.js`, `views/request.pug`), kiểm thử |
| `integ-XECA` | `lib/payload.js`, `lib/drop-check.js` (mới), `lib/create-request.js`, `lib/request.js`, `index.js` (thiết lập), `views/request-new.pug`, `package.json`, `CHANGELOG.md`, kiểm thử |
| tài liệu | `xecakhovan/docs/xeca/HDSD_Lilog_BTCOM_Module_XECA.md`, ghi chú phát hành đợt 1 phần Gói A |

## 5. Kiểm thử

**`xecakhovan` — đơn vị (`node:test`)**
- `missingFields`: dữ liệu gốc phiếu OUT.2611.3944 (địa chỉ "Không có", số điện thoại "0000000000") → đúng hai lỗi, nêu hai ô và giá trị; danh sách giá trị đọc từ thiết lập; số điện thoại 8 / 12 chữ số, có chữ cái, lặp một chữ số → lỗi; hợp lệ → không lỗi.
- `splitContact`: kiểu mới; kiểu `' · '`; kiểu cũ có dãy số cuối; chỉ có họ tên.
- Lược đồ: nhận cả kiểu cũ (`contact`) và kiểu mới (`contact_name`, `contact_phone`).
- `vnNum`, căn phải, `tax_text`.
- Kiểm phông: thiếu phông → `PRINT_FONT_MISSING`, có cảnh báo, không gọi tiến trình in (giả lập `fc-list`).

**`xecakhovan` — in thật trong vùng chứa Linux dựng từ `Dockerfile` mới**
- `pdffonts` (trên Mac) cho phiếu xuất kho và tờ khai: **chỉ họ phông Tinos**, cột `emb` = `yes` (tiêu chí 1). Thêm kiểm trong `test_tokhai.js`: đọc tên phông nhúng trong PDF, chỉ có `Tinos`.
- 15 dòng hàng → mỗi liên 1 trang (3 trang); nhiều hơn → sang trang, trang sau có tiêu đề bảng (từ khi có chân trang, 16 dòng đã sang trang 2).
- Tệp in thử có đủ bảng chữ cái tiếng Việt có dấu, chữ thường và chữ hoa (tiêu chí 4), gửi Ban sản phẩm.

**`integ-XECA` — đơn vị**: `drop-check` (cùng bộ ca với XECA); `payload` gửi đủ ba trường; `create_from_out` khi chặn bật / tắt / nhập đè.

**Chạy thử hai chiều bằng bộ giả lập Lilog** (tiêu chí mục 2.5): trên Lilog giả lập tạo phiếu xuất kho từ kho SN cho một khách thiếu số điện thoại; bật `integ.xeca.block_invalid_drop`; tạo yêu cầu từ phiếu → bị chặn, màn hình chỉ rõ ô thiếu; nhập đè họ tên, số điện thoại → tạo được; trên XECA, `kv_request.drop_point` có `contact_name`, `contact_phone` riêng; tới bước 17 in được phiếu xuất kho hai dòng riêng.

## 6. Việc làm tay và kiểm trên môi trường chính thức

- **Trước phát hành (chỉ đọc):** xem mẫu in đang trỏ tệp nào:
  ```sql
  SELECT category, template, updated_at FROM res_printable WHERE category IN ('xk.printable.px', 'xk.printable.tokhai');
  ```
  `template` là `modules/xeca-khovan/print-templates/...xlsx` → **không** phải tải tay, mẫu mới tự có hiệu lực. Khác (đã tải mẫu khác lên) → sau phát hành vào Cài đặt hệ thống → Mẫu In tải hai tệp mới.
- **Thứ tự phát hành:** XECA Kho vận trước, gói 2.0.0 sau (XECA cũ từ chối `contact_name` / `contact_phone`).
- Sau phát hành: in lại phiếu OUT.2611.3944 sau khi sửa điểm giao; `pdffonts` chỉ có Tinos.
- Gói: `integ.xeca.block_invalid_drop` để tắt; bật sau khi BTCOM sửa xong danh mục theo bản kê ở gói G việc 5.

## 7. Câu hỏi cần quyết định

1. **Cột "Mã vụ việc":** bỏ cột (đề xuất, giá trị luôn "Bán"), hay đổi tên — nếu đổi thì tên gì, lấy dữ liệu từ đâu? (tài liệu ghi "hỏi lại Ban sản phẩm")
2. **Cảnh báo thiếu phông gửi ai:** đề xuất chuông trên trang web cho mọi tài khoản có quyền `kv_manage` (vai trò Quản trị, Hỗ trợ) **và** nhóm Telegram XECA, tối đa một lần mỗi giờ.
3. **Chuẩn hoá số điện thoại trước khi kiểm:** đề xuất bỏ dấu cách, dấu chấm, dấu gạch; `+84` / `84` đầu chuỗi đổi thành `0`; sau đó mới áp "chỉ chữ số, 9–11 chữ số". Hay kiểm nguyên văn (khi đó `0912 345 678` bị chặn)?
4. **Nguồn tệp phông:** tải 4 tệp Tinos từ kho `google/fonts` trên GitHub (giấy phép Apache 2.0, cần mạng) rồi đóng gói vào kho mã như tài liệu yêu cầu — đồng ý? (Phương án khác: gói hệ điều hành `fonts-croscore` trong `Dockerfile`, không đóng gói tệp, nhưng trang biên bản chênh lệch khi đó không có tệp để phục vụ.)
5. **Dữ liệu cũ** chỉ có `contact` không có `' · '` (vd "Chị Lan 0911222333"): lấy dãy số cuối làm số điện thoại như đề xuất ở 2.4?
6. **Phạm vi chặn dữ liệu giữ chỗ:** chỉ phiếu xuất kho như tài liệu (đề xuất), hay áp cả thông tin bên nhận / người gửi trên tờ khai?
7. **Dòng mã số thuế:** để trống hàng đó (giữ bố cục mẫu) có được không, hay phải rút hàng (khi đó phải dựng mẫu theo dữ liệu, phức tạp hơn)?
8. **`.dockerignore`:** thêm `packages/integ-xeca` — worktree của gói nằm trong `packages/` nên bị chép vào ảnh XECA khi dựng ở máy (ảnh dựng trên GitHub không có thư mục này). Đề xuất thêm.
9. **Nhập đè ở `create_from_out`:** ghi vào vận đơn, không sửa danh mục khách hàng — đồng ý?

## 8. Quyết định đã duyệt (01/12/2026)

1. **Bỏ cột "Mã vụ việc"**; phần rộng dư dồn cho cột Tên hàng.
2. **Cảnh báo thiếu phông:** chuông trên trang web cho mọi tài khoản có `kv_manage` và nhóm Telegram XECA, tối đa một lần mỗi giờ.
3. **Chuẩn hoá số điện thoại trước khi kiểm:** bỏ dấu cách, dấu chấm, dấu gạch; `+84` (và `84` đứng đầu khi dài 11–12 chữ số) đổi thành `0`. **Phiếu in số đã chuẩn hoá.**
4. **Phông:** tải 4 tệp Tinos từ kho `google/fonts`, đặt kèm tệp giấy phép `LICENSE.txt` cạnh tệp phông; nguồn, phiên bản, mã băm ghi ở mục 9.
5. **Tách người nhận:** theo `' · '` trước; không có thì lấy dãy số cuối chuỗi làm số điện thoại; không tìm thấy dãy số hợp lệ thì coi là **thiếu số điện thoại**.
6. **Chặn dữ liệu giữ chỗ chỉ ở phiếu xuất kho.** Tờ khai gửi hàng **chỉ cảnh báo**, không chặn. Thêm kiểm tra cùng quy tắc **khi lưu thông tin kho trung chuyển** (màn hình Kho trung chuyển): giá trị giữ chỗ và số điện thoại sai định dạng thì không lưu.
7. **Mã số thuế:** để trống hàng khi kho chưa khai, **không in chữ "MST:"**.
8. **`.dockerignore`** thêm `packages/integ-xeca`; bộ giả lập gắn thư mục gói vào lúc chạy vùng chứa.
9. **Nhập đè người nhận** ở `create_from_out` chỉ ghi vào vận đơn, không sửa danh mục khách hàng; **ghi lịch sử**: người nhập đè, giá trị trước và sau.

**Bổ sung:**
- Ghi chú phát hành: truy vấn chỉ đọc để biết mẫu in trên môi trường chính thức tự cập nhật hay phải tải tay, và bước tải tay.
- Hai bài `test_payload.js` của gói lệch ngày khi chạy giờ quốc tế: sửa **bài kiểm thử** cho không phụ thuộc múi giờ, **commit riêng** ở `integ-XECA`, không đổi mã nghiệp vụ.
- Cột Giá và Tiền căn phải.

## 9. Phông Tinos: nguồn, phiên bản, giấy phép

- **Phiên bản 1.340**, kho `google/fonts` thư mục **`ofl/tinos`**, commit `ba95515f1333efe9342c2ad988b9c2f6bef6dbad` (27/04/2026).
- **Giấy phép: SIL Open Font License 1.1** (không còn Apache 2.0 như ghi ở mục 2.1: từ bản 1.340 Google chuyển Tinos sang OFL và
  dời thư mục `apache/tinos` → `ofl/tinos`). OFL cho phép đóng gói cùng phần mềm và nhúng vào PDF. Tệp giấy phép `LICENSE.txt` lấy từ
  kho `googlefonts/tinos` (`OFL.txt`, commit `5df023370055d3fe8f05aa288fe0ba9a6928068a`).
- Tệp, mã băm SHA-256: `modules/xeca-khovan/print-templates/fonts/README.md`.
- Kiểm trong ảnh: `fc-list Tinos` có đủ 4 kiểu; chữ tiếng Việt kiểm bằng in thử bảng chữ cái có dấu (thường, hoa) và `pdffonts`.

## 10. Phát hiện khi làm: cột Giá in sai trên phiếu hiện hành

Bộ in của lõi (`core/db/models/excel-worker.js`, ngoài phạm vi sửa) đổi mọi giá trị trông giống số thành số (`!isNaN`). Chuỗi
`"45.000"` (một dấu chấm) bị đọc là **45**, `"512.500"` là **512,5** — **phiếu xuất kho đang in sai** mọi ô tiền có giá trị từ 1.000
tới dưới 1.000.000 đồng: Giá, Tiền của dòng hàng và Tổng tiền (ô Tổng tiền không có `format` nên cũng qua bước đổi số). Từ 1.000.000
đồng trở lên in đúng vì chuỗi có từ hai dấu chấm. Kiểm bằng in thử với mã hiện hành (`pdftotext`) và đọc `excel-worker.js`
(dòng 121 cho dòng hàng, dòng 182 cho ô đơn). Ghi chú phát hành mục A.1.

Cách sửa trong mô-đun:
- Giá / Tiền của dòng hàng truyền **số nguyên đồng**; mẫu gắn định dạng số có điều kiện `[>=1000000]#\.000\.000;[>=1000]#\.000;0`
  (in "45.000", "512.500", "1.125.000"). Từ 1 tỷ đồng truyền chuỗi có dấu chấm (không bị đổi).
- Số lượng, trọng lượng in dạng chữ dấu phẩy thập phân, **không** dấu chấm phân cách nghìn ("1200", "26,25") để không bị đổi.
  Sửa theo góp ý lần 3 (mục 12): số lượng có dấu chấm phân cách nghìn; trọng lượng giữ như trên.
- Ô tổng dùng `format: '{}'` (ghi nguyên chuỗi).
- Mẫu do người dùng tự tải lên (nếu có) không có định dạng này: Giá in "45000" (đúng giá trị, thiếu dấu chấm) tới khi tải mẫu mới.

## 11. Giữ khối chữ ký cùng trang (quyết định 01/12/2026, sau khi duyệt bố cục)

- Phiếu từ 16–17 dòng hàng: ngắt trang tự động có thể để trang cuối chỉ còn chữ ký hoặc tên người lập. Chọn **phương án 2**: sửa nhỏ bộ
  in của lõi `core/db/models/excel-worker.js` (ngoài mô-đun, được duyệt riêng; thêm 15 dòng, không sửa dòng cũ).
- Tuỳ chọn khai trong mẫu in, **mặc định tắt**: `read_options.keep_footer = {lines, last_row, min_lines}`. Bật thì khi khối
  "min_lines dòng hàng cuối → dòng Tổng → khối cuối phiếu" bị ngắt trang tự động cắt ngang, đặt ngắt trang tay ngay trước khối đó.
- Mẫu phiếu xuất kho mặc định bật với `{lines: 'A13', last_row: 23, min_lines: 3}` (`print-templates/phieu-xuat-kho.js`
  `READ_OPTIONS`); `install()` đồng bộ `read_options` của mẫu mặc định, không đụng mẫu người dùng tự tải lên.
- Kiểm thử: in thật 16, 17, 20, 33, 40 dòng; mẫu không bật tuỳ chọn cho kết quả không đổi (so với bộ in cũ: số trang và chữ từng trang
  giống hệt). Ghi chú phát hành mục A.6.

## 12. Chân trang và số lượng có dấu chấm phân cách nghìn (góp ý 01/12/2026, lần 3)

- **Chân trang** phiếu xuất kho và tờ khai: `&"Tinos,Regular"&9&A · Trang &P`, số trang đầu của mỗi sheet là 1. `&A` là tên sheet; mô-đun
  đặt tên sheet mỗi liên là "<mã phiếu / số tờ khai> · Liên n" (`lib/tokhai.js` `sheetName`, tối đa 31 ký tự, bỏ ký tự Excel cấm), nên
  **không cần sửa thêm bộ in của lõi** để có mã phiếu và tên liên.
- **Chưa làm được "/y" (tổng số trang của liên):** mã `&N` của Excel / Aspose là tổng số trang cả tệp (phiếu 17 dòng: 6), không phải của
  liên; không có mã nào cho "số trang của sheet này" khi in cả sổ, và mô-đun không đặt được chân trang riêng cho từng liên (các liên do
  bộ in nhân bản sau khi điền dữ liệu). In "/6" là sai nghĩa nên không dùng. Muốn có "/y" phải sửa thêm bộ in: sau khi nhân liên, thay
  `&N` trong chân trang mỗi sheet bằng số trang của sheet đó (`getPrintingPageBreaks`) — khoảng 6 dòng; chờ quyết định.
- **Số lượng:** `vnQty` thêm dấu chấm phân cách nghìn ("1.396", "1.396,5"). Ô dòng hàng nhận `qtyCell`: số nguyên dưới 1 tỷ truyền dạng
  số, cột mang định dạng `[>=1000000]#\.000\.000;[>=1000]#\.000;0` (bộ in của lõi đổi chuỗi "1.396" thành 1,396); số lẻ và từ 1 tỷ
  truyền chuỗi (có dấu phẩy hoặc ≥ 2 dấu chấm — bộ in giữ nguyên). Ô tổng ghi nguyên chuỗi. Trọng lượng / khối lượng không đổi.
- **In lại phiếu cũ:** `lib/px.js` `printData` tính các ô in từ bản chụp lúc in, nhận cả bản chụp lập trước gói A (qty là số, price là
  chuỗi "45.000", `receiver_contact` ghép) — trước đây in lại phiếu cũ bằng mẫu mới sẽ trống Giá, Tiền, người nhận.
- Chân trang chiếm lề dưới (lề 1,4 cm, chân trang cách mép 0,5 cm): 15 dòng vẫn vừa một trang mỗi liên; 16 dòng sang trang 2, khối chữ ký
  đi cùng 3 dòng hàng cuối (mục 11).

## 13. Tổng số trang theo liên, khối lượng có dấu chấm phân cách nghìn (góp ý 01/12/2026, lần 4)

- **"Trang x/y" trong từng liên:** được duyệt sửa thêm bộ in của lõi (thêm 10 dòng, commit riêng): tuỳ chọn mẫu in
  `read_options.copy_page_total` (mặc định tắt) — sau khi nhân liên, thay `&N` trong chân trang mỗi sheet bằng số trang của sheet đó
  (`getPrintingPageBreaks`). Chân trang hai mẫu: `&"Tinos,Regular"&9&A · Trang &P/&N`; `READ_OPTIONS` của cả hai mẫu bật tuỳ chọn.
  Mẫu không bật: `&N` vẫn là tổng cả tệp như trước (đối chiếu bộ in cũ / mới: giống hệt). Thay cho phần "chưa làm được" ở mục 12.
- **Khối lượng:** như số lượng — `vnQty` / `qtyCell`, cột mang `INT_FORMAT` ("1.250,5", "1.250"); ô tổng ghi nguyên chuỗi.

## Bổ sung sau bấm thử lần 2 (01/12/2026): khối nhập đè người nhận dễ thấy, câu lỗi chỉ tới chỗ sửa

Người bấm thử không tìm thấy chỗ nhập đè (khối nằm dưới bảng phiếu xuất kho, 23 phiếu trên bộ giả lập; câu lỗi cạnh nút tạo không chỉ
tới chỗ nhập). Sửa ở `integ-xeca` (`views/request-new.pug`, `lib/drop-check.js`, `lib/create-request.js`):
- Câu lỗi theo ô (`drop-check.outMessage`): họ tên / số điện thoại — "… Nhập họ tên và số điện thoại ở khối «Người nhận tại bưu điện» ngay
  dưới danh sách phiếu xuất kho (nhập đè cho lệnh này), hoặc sửa danh mục khách hàng."; tên / địa chỉ bưu điện — sửa trên phiếu hoặc
  danh mục (không nhập đè được). Dùng cho xem trước (`preview_out.messages`) và lệnh từ phiếu xuất kho; đường API `create_request` giữ câu cũ.
- Khối luôn hiện hai ô nhập đè dưới nhãn "Nhập đè cho lệnh này (không sửa danh mục khách hàng)"; có lỗi thì viền đỏ / vàng, ô sai tô đỏ
  (`preview_out.fields`), tự cuộn tới khối và đưa con trỏ vào ô sai đầu tiên — khi chọn phiếu và khi bấm tạo bị chặn vì người nhận.


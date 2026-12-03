# BẢN CHỐT ĐỢT 1 – Yêu cầu bổ sung số 03 (YCBS-03), phần XECA tự phát triển

| Mục | Nội dung |
|---|---|
| Ngày chốt | 01/12/2026, khoảng 19:45 |
| Người đọc | Người quản lý dự án; đội triển khai XECA Kho vận; đội quản trị Lilog BTCOM; Đối soát; Ban sản phẩm |
| Căn cứ | Tài liệu yêu cầu `XECA_YCBS-03_PhanXECATuPhatTrien_v1.2.md`; ghi chú phát hành `xecakhovan/docs/xeca/spec/GHI-CHU-PHAT-HANH-ycbs03-dot-1.md` (gọi tắt "ghi chú phát hành"); tệp tiến độ `TIEN-DO-ycbs03-01-12-2026.md` |
| Tình trạng | Mọi gói của đợt 1 **đã nghiệm thu trên bản thử, đã gộp vào nhánh tích hợp `dot-1/ycbs03` của hai kho mã và đã đẩy lên GitHub**. **Chưa phát hành.** Nhánh `main` của hai kho không bị đụng tới |

Bản này gom mọi thứ cần để phát hành đợt 1 vào một chỗ. Câu lệnh và truy vấn đầy đủ nằm trong ghi chú phát hành; bản này ghi số mục để tra.

**Cách gọi trong bản này**
- **Hai kho mã:** `xecakhovan` (máy chủ và trang web XECA Kho vận) và `integ-XECA` (gói `@liberico-ai/integ-xeca` phiên bản 2.0.0, chạy bên trong Lilog BTCOM, gọi tắt "gói"). Ứng dụng tài xế (`App-drive`) không có thay đổi trong đợt 1.
- **Commit:** một lần lưu thay đổi vào lịch sử mã, có mã nhận diện 7–8 ký tự. **Commit gộp:** commit đưa một nhánh gói vào nhánh tích hợp.
- **Môi trường chính thức:** XECA Kho vận chạy trên Google Cloud (2 bản sao máy chủ) và Lilog BTCOM đang dùng thật. **Lilog thử:** môi trường thử của đội quản trị Lilog (không phải bộ giả lập ở máy nhóm phát triển).

---

## 1. Nội dung đợt 1 theo từng kho mã

### 1.1. Kho `xecakhovan`

| Mục | Nội dung | Commit trên nhánh gói | Commit gộp vào nhánh tích hợp |
|---|---|---|---|
| **Gói B** – Bảng kê tháng (YC3-09) | Kỳ tạm tính cập nhật mỗi 2 phút; tự bù bảng kê các kỳ trước; mỗi bên chỉ thấy bảng kê của mình; **lượt phí chính tính ở bước 12 (nhập kho trung chuyển)** thay cho bước 18; lệnh chuyển đổi lượt phí cũ; xuất Excel; tin Telegram khi chốt | `04d9471a` mã; `bd42bd81` ghi chú phát hành | Nhánh tích hợp tách từ `bd42bd81` |
| **Gói A** – Phiếu xuất kho, tờ khai gửi hàng (YC3-07) | Phông Tinos đóng gói trong ảnh máy chủ; kiểm người nhận và giá trị giữ chỗ; tách họ tên và số điện thoại người nhận; ô tiền có dấu chấm phân cách nghìn; bố cục A4 ngang, 15 dòng một trang, khối chữ ký luôn cùng trang, chân trang "Trang x/y" theo liên | `8e7d788a`, `2d633ff8` (bộ in của lõi, đã duyệt riêng); `265fe779`, `c6d95392` mã; `ad80a30c`, `da588370` ghi chú phát hành | `ada28fa5`, `8803bdb8` |
| **Gói H** – Vận đơn chờ đối tác xác nhận (YC3-01) | Tin Telegram ngay khi đối tác từ chối và nhắc hằng ngày sau 02 ngày làm việc (nhóm BTCOM và nhóm XECA) | `baebec3e` | `8966a059` |
| **Gói H – phương án A** | XECA báo Lilog khi tài xế XECA nhận việc (bước 6); lệnh gửi bù cho đơn đang chạy | `0bb8b823` | `8966a059` |
| **Gói H – sửa kiểm thử tích hợp** | Kiểm thử tích hợp tự tắt thiết lập gửi sự kiện tài xế lúc bắt đầu | `9803f310` | `41bdacff` |
| **Gói A bổ sung** | Tài liệu khối nhập đè người nhận (phần mã nằm ở gói) | `1b5eaa7c` | `8966a059` |
| **Gói I mục 4** (YC3-05, kéo lên đợt 1) | Tài liệu xem chi tiết đơn hàng (phần mã nằm ở gói) | `2e9f4e84` | `8966a059` |
| Ghi chú phát hành đợt 1 (Gói H, phương án A, Gói A bổ sung, Gói I mục 4, Gói G việc 5) | — | `e6f60a1f` | `8966a059` |
| **Gói J** – Tài xế XECA báo thiếu ở bước 7 (YC3-10) | Báo chênh lệch ở bước 7 có dòng thiếu thì gửi sự kiện sang Lilog; đơn khoá nhận hàng tới khi Lilog cập nhật số xuất kho; nhận "Không đồng ý" từ Lilog; mọi dòng bằng 0 thì cho BTCOM huỷ đơn; cảnh báo sau 15 phút | `46ab0f2c` mã, kiểm thử; `d282e569` đặc tả, hướng dẫn, ghi chú phát hành | `5ff6d63e` |
| **Sửa lỗi phân quyền có sẵn** (vai trò Quản trị và Hỗ trợ) | Quyền vai trò lúc khởi động chạy trong một giao dịch; chuyển quyền cũ `kv_manage` một lần cho mỗi cơ sở dữ liệu; tự gỡ ba quyền thừa một lần | `6e711a50` (nhánh `fix/ycbs03-quyen-quan-tri-ho-tro`) | `6b10b927` |
| Ghi chú phát hành: ghi commit Gói J và sửa lỗi phân quyền | — | `df7756cc` (thẳng trên nhánh tích hợp) | — |

### 1.2. Kho `integ-XECA` (gói 2.0.0)

| Mục | Nội dung | Commit trên nhánh gói | Commit gộp vào nhánh tích hợp |
|---|---|---|---|
| **Gói A** | Gửi thêm họ tên và số điện thoại người nhận tách riêng; kiểm điểm giao khi tạo lệnh chặng 2; nhập đè người nhận trên vận đơn (không sửa danh mục khách hàng); hai thiết lập giá trị giữ chỗ và chặn điểm giao sai | `30eb18b` (sửa bài kiểm thử múi giờ), `94807a7` | `5dbaf1e` |
| **Gói H** | Bốn thẻ trên "Vận đơn gửi XECA" (chờ xác nhận, đã xác nhận, đối tác từ chối, chưa gửi / đã huỷ); chặn xuất kho khi đối tác chưa xác nhận; ba nút cho đơn bị từ chối (Huỷ, Sửa và gửi lại, Gửi lại không sửa); migration Gói H | `6348deb` | `662ab41` |
| **Gói H – phương án A** | Chỉ xuất kho chặng 1 khi tài xế XECA đã nhận việc; cảnh báo lệch kho; nút "Gửi lại báo xuất kho"; Lilog tự gửi lại báo xuất kho khi tài xế nhận việc | `c9ca2df` | `662ab41` |
| **Gói H – sửa lỗi có sẵn** | Cổng sự kiện trả 404 cho mã vận đơn không có; nút "Gửi lại" chỉ khi lần gửi gần nhất lỗi; ẩn nút theo quyền | `8a51ae3` | `662ab41` |
| **Gói A bổ sung** | Khối nhập đè người nhận tô nổi, luôn hiện, tự cuộn tới; câu lỗi chỉ tới chỗ sửa | `418327b` | `662ab41` |
| **Gói I mục 4** | Bấm vào dòng vận đơn mở chi tiết đơn hàng chỉ đọc (trừ số kiện) | `5fb2a45` | `662ab41` |
| Sửa thứ tự CHANGELOG | — | `437885a`, `40bde38` | `148a3fc`, `8050a3a` |
| **Gói G việc 5** | Lệnh chỉ đọc xuất hai bản kê CSV (điểm giao sai; mặt hàng thiếu quy cách) | `53be8a4` | `db3f888` |
| **Gói J** | Nhận sự kiện báo thiếu; chế độ tắt / chờ duyệt / tự động; nút "Duyệt nhập lại", "Không đồng ý"; chống nhập trùng ba lớp; migration Gói J | `fe8b02d` | `e446010` |

### 1.3. Lỗi có sẵn đã sửa trong đợt 1

| Lỗi | Ảnh hưởng | Sửa ở | Commit |
|---|---|---|---|
| **Phiếu xuất kho in sai số tiền trên môi trường chính thức** (45 thay cho 45.000; 512,5 thay cho 512.500) | Số tiền và số tiền bằng chữ trên cùng phiếu không khớp. **Còn sai tới khi phát hành** | `xecakhovan`, Gói A | `265fe779` |
| Phiếu xuất kho lập trước bản mới, in lại bằng mẫu mới bị trống ô Giá, Tiền, người nhận | In lại phiếu cũ sau phát hành | `xecakhovan`, Gói A | `265fe779` |
| Câu lỗi của "Xuất kho XECA" hiện mã ("LEG", "STOCK_SHORT") | Thủ kho không hiểu lỗi | `integ-XECA`, Gói H | `6348deb` |
| Vận đơn Lilog đã huỷ vẫn nằm ở thẻ "Đối tác từ chối" | Đếm sai thẻ | `integ-XECA`, Gói H | `6348deb` |
| Cổng nhận sự kiện của gói trả lỗi 500 cho mã vận đơn không phải số | XECA gửi lại mãi | `integ-XECA` (trả 404) và `xecakhovan` (dừng ngay khi gặp 400 / 404 / 410, báo nhóm XECA) | `8a51ae3`, `4aafb92f` |
| Nút "Gửi lại" hiện cả khi không có lỗi; bấm ở đơn đã xác nhận làm XECA gỡ tài xế | Mất phân công tài xế | `integ-XECA`, Gói H | `8a51ae3` |
| Nút hiện cho mọi người xem, bấm mới báo "Access denied!" | Người dùng không biết thiếu quyền gì | `integ-XECA`, Gói H | `8a51ae3` |
| Lập trùng bảng kê khi ô "bên" để trống | Mỗi lần tự bù thêm một bảng kê trùng | `xecakhovan`, Gói B | `04d9471a` |
| Câu "Chưa có bảng kê" hiện cả khi do thiếu quyền | Gây hiểu nhầm | `xecakhovan`, Gói B | `04d9471a` |
| Hai bài kiểm thử ngày tháng của gói lệch một ngày khi chạy giờ quốc tế | Kiểm thử sai tuỳ máy | `integ-XECA` | `30eb18b` |
| Nút "Gửi lại" của đơn chặng 1 đã xuất kho mà vận đơn đã huỷ gửi lại báo xuất kho thay cho lệnh huỷ | XECA không nhận được lệnh huỷ | `integ-XECA`, Gói J | `fe8b02d` |
| **Vai trò Quản trị và Hỗ trợ bị thêm quyền ở mỗi lần khởi động.** Có từ trước đợt 1 (Hỗ trợ thừa quyền xem giá đối tác); đợt 1 (Gói B) làm rộng thêm (cả hai thừa quyền xác nhận bảng kê đối tác) | Tài khoản Quản trị / Hỗ trợ được gán kho trung chuyển xác nhận, khiếu nại được bảng kê đối tác; Hỗ trợ xem giá đối tác | `xecakhovan` | `6e711a50` |

---

## 2. Mã commit đầu nhánh tích hợp và kết quả kiểm thử cuối cùng

| Kho mã | Nhánh | Commit đầu nhánh | Trên GitHub |
|---|---|---|---|
| `xecakhovan` | `dot-1/ycbs03` | **`df7756cc`** | Có (`toanduc1993-cmd/xecakhovan`); `main` giữ nguyên `299e8e6e` |
| `integ-XECA` | `dot-1/ycbs03` | **`e446010`** | Có (`toanduc1993-cmd/integ-XECA`); `main` giữ nguyên `6f707b2` |

Các nhánh gói cũng đã đẩy: `feature/ycbs03-goi-b-bang-ke-thang`, `feature/ycbs03-goi-a-phieu-in`, `feature/ycbs03-goi-h-cho-xac-nhan`, `feature/ycbs03-goi-j-bao-thieu`, `fix/ycbs03-quyen-quan-tri-ho-tro` (`xecakhovan`); `feature/ycbs03-goi-a-nguoi-nhan`, `feature/ycbs03-goi-h-cho-xac-nhan`, `feature/ycbs03-goi-g-ban-ke`, `feature/ycbs03-goi-j-bao-thieu` (`integ-XECA`).

**Kiểm thử cuối cùng trên nhánh tích hợp** (01/12/2026, khoảng 19:35, Node 22; commit `6b10b927` / `e446010` — commit `df7756cc` sau đó chỉ sửa tài liệu):

| Bộ kiểm thử | Môi trường | Kết quả |
|---|---|---|
| Kiểm thử đơn vị XECA Kho vận | Vùng chứa Linux (dựng từ `Dockerfile` của dự án) | **328/328 đạt** |
| Kiểm thử tích hợp XECA Kho vận | Vùng chứa Linux, cơ sở dữ liệu thử `xeca_khovan_test` ở máy | **67/67 đạt** |
| Kiểm thử gói `integ-XECA` | Vùng chứa Linux, giờ quốc tế và giờ Việt Nam | **237/237 đạt** mỗi lần |
| Kiểm thử đơn vị XECA Kho vận | Máy Mac | 318 đạt, 6 lỗi do môi trường (in PDF cần thư viện Aspose bản Linux; một bài thiếu tệp cấu hình), 1 bỏ qua. Cả sáu đạt trong vùng chứa |
| Kiểm thử gói | Máy Mac | 235 đạt, 2 bỏ qua (hai bài so với mã XECA nằm cạnh gói, chạy được trong vùng chứa) |
| Kiểm tra quy ước mã (lint) | Hai kho | Không lỗi |
| Nạp vào bản thử, khởi động lại hai lần | Bộ giả lập ở máy | Lần đầu: gỡ đúng ba quyền thừa, mỗi vai trò một dòng cảnh báo trong nhật ký. Lần hai: không vai trò nào đổi. Không còn cặp "thêm rồi gỡ 18 quyền bước" |

**Nghiệm thu bằng tay:** người quản lý dự án đã bấm thử trên bộ giả lập và nhận Gói A, B, H (gồm phương án A), Gói A bổ sung, Gói I mục 4, Gói J (01/12/2026). Gói G việc 5: đã xem tệp mẫu.

---

## 3. Thứ tự phát hành đầy đủ

Làm **đúng thứ tự**, không bỏ bước, không đảo bước. Cột "Tra" chỉ mục trong ghi chú phát hành có câu lệnh, truy vấn đầy đủ.

**Người làm:**
- **Đội triển khai** – đội triển khai XECA Kho vận (cùng Vận hành XECA khi gán tài khoản).
- **Đội quản trị Lilog** – đội quản trị Lilog BTCOM.
- **Đối soát** và **Ban sản phẩm** – như tên gọi.

### 3.1. Việc trước phát hành

| Bước | Ai | Việc | Đạt khi | Tra |
|---|---|---|---|---|
| 1 | Đội quản trị Lilog | Kiểm **13 việc của Gói A, H, I, G** và **10 việc của Gói J** (mục 6.1 của bản này) trên **Lilog thử** | Đạt hết; việc nào không đạt thì báo nhóm phát triển, chưa phát hành | H.9; mục 6.1 |
| 2 | Đội quản trị Lilog | Trả lời các câu hỏi ở mục 7 của bản này | Có câu trả lời bằng văn bản | A.7, J.6 |
| 3 | Ban sản phẩm | Duyệt phiếu in thử (phiếu xuất kho, tờ khai) và việc bỏ cột "Mã vụ việc" | Đồng ý bằng văn bản | Tiến độ mục 2.1 |
| 4 | Đội triển khai | Ba truy vấn chỉ đọc của Gói B trên môi trường chính thức: lượt phí kỳ 2026-11, múi giờ máy chủ, bảng giá 1.508 / 1.400 | Kết quả gửi Ban sản phẩm, Đối soát | Đặc tả Gói B mục 7 |
| 5 | Đội triển khai (cùng Vận hành XECA) | Gán kho trung chuyển cho mọi tài khoản "XECA - Đối tác xem", "XECA - Vận hành đối tác"; gán chủ hàng cho mọi tài khoản "XECA - BTCOM xem" | Hai truy vấn kiểm trả về **không dòng nào** | B.3 |
| 6 | Đội triển khai | Chạy truy vấn bảng kê trùng | Không có dòng; có thì báo Đối soát trước | B.3 |
| 7 | Đội triển khai | Chạy truy vấn quyền (Q1), (Q2), (Q3) trên cơ sở dữ liệu XECA, lưu kết quả. Tài khoản Quản trị / Hỗ trợ đang được gán kho trung chuyển: **báo Đối soát** kiểm lịch sử xác nhận bảng kê của người đó | Quản trị / Hỗ trợ không có quyền bước; (Q3) không có dòng. Có quyền bước thì **dừng**, báo nhóm phát triển | Q.3 |
| 8 | Đội triển khai | Kiểm mẫu in đang dùng (truy vấn chỉ đọc) | Biết có phải tải tay mẫu mới sau phát hành không | A.3 bước 2 |
| 9 | Đội quản trị Lilog | Chạy lệnh chỉ đọc xuất hai bản kê trên Lilog chính thức; gửi BTCOM sửa điểm giao sai và quy cách | BTCOM nhận hai tệp | G |
| 10 | Ban sản phẩm | Báo trước cho các đối tác và BTCOM: **số tiền kỳ 11/2026 sẽ đổi** sau lệnh chuyển đổi lượt phí | Đã báo | B.1 |
| 11 | Đội triển khai → Đối soát | Báo Đối soát **không chốt kỳ 11/2026** tới khi xong bước 17 | Đối soát xác nhận | B.2 bước 1 |
| 12 | Đội triển khai | Ghép nhóm Telegram: nhóm vận hành XECA, nhóm của từng kho trung chuyển, nhóm BTCOM (Gói G việc 1) | Ghép xong, gửi được tin thử | H.10 |

### 3.2. Phát hành XECA Kho vận (trước gói)

| Bước | Ai | Việc | Đạt khi | Tra |
|---|---|---|---|---|
| 13 | Đội triển khai | Phát hành **ngoài giờ làm việc (trước 07:00 hoặc sau 19:00)** bằng `deploy/gcp/deploy.sh` từ nhánh tích hợp: dựng ảnh → chạy thử đồng bộ bảng → so với kết quả mong đợi → trả lời `y` → cập nhật ứng dụng | Kết quả chạy thử khớp B.4, không có lệnh mất dữ liệu. Có dòng `DROP COLUMN` hoặc lệnh lạ: **dừng** | B.2 bước 3–4; B.4 |
| 14 | Đội triển khai | Kiểm trong vùng chứa đang chạy: `fc-list Tinos` trả đủ 4 kiểu chữ | Đủ Regular, Bold, Italic, Bold Italic | A.3 bước 1 |
| 15 | Đội triển khai | **Ngay sau bước 13:** chạy thử lệnh chuyển đổi lượt phí (không ghi); gửi **toàn văn kết quả** cho Ban sản phẩm | In "CHẠY THỬ — KHÔNG GHI", có bảng trước / sau cho từng kỳ, từng bên | B.2 bước 5 |
| 16 | Ban sản phẩm → Đội triển khai | Ban sản phẩm **đồng ý bằng văn bản**; đội triển khai chạy lệnh chuyển đổi có ghi (`--apply --yes`) | In "ĐÃ GHI", số lượt bằng bản chạy thử | B.2 bước 6 |
| 17 | Đội triển khai + Đối soát | Kiểm tổng tiền kỳ 11/2026 của từng bên; xong thì báo Đối soát được chốt kỳ 11 | Tổng trên màn hình và trong cơ sở dữ liệu bằng cột "Sau" của bước 16 | B.2 bước 7–8; B.5 mục 1 |
| 18 | Đội triển khai | Đọc nhật ký lần khởi động đầu: mỗi vai trò có quyền thừa ở (Q1) có đúng một dòng cảnh báo "gỡ quyền thừa…". Chạy lại (Q1)–(Q3) | Quản trị, Hỗ trợ không còn quyền thừa; (Q3) có một dòng | Q.6 mục 1–2 |
| 19 | Đội triển khai | **Buộc đăng nhập lại:** xoá phiên đăng nhập web của mọi tài khoản ở (Q2) — chạy **sau khi** cả hai bản sao máy chủ đã chạy bản mới | Lệnh xem trước liệt kê đúng phiên; xoá xong người dùng phải đăng nhập lại | Q.5 |
| 20 | Đội triển khai | Khởi động lại lần hai (`kubectl … rollout restart deploy/xeca-khovan`), chạy lại (Q1) | Quyền không đổi, thời điểm sửa vai trò giữ nguyên; nhật ký không có dòng chuyển quyền, vai trò mặc định, gỡ quyền thừa | Q.6 mục 3 |
| 21 | Đội triển khai | Rà vai trò tự tạo có `kv_manage` (nếu (Q1) có): hỏi người phụ trách, gỡ tay quyền không cần trên màn Vai trò, ghi lại người duyệt; buộc tài khoản liên quan đăng nhập lại | Mọi vai trò tự tạo đã được rà | Q.4 |
| 22 | Đội triển khai | Kiểm ba thiết lập XECA mới tự tạo: `xeca-khovan.lilog.driver_events = false`, `xeca-khovan.lilog.pickup_shortage_events = off`, `xeca-khovan.print.invalid_values` có danh sách mặc định | Đúng giá trị | H.3 bước 1; J.3 bước 1 |
| 23 | Đội triển khai | Nếu bước 8 cho thấy mẫu in đã bị thay: tải lên `phieu-xuat-kho.xlsx`, `to-khai-gui-hang.xlsx` của bản này ở *Cài đặt hệ thống → Mẫu In* | Mẫu mới có hiệu lực | A.3 bước 2 |

### 3.3. Phát hành gói `@liberico-ai/integ-xeca` 2.0.0 (sau XECA Kho vận)

| Bước | Ai | Việc | Đạt khi | Tra |
|---|---|---|---|---|
| 24 | Đội quản trị Lilog | Cài gói 2.0.0 theo README của gói; chạy hai migration `1796113476493_integ-xeca-ycbs03-goi-h`, `1796300000000_integ-xeca-ycbs03-goi-j` | `xeca_link` có đủ cột mới (mục 5.2); màn "Vận đơn gửi XECA" có bốn thẻ; chạy lại migration không lỗi | A.3 bước 3; H.3 bước 2; J.3 bước 2 |
| 25 | Đội quản trị Lilog | Kiểm bốn thiết lập Lilog tự tạo: `integ.xeca.invalid_values`, `integ.xeca.block_invalid_drop = false`, `integ.xeca.require_driver_accepted = false`, `integ.xeca.pickup_shortage_mode = off` | Đúng giá trị | H.9 số 2 |
| 26 | Đội quản trị Lilog | Truy vấn lệch kho có sẵn (chỉ đọc) | Mỗi dòng là một đơn đã xuất kho mà XECA chưa nhận báo; màn hình hiện cảnh báo đúng các đơn này | H.5 (a) |

**Không đảo bước 13 và 24.** XECA bản cũ từ chối dữ liệu của gói 2.0.0; gói bản cũ từ chối các sự kiện mới của XECA và làm kẹt các sự kiện sau của cùng đơn.

### 3.4. Bật thiết lập theo thứ tự

| Bước | Ai | Việc | Đạt khi | Tra |
|---|---|---|---|---|
| 27 | Đội triển khai | Đặt `xeca-khovan.lilog.driver_events = true`. Chạy lệnh gửi bù `ycbs03-send-driver-accepted.js` — chạy thử trước, rồi `--apply --yes` | Lệnh báo số đơn gửi bù; sau 2–3 phút không có sự kiện `dead` loại `transport_request.driver_accepted` | H.3 bước 3 |
| 28 | Đội quản trị Lilog + Đội triển khai | Kiểm Lilog nhận được: mọi đơn chặng 1 đang "Tài xế XECA đã nhận việc" trên XECA có dòng "Tài xế XECA nhận việc" trên Lilog | Đủ mọi đơn. Thiếu thì chạy lại lệnh gửi bù, **chưa làm bước 29** | H.3 bước 4; H.4 |
| 29 | Đội quản trị Lilog | Đặt `integ.xeca.require_driver_accepted = true` | Đơn chặng 1 chưa tới bước 6 hiện "Chờ tài xế XECA nhận việc" thay cho nút xuất kho | H.3 bước 5 |
| 30 | Đội triển khai | Đặt `xeca-khovan.lilog.pickup_shortage_events = approve` | Từ đây báo thiếu đi sang Lilog; Lilog còn `off` nên thủ kho nhập lại tay như trước | J.3 bước 3 |
| 31 | Đội quản trị Lilog + Đội triển khai | Kiểm một lần báo thiếu: lịch sử vận đơn Lilog có "XECA: tài xế báo thiếu khi nhận hàng"; XECA không có sự kiện `dead` loại `transport_request.pickup_shortage` | Đạt | J.3 bước 4 |
| 32 | Đội quản trị Lilog | Đặt `integ.xeca.pickup_shortage_mode = approve` — **cùng giá trị với XECA** | Báo thiếu mới hiện "N chờ duyệt nhập lại" trên thẻ "Đã xác nhận" | J.2; J.3 bước 5 |
| 33 | Đội quản trị Lilog | **Chỉ khi BTCOM đã sửa xong dữ liệu theo hai bản kê của bước 9:** đặt `integ.xeca.block_invalid_drop = true` | Chạy lại lệnh xuất bản kê không còn dòng điểm giao sai | A.3 bước 4 |

### 3.5. Kiểm sau phát hành

| Bước | Ai | Việc | Tra |
|---|---|---|---|
| 34 | Đội triển khai | Gói A: in lại phiếu OUT.2611.3944 (đúng 2 lỗi khi điểm giao chưa sửa; in được sau khi sửa); ô tiền có dấu chấm phân cách nghìn; `pdffonts` chỉ có Tinos, đã nhúng; phiếu từ 16 dòng giữ khối chữ ký cùng trang; tuỳ chọn in của mẫu mặc định đúng | A.4 |
| 35 | Đội quản trị Lilog | Gói A, phía Lilog: tạo một lệnh chặng 2 có người nhận đầy đủ, XECA nhận đủ họ tên, số điện thoại; nhập đè với khách hàng thiếu số điện thoại | A.4; phần "Bổ sung sau bấm thử lần 2" |
| 36 | Đội triển khai + Đối soát | Gói B: vai trò "Vận hành đối tác" có quyền xác nhận bảng kê đối tác, Quản trị / Hỗ trợ không có; mỗi tài khoản chỉ thấy đúng phạm vi; kỳ 12/2026 ở trạng thái Tạm tính trong 5 phút; nhập kho mới có lượt phí trong 5 phút; xuất Excel được | B.5 mục 2–6 |
| 37 | Đội triển khai + Đội quản trị Lilog | Gói H: đơn chặng 1 mới không có nút xuất kho trước bước 6, có ngay sau khi tài xế nhận việc; lịch sử Lilog có "XECA: Tài xế XECA đã nhận việc"; XECA không có sự kiện `dead` mới | H.5 |
| 38 | Đội quản trị Lilog | Gói I mục 4: bấm vào dòng vận đơn chặng 1 và chặng 2, chi tiết đủ hàng hoá, khối lượng, lô / hạn dùng, điểm đến, người nhận | Phần "Bổ sung sau bấm thử lần 2" |
| 39 | Đội quản trị Lilog + Đội triển khai | Gói J: trên một đơn chặng 1 thật, tài xế báo thiếu một mặt hàng → thủ kho duyệt → tồn kho tổng tăng đúng lô, hạn dùng → in tờ khai mới → tài xế nhận hàng theo số mới | J.4 |
| 40 | Đội triển khai | Tin Telegram: đối tác từ chối; nhắc sau 02 ngày làm việc; Lilog từ chối sự kiện; báo thiếu; chốt bảng kê; cảnh báo thiếu phông (nếu có) | H.10 |
| 41 | Đội triển khai | Quyền: đăng nhập lại một tài khoản Hỗ trợ, danh sách bảng kê đối tác rỗng, không xem được đơn giá XECA → đối tác | Q.6 mục 4 |

**Quay lui:** mỗi gói có mục quay lui riêng trong ghi chú phát hành (B.7, A.5, H.6, J.5, Q.7). Nguyên tắc chung: **tắt thiết lập Lilog trước, thiết lập XECA sau; quay lui gói trước, XECA Kho vận sau**. Sau khi quay lui XECA Kho vận phải xoá thiết lập đánh dấu `xeca-khovan.roles.manage_migrated` để lần phát hành lại dọn quyền thừa lần nữa (Q.7).

---

## 4. Thiết lập mới của đợt 1

**Nguyên tắc:** hai cặp thiết lập dưới đây luôn đặt **cùng giá trị** ở hai hệ thống:
- `xeca-khovan.lilog.pickup_shortage_events` (XECA) và `integ.xeca.pickup_shortage_mode` (Lilog);
- `xeca-khovan.print.invalid_values` (XECA) và `integ.xeca.invalid_values` (Lilog).

Mọi thiết lập dưới đây được **tự tạo với giá trị mặc định** khi phát hành; không phải tạo tay.

| Thiết lập | Hệ thống | Gói | Mặc định | Giá trị đích | Điều kiện để đặt giá trị đích |
|---|---|---|---|---|---|
| `xeca-khovan.print.invalid_values` | XECA Kho vận | A | `Không có\|Không\|0\|N/A\|-\|.` | Giống thiết lập Lilog bên dưới | Không cần bật; khai thêm giá trị giữ chỗ khi phát hiện (Gói G việc 3) |
| `integ.xeca.invalid_values` | Lilog | A | `Không có\|Không\|0\|N/A\|-\|.` | Giống thiết lập XECA bên trên | Như trên |
| `integ.xeca.block_invalid_drop` | Lilog | A | `false` | `true` | BTCOM đã sửa xong dữ liệu theo hai bản kê của Gói G việc 5 (bước 33) |
| `xeca-khovan.lilog.driver_events` | XECA Kho vận | H | `false` | `true` | Gói 2.0.0 đã cài, migration Gói H đã chạy (bước 27) |
| `integ.xeca.require_driver_accepted` | Lilog | H | `false` | `true` | Lilog đã nhận sự kiện "tài xế nhận việc" của mọi đơn đang ở bước 6 (bước 28–29) |
| `xeca-khovan.lilog.pickup_shortage_events` | XECA Kho vận | J | `off` | `approve` | Gói 2.0.0 đã cài, migration Gói J đã chạy (bước 30) |
| `integ.xeca.pickup_shortage_mode` | Lilog | J | `off` | `approve` | Lilog đã nhận một lần báo thiếu thử (bước 31–32). Chuyển `auto` chỉ khi đội quản trị Lilog đồng ý câu hỏi J.6 số 1, và đổi **cả hai** thiết lập Gói J cùng lúc |
| `xeca-khovan.roles.manage_migrated` | XECA Kho vận | Sửa lỗi phân quyền | (không có) | Hệ thống tự ghi giờ ở lần khởi động đầu | **Không sửa, không xoá**; chỉ xoá khi quay lui XECA Kho vận (Q.7) |

**Thiết lập và cấu hình có sẵn cần khai cho đợt 1** (không phải thiết lập mới): nhóm Telegram vận hành XECA `xeca-khovan.telegram.ops_group`; nhóm Telegram của kho trung chuyển (màn Kho trung chuyển, nút "Ghép nhóm"); nhóm Telegram chủ hàng (ô "Nhóm Telegram chủ hàng" trên màn Cài đặt XECA); người nhận và số điện thoại của từng kho trung chuyển cho tờ khai (Gói G việc 4).

---

## 5. Thay đổi cơ sở dữ liệu của đợt 1

### 5.1. XECA Kho vận

**Cấu trúc bảng** (chạy bằng đồng bộ bảng trong `deploy.sh` ở bước 13; danh sách đúng như B.4):

| Thay đổi | Gói | Ghi chú |
|---|---|---|
| Thêm cột `kv_charge.voids` (UUID) | B | Dòng vô hiệu lượt phí trỏ tới lượt bị vô hiệu. Chỉ thêm, không sửa dòng cũ |
| Chỉ mục duy nhất `kv_charge_stock_in_unique`, `kv_charge_void_unique` | B | Chống ghi trùng lượt nhập kho, lượt vô hiệu |
| Tạo lại bảng tổng hợp `kv_mv_charge_month` (thêm cột số tờ khai, mã phiếu chuyển kho, kho trung chuyển) và hai chỉ mục của nó | B | Bảng dẫn xuất, tạo lại từ `kv_charge`, không mất dữ liệu; chặn màn Bảng kê tháng vài giây một lần |
| Chỉ mục duy nhất `kv_statement_relation_party_period_unique` | B | Chống lập trùng bảng kê; nếu đang có bảng kê trùng thì chưa tạo, đồng bộ vẫn chạy (bước 6) |

Gói A, H, J và bản sửa lỗi phân quyền **không đổi cấu trúc bảng** của XECA.

**Dữ liệu được ghi khi phát hành:**

| Thay đổi | Gói | Ai / khi nào |
|---|---|---|
| Lượt phí mới loại "nhập kho trung chuyển" và lượt vô hiệu cho lượt "giao thành công" cũ, các kỳ chưa chốt | B | Lệnh chuyển đổi, bước 16, có Ban sản phẩm duyệt |
| Bảng kê trạng thái mới "Tạm tính" (`provisional`) | B | Việc nền tự tạo |
| Mẫu in mặc định (`res_printable`): cập nhật ánh xạ ô và tuỳ chọn in (`keep_footer`, `copy_page_total`) | A | Tự làm khi khởi động; mẫu người dùng tự tải lên không bị đổi |
| Quyền vai trò: gỡ `kv_statement_partner` khỏi Quản trị; gỡ `kv_price_partner`, `kv_statement_partner` khỏi Hỗ trợ | Sửa lỗi phân quyền | Tự làm một lần ở lần khởi động đầu, có nhật ký |
| Thiết lập mới (mục 4) | A, H, J, sửa lỗi phân quyền | Tự tạo khi khởi động |
| Sự kiện "tài xế nhận việc" cho đơn đang ở bước 6 (hộp thư đi `kv_outbox`) | H | Lệnh gửi bù, bước 27 |
| Trạng thái chờ Lilog sau báo thiếu (`kv_request.meta.shortage`, trong cột có sẵn) | J | Khi tài xế báo thiếu |

### 5.2. Lilog BTCOM (gói 2.0.0)

| Thay đổi | Gói | Ghi chú |
|---|---|---|
| Migration `1796113476493_integ-xeca-ycbs03-goi-h`: thêm cột `xeca_link.accepted_at`, `rejected_at`, `reject_reason`, `driver_accepted_at`, `ship_report_error`; chỉ mục `xeca_link_xeca_status_index` | H | Chạy lại không lỗi |
| Trong cùng migration: **một câu cập nhật dữ liệu** chép lỗi báo xuất kho cũ sang cột `ship_report_error` | H, đã duyệt | Ngoại lệ duy nhất của quy tắc "migration của gói chỉ đổi cấu trúc"; chỉ chép khi cột còn trống (H.8) |
| Migration `1796300000000_integ-xeca-ycbs03-goi-j`: thêm cột `xeca_link.shortage` (JSONB) | J | Chỉ đổi cấu trúc |
| Bốn thiết lập mới (mục 4) | A, H, J | Tự tạo khi cài gói |
| Phiếu nhập trả `XECA-NL-<vận đơn>-<lần báo>` khi thủ kho duyệt nhập lại | J | Tạo bằng nghiệp vụ nhập lại có sẵn của Lilog, dưới tài khoản thủ kho |

Gói A, I mục 4, G việc 5 không đổi cấu trúc bảng của Lilog. Gói G việc 5 chỉ đọc.

---

## 6. Việc phải kiểm trên Lilog thử và trên môi trường chính thức

### 6.1. Trên Lilog thử (đội quản trị Lilog, trước phát hành chính thức)

Bộ giả lập ở máy là bản sao mã Lilog có sẵn các phần Lilog đã sửa cho XECA, nên các việc dưới đây phải làm lại trên Lilog thử thật.

**Gói A, H, I, G – 13 việc ở ghi chú phát hành H.9:** cài gói và migration; thiết lập tự tạo; quyền theo vai trò; thủ kho được gán kho tổng; "Huỷ" đơn bị từ chối bằng hàm có sẵn của Lilog; "Sửa và gửi lại", "Gửi lại không sửa"; cổng sự kiện trả 404; phương án A; lệch kho; chi tiết đơn hàng; nhập đè người nhận; lệnh xuất hai bản kê; câu hỏi A.7.

**Gói J – 10 việc:**

| Số | Kiểm | Đạt khi |
|---|---|---|
| J1 | Migration Gói J | Có cột `xeca_link.shortage`; chạy lại không lỗi |
| J2 | Thiết lập tự tạo | `integ.xeca.pickup_shortage_mode = off` |
| J3 | Chế độ `off`: tài xế báo thiếu | Lịch sử "XECA: tài xế báo thiếu khi nhận hàng"; chuông thủ kho; nhãn "nhập lại tay"; không có nút duyệt |
| J4 | Chế độ `approve`: "Duyệt nhập lại" | Số "N chờ duyệt nhập lại"; khung so sánh có ảnh; duyệt xong tồn kho tổng tăng **đúng lô, hạn dùng, vị trí**; có phiếu nhập trả `XECA-NL-…`; XECA nhận báo xuất kho lần mới |
| J5 | "Không đồng ý" | Thiếu lý do bị từ chối; có lý do: tồn không đổi, XECA mở khoá nhận hàng |
| J6 | Quyền bấm duyệt | Thủ kho chưa được gán kho tổng (và không có quyền "Gắn tất cả các kho") bị từ chối, câu báo nêu đúng kho |
| J7 | Gửi lại cùng sự kiện báo thiếu | Tồn không tăng lần hai, vẫn một phiếu nhập trả |
| J8 | Mọi dòng bằng 0 → duyệt → huỷ vận đơn | Nhập lại toàn bộ; không báo xuất kho mới; XECA huỷ đơn |
| J9 | Hàm "Chốt chênh lệch" (`wh.inventory.close_shortage`) có trên Lilog thật | Có, hoặc đội quản trị Lilog trả lời câu hỏi J.6 số 2 |
| J10 | "Gửi lại" của đơn chặng 1 đã xuất kho mà vận đơn đã huỷ | Gửi lại lệnh huỷ, XECA nhận |

### 6.2. Trên môi trường chính thức

| Việc | Khi nào | Tra |
|---|---|---|
| Ba truy vấn chỉ đọc của Gói B (lượt phí kỳ 2026-11, múi giờ, bảng giá) | Trước phát hành (bước 4) | Đặc tả Gói B mục 7 |
| Truy vấn quyền (Q1)–(Q3) | Trước và sau phát hành (bước 7, 18, 20) | Q.3, Q.6 |
| Mẫu in đang dùng | Trước phát hành (bước 8) | A.3 bước 2 |
| `fc-list Tinos` trong vùng chứa | Sau bước 13 | A.3 bước 1 |
| In lại phiếu OUT.2611.3944 với dữ liệu thật; `pdffonts` trên ảnh chính thức | Sau phát hành | A.4 |
| Tổng tiền kỳ 11/2026 sau lệnh chuyển đổi; Gói B tiêu chí 1 và 3 trên số liệu thật (lượt nhập kho trung chuyển từ 01/11/2026 — quyết định 03/12/2026, thay mốc 17/11; giá 1.400 đồng) | Sau bước 16 | B.5 |
| Tin Telegram của mọi loại (lần đầu gửi thật; bản thử ở máy chưa cấu hình Telegram) | Sau khi ghép nhóm | H.10 |
| Một đơn chặng 1 thật đi trọn phương án A và Gói J | Sau bước 32 | H.5, J.4 |

---

## 7. Câu hỏi còn chờ đội quản trị Lilog trả lời

| Số | Câu hỏi | Ảnh hưởng nếu chưa trả lời | Tra |
|---|---|---|---|
| 1 | Trên Lilog BTCOM chính thức, vận đơn có **bắt buộc số điện thoại người nhận** không? (Bộ giả lập bắt buộc; tài liệu yêu cầu ghi "để trống vẫn tạo được lệnh") | Chưa rõ ai báo lỗi thiếu số điện thoại, và "0000000000" trong dữ liệu cũ có phải do người dùng gõ để vượt qua không | A.7 |
| 2 | Có đồng ý gán tài khoản dịch vụ `svc-xeca` vào **mọi kho tổng** với quyền tạo phiếu và nhập kho, để chuyển Gói J sang chế độ **tự nhập lại** (`auto`) không? | Đợt 1 dùng chế độ chờ duyệt (`approve`): thủ kho phải bấm duyệt từng lần | J.6 số 1 |
| 3 | Lilog thật có hàm nào đóng phần **"đang đi đường" còn treo** trên phiếu chuyển kho sau khi nhập lại, với ghi chú "đã nhập lại kho tổng", **không ghi hao hụt** không? Lilog thật có "Chốt chênh lệch" (`wh.inventory.close_shortage`) như bộ giả lập không? | Tổng tồn bị tính dư tới khi chốt tay; lịch sử ghi "hao hụt" dù hàng đã về kho. Lỗi có sẵn, ảnh hưởng cả cách nhập lại bằng tay hiện nay | J.6 số 2 |
| 4 | Thủ kho kho tổng đã được gán vào kho tổng chưa, hay dùng quyền "Gắn tất cả các kho"? | Nút "Duyệt nhập lại" đòi một trong hai; thiếu thì thủ kho không duyệt được | J.6 số 3 |
| 5 | Các phần Lilog đã sửa cho XECA có trong bộ giả lập — "Chốt chênh lệch", nhà vận chuyển XECA, quyền phiếu kho theo vận đơn, huỷ vận đơn, đếm vận đơn chưa huỷ — **đã có trên Lilog thật chưa**? | Gói dựa vào các phần này; thiếu thì một số thao tác lỗi trên Lilog thật | Tiến độ mục 5b số 3 |

---

## 8. Hạn chế đã biết còn lại sau đợt 1

**Nghiệp vụ**
1. **Phần "đang đi đường" còn treo sau khi nhập lại phần thiếu** (lỗi có sẵn của Lilog): người có quyền nhập kho tại kho trung chuyển phải bấm "Chốt chênh lệch" tay, lý do "Đã nhập lại kho tổng — phiếu NK…" (hướng dẫn sử dụng mục 5a). Chờ câu hỏi 3 ở mục 7.
2. **Gói J chạy chế độ chờ duyệt:** mỗi lần tài xế báo thiếu, thủ kho phải bấm "Duyệt nhập lại" hoặc "Không đồng ý". Chế độ tự động đã viết đủ, chờ câu hỏi 2.
3. **Hai thiết lập báo thiếu phải đặt tay cùng giá trị.** Lệch nhau thì cảnh báo sai mốc. Riêng trường hợp XECA bật mà Lilog tắt: đơn khoá nhận hàng tới khi thủ kho nhập lại tay trên Lilog (đã thấy khi bấm thử VD67).
4. **Tài xế không báo được "nhiều hơn số đã xuất"** ở bước 7. Hàng thực tế nhiều hơn: thủ kho xuất bổ sung trên Lilog và in tờ khai mới.
5. **Giao diện ứng dụng tài xế cho Gói J để đợt 2:** nhãn chờ Lilog chỉ hiện ở dòng trạng thái chữ và thông báo đẩy; chưa có nút "Báo thiếu hàng" riêng. Ứng dụng hiện tại dùng được.
6. **Gói B:** cột số kiện của bảng kê để trống tới Gói C; Quản trị không xem bảng kê (chỉ Đối soát thấy tất cả); khi chốt bảng kê chỉ có tin Telegram, không có chuông trên trang web; lượt phí lưu **tên** đối tác, nên đổi tên đối tác trên Lilog sẽ tách thành hai bên; hàm đếm ngày làm việc phụ thuộc giờ của tiến trình.
7. **Gói A:** tờ khai chỉ cảnh báo khi thiếu người nhận (không chặn, để không giữ xe ở bước 7); bỏ cột "Mã vụ việc" chưa có ý kiến Ban sản phẩm; biên bản chênh lệch dùng phông Tinos nhưng chưa ai mở trang in trên trình duyệt để xem.
8. **Gói H:** danh sách "Vận đơn gửi XECA" chưa lọc theo chủ hàng; sự kiện "tài xế bị gỡ hoặc đổi" chưa có thao tác nào kích hoạt; màn "Hàng đang đi đường" chưa có (Gói E, đợt 2).
9. **Gói I mục 4:** chi tiết đơn hàng chưa có số kiện (Gói C, đợt 2).

**Vận hành và kỹ thuật**
10. **Sự kiện XECA bị dừng (`dead`)** chỉ gửi lại được bằng câu lệnh trên cơ sở dữ liệu, chưa có nút trên giao diện.
11. **Quyền lưu trong phiên đăng nhập:** mọi thay đổi vai trò chỉ có hiệu lực khi người dùng đăng nhập lại (cách làm có sẵn của lõi Lilog). Vì vậy phải xoá phiên ở bước 19 và 21.
12. **Vai trò tự tạo có `kv_manage`** đã bị thêm quyền bước trước bản sửa: mã không tự gỡ, đội triển khai rà tay (bước 21).
13. **Lệnh tạo dữ liệu mẫu `scripts/xk/demo.js`** (chỉ dùng trên môi trường thử) vẫn chạy chuyển quyền cũ theo cách cũ. Nó không còn thêm quyền cho Quản trị và Hỗ trợ, nhưng có thể thêm quyền bước cho vai trò tự tạo chỉ có `kv_manage` trên cơ sở dữ liệu thử. Không sửa vì nằm ngoài phạm vi được sửa của đợt 1.
14. **Telegram chưa gửi thật lần nào** trên bản thử; mọi loại tin chỉ kiểm được sau khi ghép nhóm trên môi trường chính thức (bước 40).

**Ngoài phạm vi đợt 1 (theo kế hoạch):** Gói C (số kiện), Gói D (người nhận trên ứng dụng), phần còn lại của Gói I, Gói E phần 1 và phần ứng dụng của Gói J, C, D ở đợt 2; Gói E phần 2 và Gói F ở đợt 3. Chi tiết và ước lượng: tệp tiến độ mục 7.

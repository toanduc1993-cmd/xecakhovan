# HƯỚNG DẪN SỬ DỤNG — MODULE XECA TRÊN LILOG BTCOM

**Phiên bản:** 2.0 · **Ngày:** 22/12/2026 · gói `@liberico-ai/integ-xeca` 2.1.2 (bản "luồng đúng tròn") và 2.1.1

**Mới trong bản 2.0 (gói 2.1.2 — "luồng đúng tròn" chặng 1):** kho tổng được xuất kho **trước** khi tài xế XECA nhận việc; phiếu chặng 1
xuất đủ bằng bất kỳ cách nào thì Lilog **tự báo XECA**; "Gửi lại báo xuất kho" lập lại lần báo từ các dòng hiện có của phiếu (sửa lỗi "Dòng
phiếu … không thuộc đơn" với phiếu xuất nhiều đợt / tách lô); tờ khai là tờ khai điện tử XECA tự cấp, in là tuỳ chọn; phiếu đã nhập tay thì
bước 12 không nhập lại (mục 2a). **Lưu ý:** gói 2.1.2 tách từ 2.1.0 và **không** gồm các sửa của bản 1.9 (gói 2.1.1) — các mục ghi "gói 2.1.1"
bên dưới chỉ đúng khi cài bản có 2.1.1.

**Mới trong bản 1.9 (gói 2.1.1 — sửa lỗi kiểm thử lab 03/12/2026):** "Tạo yêu cầu XECA" báo ngay mặt hàng thiếu khối lượng (mục 3); không còn
nút "Xuất kho XECA" khi tài xế XECA đã nhận hàng (mục 2); nút "Huỷ" cho vận đơn gửi XECA bị lỗi, chưa tới XECA (mục 11); nút "Chốt chênh lệch"
chỉ hiện khi kho trung chuyển đã nhập kho xong mà còn phần chưa nhận (mục 7); hỏi xác nhận / lý do bằng hộp thoại trong trang thay hộp của
trình duyệt.

**Mới trong bản 1.8:** khung đỏ "Gói tích hợp XECA cài đặt chưa hoàn tất" trên các màn Vận chuyển → XECA và cách xử lý (mục 11); giải thích đầy đủ thiết lập báo thiếu (mục 5a).

**Mới trong bản 1.6:** tài xế XECA báo thiếu ở bước 7 — thủ kho "Duyệt nhập lại" hoặc "Không đồng ý" trên màn Vận đơn gửi XECA (mục 5a).

**Mới trong bản 1.5:** khối nhập đè người nhận chặng 2 tô nổi, tự cuộn tới, câu lỗi chỉ tới chỗ sửa (mục 4.1); bấm vào dòng vận đơn để xem chi tiết hàng hoá và điểm đến (mục 5).

**Mới trong bản 1.4:** thủ kho kho tổng chỉ "Xuất kho XECA" khi tài xế XECA đã nhận việc (bước 6) — khi bật thiết lập; cảnh báo và nút "Gửi lại báo xuất kho" khi Lilog đã xuất kho mà XECA chưa nhận báo; nút "Gửi lại" chỉ có khi lần gửi gần nhất bị lỗi (mục 2, 5, 11).

**Mới trong bản 1.2:** chặng 2 kiểm người nhận tại bưu điện trước khi tạo lệnh giao, nhập đè họ tên và số điện thoại ngay trên màn hình (mục 4.1).

**Mới trong bản 1.1:** xuất kho ở bước 7 tự chọn lô và vị trí theo hạn dùng trên cả kho nguồn, gom nhiều vị trí (mục 10); các bước sau bước 7 chờ xuất kho xong (mục 10, 11); nhãn SĐT người nhận ghi tên nơi nhận (mục 3).

---

## MỤC LỤC

1. [Giới thiệu](#1-giới-thiệu)
2. [Truy cập và quyền](#2-truy-cập-và-quyền)
3. [Tạo yêu cầu XECA — Chặng 1 (Kho tổng → Kho trung chuyển)](#3-tạo-yêu-cầu-xeca--chặng-1)
4. [Tạo yêu cầu XECA — Chặng 2 (Kho trung chuyển → Bưu điện)](#4-tạo-yêu-cầu-xeca--chặng-2)
5. [Theo dõi vận đơn gửi XECA](#5-theo-dõi-vận-đơn-gửi-xeca)
6. [Xử lý khi đối tác từ chối](#6-xử-lý-khi-đối-tác-từ-chối)
7. [Chốt chênh lệch số lượng](#7-chốt-chênh-lệch-số-lượng)
8. [Duyệt đề xuất đổi lô](#8-duyệt-đề-xuất-đổi-lô)
9. [Quản lý kho trung chuyển](#9-quản-lý-kho-trung-chuyển)
10. [Sự kiện XECA trả về và ảnh hưởng lên tồn kho](#10-sự-kiện-xeca-trả-về)
11. [Xử lý lỗi và gửi lại](#11-xử-lý-lỗi-và-gửi-lại)
12. [Phụ lục: Chuẩn bị dữ liệu ban đầu](#phụ-lục-chuẩn-bị-dữ-liệu-ban-đầu)

---

## 1. Giới thiệu

Module XECA trên Lilog BTCOM cho phép nhân viên BTCOM:
- **Tạo yêu cầu vận chuyển** gửi sang hệ thống XECA Kho vận chỉ bằng **một nút bấm** (thay vì 4 bước cũ: tạo phiếu kho → tạo vận đơn → gắn dòng → chuyển Sẵn sàng).
- **Theo dõi** trạng thái vận chuyển do XECA cập nhật (nhận hàng, bàn giao, nhập kho, giao bưu điện…).
- **Duyệt** chênh lệch số lượng và đề xuất đổi lô từ phía đối tác.

**Nguyên tắc:**
- Lilog BTCOM là **chủ tồn kho, lô, hạn dùng**. XECA chỉ thực thi vận chuyển.
- Mọi thay đổi tồn kho (xuất, nhập, trả) được hệ thống xử lý **tự động** khi nhận sự kiện từ XECA.
- Kết nối giữa Lilog và XECA qua **REST API + queue**, không truy cập cơ sở dữ liệu của nhau.

### Quy trình tóm tắt

```
BTCOM tạo yêu cầu trên Lilog (b1, b14)
  → Hệ thống tự tạo phiếu kho + vận đơn + gửi sang XECA
  → XECA vận hành 20 bước
  → Sự kiện trả về Lilog → tự xuất/nhập kho, cập nhật vận đơn
```

---

## 2. Truy cập và quyền

### Menu

Vào menu **Vận chuyển → XECA**. Các mục con:

| Mục menu | Chức năng | Quyền |
|---|---|---|
| **Tạo yêu cầu XECA** | Tạo yêu cầu chặng 1 hoặc chặng 2 | `integ_xeca_create` |
| **Vận đơn gửi XECA** | Theo dõi trạng thái, xem lỗi, gửi lại | `integ_xeca_view` |
| **Kho trung chuyển** | Quản lý kho trung chuyển (Sao Nghệ, Văn Minh…) | `integ_xeca_manage` |

### Quyền cần có

Ngoài quyền XECA, người dùng còn cần các quyền Lilog tiêu chuẩn:
- `wh_inv_create` / `wh_inv_itf` tại kho nguồn (tạo phiếu kho).
- `wh_inv_ship` tại kho trung chuyển (giữ lô chặng 2).
- `tp_create_torder`, `tp_status_20` (tạo và chuyển trạng thái vận đơn).
- Được gán chủ hàng BTCOM (`wh.storer.user`).

### Quyền của thủ kho kho tổng ("Xuất kho XECA", "In tờ khai" — bước 7)

Thủ kho cần **đủ cả bốn** (kiểm trên bộ giả lập 01/12/2026):

| Cần có | Ở đâu | Thiếu thì màn hình hiện gì |
|---|---|---|
| Quyền xem `integ_xeca_view` | Vai trò Lilog | Không mở được trang "Vận đơn gửi XECA" |
| Quyền **"XECA - Xuất kho, in tờ khai"** (`integ_xeca_ship`) | Vai trò Lilog | Không có nút "Xuất kho XECA", "In tờ khai", "Nhập lại phần chênh", "Gửi lại lô / HSD"; dòng vận đơn chặng 1 đã xác nhận hiện ghi chú *Xuất kho, in tờ khai: cần quyền «XECA - Xuất kho, in tờ khai»*. Gọi thẳng đường dẫn tờ khai: "Access denied!" |
| Được gán **chủ hàng** của vận đơn | Chủ hàng → người dùng (`wh.storer.user`) | Bấm nút: "Bạn không được gán chủ hàng của vận đơn này" |
| Quyền **xuất kho** (`wh_inv_ship`) tại **kho tổng** (kho nguồn của phiếu chuyển kho) | Kho → người dùng kho, vai trò có `wh_inv_ship` | Bấm "Xuất kho XECA": *Bạn không có quyền Xác nhận ship tại kho HN (…) — nhờ quản trị gán tài khoản vào kho này với vai trò có quyền xuất kho*. Không có gì bị trừ tồn |

**Khi nào bấm "Xuất kho XECA":** nút chỉ có ở vận đơn **chặng 1** trong thẻ "Đã xác nhận" (chặng 2 không có nút này — xuất kho chặng 2 do XECA làm ở bước 17). XECA chỉ nhận báo xuất kho khi **tài xế XECA đã nhận việc (bước 6)**, tức là sau khi tài xế đối tác chốt lịch (bước 4) và Vận hành XECA phân công tài xế XECA (bước 5). Tờ khai cấp được khi kho trung chuyển đã khai đủ thông tin bên nhận (tên, mã số thuế / số định danh, điện thoại) trên XECA.

Màn hình tuỳ theo thiết lập **`integ.xeca.require_driver_accepted`** (quản trị bật theo ghi chú phát hành):

| Thiết lập | Chưa có tài xế XECA nhận việc | Tài xế XECA đã nhận việc |
|---|---|---|
| **Bật** (`true`) | Không có nút; cột thao tác hiện **"Chờ tài xế XECA nhận việc"**. Gọi thẳng cũng bị từ chối: *Chờ tài xế XECA nhận việc — …, chưa xuất kho được*. Không có gì bị trừ tồn | Nút **"Xuất kho XECA"**; cột trạng thái có dòng *Tài xế XECA nhận việc <giờ>* |
| **Tắt** (`false`, mặc định) | Nút "Xuất kho XECA" kèm dòng nhắc *Bấm khi tài xế XECA đã nhận việc* — thủ kho tự kiểm trước khi bấm | Như cột bên trái |

**Tài xế XECA đã nhận hàng** (từ "Đang chuyển ra bến" trở đi) mà dòng vận đơn chưa có báo xuất kho có dòng (vd lần báo trước bị XECA từ
chối): **không có nút** "Xuất kho XECA", cột thao tác ghi *Tài xế XECA đã nhận hàng — không xuất kho XECA được nữa* (di chuột xem trạng thái).
Gọi thẳng cũng bị từ chối, tồn kho không đổi (gói 2.1.1). Báo Vận hành XECA kiểm số hàng thực tế đã đi.

### 2a. Bản "luồng đúng tròn" (gói 2.1.2 cùng XECA Kho vận bản tương ứng)

Các điểm dưới đây **thay** phần mô tả ở trên khi đã cài gói 2.1.2:

- **Xuất kho lúc nào:** từ khi đối tác đã xác nhận, không phải chờ tài xế XECA nhận việc. XECA nhận và giữ báo xuất kho cho tới khi tài xế
  nhận hàng. Thiết lập `integ.xeca.require_driver_accepted` để `false`; bật thì chỉ ẩn nút "Xuất kho XECA" trước bước 6.
- **Xuất bằng cách nào cũng được báo:** dùng nút "Xuất kho XECA" hoặc chức năng xuất kho thường của Lilog (một đợt hay nhiều đợt, một lô hay
  nhiều lô). Khi **mọi dòng** của phiếu đã xuất, Lilog tự báo XECA trong ít giây (chậm nhất 5 phút). Xuất một phần thì chưa báo. Tắt bằng
  thiết lập `integ.xeca.auto_ship_report` = `false`.
- **"Gửi lại báo xuất kho":** lập lại lần báo từ các dòng hiện có của phiếu rồi gửi. Dùng khi còn cảnh báo đỏ "XECA chưa nhận báo xuất kho",
  kể cả với phiếu đã nhập vào kho trung chuyển. Không xuất thêm, tồn kho không đổi.
- **Tờ khai:** XECA tự cấp tờ khai điện tử khi nhận báo xuất kho; tài xế nhận hàng được ngay. "In tờ khai" là tuỳ chọn, in đúng tờ khai đã cấp.
- **Nhập kho trung chuyển:** **không nhập tay** phiếu chuyển kho đã gửi XECA — Lilog tự nhập khi đối tác làm bước 12 trên XECA. Phiếu lỡ
  nhập tay: bước 12 không nhập lại, tồn kho không đổi; số XECA khác số đã nhận thì người quản lý tích hợp nhận thông báo nêu từng mặt hàng,
  từng lô, và lịch sử vận đơn ghi lại. (Hiện Lilog chưa chặn được thao tác nhập tay — chờ đội Lilog bổ sung.)
- **XECA báo cảnh báo khi nhận báo xuất kho** (vd nhận theo mã sản phẩm, thiếu cấu hình tờ khai): người quản lý tích hợp nhận thông báo.

**Đã xuất kho trên Lilog, XECA chưa nhận báo xuất kho** (vd bấm "Xuất kho XECA" trước bước 6 khi thiết lập tắt): cột "Xuất kho" hiện cảnh báo đỏ cùng tên này, **lý do** XECA trả (thường là *LOCKED — yêu cầu đang ở trạng thái …*) và nút **"Gửi lại báo xuất kho"**.
- Khi tài xế XECA nhận việc, Lilog **tự gửi lại** báo xuất kho; cảnh báo mất sau ít giây.
- Nếu cảnh báo vẫn còn sau khi tài xế đã nhận việc: bấm "Gửi lại báo xuất kho" (không xuất thêm, tồn kho không đổi), chờ cảnh báo mất rồi "In tờ khai".
- Lý do khác *LOCKED* (vd mạng, XECA lỗi): bấm lại sau ít phút; còn lỗi thì báo quản trị.

---

## 3. Tạo yêu cầu XECA — Chặng 1 (Kho tổng → Kho trung chuyển)

**Đường dẫn:** Vận chuyển → XECA → Tạo yêu cầu XECA

Chặng 1 chuyển hàng từ kho tổng BTCOM (Hà Nội) về kho trung chuyển (Sao Nghệ, Văn Minh…) qua bến xe.

### Các bước thực hiện

1. Vào **Vận chuyển → XECA → Tạo yêu cầu XECA**.
2. Chọn **Chặng 1** (nếu form yêu cầu chọn chặng).
3. Điền thông tin:

| Trường | Mô tả | Ghi chú |
|---|---|---|
| **Chủ hàng** | Chọn trong danh sách chủ hàng được gán | Mặc định BTCOM. Dùng chung cho cả phiếu kho và vận đơn |
| **Kho nguồn** | Kho xuất hàng | Chọn trong các kho người dùng có quyền |
| **Kho trung chuyển đến** | Kho đối tác sẽ nhận hàng | Chọn trong danh sách kho trung chuyển đang hoạt động. Nếu chỉ có 1 kho thì tự chọn |
| **Ngày mong muốn** | Ngày dự kiến giao hàng | |
| **Dòng hàng** | Sản phẩm, đơn vị, số lượng | Hệ thống hiển thị tồn khả dụng tại kho nguồn. Phải có ít nhất 1 dòng |
| **Người nhận** | Tên, số điện thoại | Mặc định từ kho trung chuyển, sửa được. Nhãn hiện *SĐT người nhận (tên kho trung chuyển đã chọn)*; chặng 2 hiện tên điểm VNPOST |
| **Ghi chú** | | Ghi vào phiếu kho và vận đơn |

4. Nhấn **"Tạo và gửi XECA"**.

### Hệ thống tự động xử lý

Khi bấm nút, hệ thống thực hiện **tự động** (BTCOM không cần làm gì thêm):

1. **Kiểm tra:** đủ tồn kho, đủ cấu hình kho trung chuyển, đủ thông tin; **mọi mặt hàng có khối lượng (kg)** trên danh mục sản phẩm — thiếu
   thì báo *<mã> (<tên>): thiếu khối lượng (kg) trên danh mục sản phẩm — …* và không tạo gì (gói 2.1.1; áp dụng cả lệnh chặng 2 tạo từ phiếu
   xuất kho có sẵn). Bổ sung khối lượng ở danh mục sản phẩm rồi tạo lại.
2. **Tạo phiếu kho** loại INTERNAL (chuyển kho nội bộ), Kho tổng HN → Kho trung chuyển.
3. **Tạo vận đơn** với đơn vị vận chuyển = XECA, gắn đúng dòng phiếu.
4. Chuyển vận đơn sang **Sẵn sàng** (READY).
5. **Gửi yêu cầu** sang hệ thống XECA.
6. Chuyển sang trang **Liên kết** của vận đơn, hiển thị mã XECA và trạng thái gửi.

### Kết quả

- Trên Lilog: phiếu kho INTERNAL + vận đơn XECA được tạo.
- Trên XECA: yêu cầu vận chuyển chặng 1 được tạo, mã dạng `KV1-YYMMDD-XXXXX`.

---

## 4. Tạo yêu cầu XECA — Chặng 2 (Kho trung chuyển → Bưu điện)

**Đường dẫn:** Vận chuyển → XECA → Tạo yêu cầu XECA

Chặng 2 giao hàng từ kho trung chuyển đến bưu điện huyện (VNPOST).

### Các bước thực hiện

1. Vào **Vận chuyển → XECA → Tạo yêu cầu XECA**.
2. Chọn **Chặng 2**.
3. Điền thông tin:

| Trường | Mô tả | Ghi chú |
|---|---|---|
| **Chủ hàng** | Chọn trong danh sách chủ hàng được gán | Mặc định BTCOM |
| **Kho trung chuyển xuất** | Kho đối tác xuất hàng | Chọn trong danh sách kho trung chuyển |
| **Điểm VNPOST** | Bưu điện huyện sẽ nhận hàng | Chọn trong danh sách điểm VNPOST (`pos_type = 'vnpost'`). Tên, địa chỉ, SĐT lấy từ thông tin khách hàng |
| **Ngày mong muốn** | | |
| **Dòng hàng** | Sản phẩm, đơn vị, số lượng + **lô** | Hệ thống hiển thị tồn theo lô, hạn dùng. **Hệ thống đề xuất FEFO** (hạn gần trước). BTCOM xem và sửa lô từng dòng trước khi gửi |
| **Người nhận** | Tên, SĐT | Mặc định từ điểm VNPOST, sửa được |
| **Ghi chú** | | |

4. Nhấn **"Tạo và gửi XECA"**.

### Điểm khác biệt so với chặng 1

- **Phiếu kho:** loại SHIP (xuất hàng), không phải INTERNAL.
- **Chọn lô bắt buộc:** mỗi dòng hàng phải chọn lô cụ thể. Hệ thống đề xuất FEFO (hạn dùng gần nhất trước), BTCOM có thể sửa.
- **Giữ lô tự động:** hệ thống tự giữ lô (`hold` + `_allocated`) để đảm bảo không bị xuất cho đơn khác.
- **Tổng lô phải bằng số lượng:** tổng số lượng các lô chọn cho mỗi dòng phải bằng số lượng yêu cầu.
- **Một dòng nhiều lô:** nếu một sản phẩm lấy từ nhiều lô, hệ thống tự tách thành nhiều dòng XECA (mỗi dòng 1 lô).

### 4.1. Kiểm người nhận tại bưu điện, nhập đè (gói 2.0.0)

Phiếu xuất kho XECA in ở bước 17 bắt buộc có đủ **tên bưu điện, địa chỉ, họ tên người nhận, số điện thoại**. Lilog kiểm ngay khi tạo
lệnh giao chặng 2 để không phải sửa sau.

1. Ở **Chặng 2**, chọn một phiếu xuất kho trong bảng **Phiếu xuất kho**.
2. Khối **Người nhận tại bưu điện** hiện ngay dưới bảng phiếu:
   - điểm giao và địa chỉ;
   - họ tên, số điện thoại **theo phiếu / danh mục khách hàng**;
   - hai ô **"Nhập đè cho lệnh này (không sửa danh mục khách hàng)"**: *Họ tên người nhận*, *Số điện thoại người nhận* — luôn hiện;
   - **Sẽ gửi XECA**: họ tên, số điện thoại sẽ dùng.
3. Nếu có lỗi (ô trống, giá trị giữ chỗ như "Không có", "N/A", "0", hoặc số điện thoại sai: phải 9–11 chữ số, không phải một chữ số
   lặp lại như `0000000000`):
   - cả khối **viền đỏ** — đang bật chặn: không tạo được lệnh; **viền vàng** — chưa bật chặn: vẫn tạo được, nhưng XECA sẽ không in được
     phiếu xuất kho tới khi sửa;
   - màn hình **tự cuộn tới khối này**, ô sai được tô đỏ, **con trỏ nằm sẵn ở ô sai đầu tiên**;
   - câu lỗi nói cách xử lý, ví dụ: *"Thiếu Số điện thoại người nhận. Nhập họ tên và số điện thoại ở khối «Người nhận tại bưu điện» ngay
     dưới danh sách phiếu xuất kho (nhập đè cho lệnh này), hoặc sửa danh mục khách hàng."*;
   - lỗi ở **tên bưu điện, địa chỉ** không nhập đè được: câu lỗi hướng dẫn sửa trên phiếu xuất kho hoặc danh mục khách hàng.
4. Nhập đè vào hai ô rồi bấm ra ngoài hoặc nhấn Enter: hệ thống kiểm lại; hợp lệ thì khung lỗi mất, dưới *Sẽ gửi XECA* hiện *"Hợp lệ —
   bấm Tạo và gửi XECA"*. Số điện thoại được phép có dấu cách, dấu chấm, dấu gạch, `+84` — hệ thống tự chuẩn hoá.
   - Giá trị nhập đè **chỉ ghi vào vận đơn**, không sửa danh mục khách hàng. Muốn sửa lâu dài thì sửa danh mục khách hàng.
   - Lịch sử vận đơn ghi dòng *"XECA: nhập đè người nhận khi tạo lệnh giao"* kèm người nhập, giá trị trước và sau.
5. Nhấn **"Tạo và gửi XECA"**. Nếu bị chặn vì người nhận, câu lỗi hiện cạnh nút và màn hình tự đưa về khối nhập đè.

**Cấu hình** (Hệ thống → Cài đặt, nhóm `integ.xeca`):

| Thiết lập | Ý nghĩa | Mặc định |
|---|---|---|
| `integ.xeca.invalid_values` | Các giá trị coi như trống, phân cách bằng dấu `\|`. Giữ giống thiết lập `xeca-khovan.print.invalid_values` bên XECA | `Không có\|Không\|0\|N/A\|-\|.` |
| `integ.xeca.block_invalid_drop` | `true` = không cho tạo lệnh khi người nhận sai; `false` = chỉ cảnh báo | `false` — bật sau khi BTCOM sửa xong danh mục khách hàng |

---

## 5. Theo dõi vận đơn gửi XECA

**Đường dẫn:** Vận chuyển → XECA → Vận đơn gửi XECA

### Danh sách vận đơn XECA — bốn thẻ (gói 2.0.0, YCBS-03 Gói H)

Danh sách chia theo trạng thái phía XECA, mỗi thẻ có số đếm. Mở trang thì vào thẻ **Đã xác nhận**.

| Thẻ | Gồm vận đơn |
|---|---|
| Chờ đối tác xác nhận | XECA đã nhận, đối tác chưa xác nhận (kể cả đơn vừa gửi lại sau khi bị từ chối — có dòng "Lần trước bị từ chối: …") |
| Đối tác từ chối | Đối tác đã từ chối — có lý do và thời điểm từ chối |
| Đã xác nhận | Đối tác đã xác nhận và mọi bước sau đó |
| Chưa gửi / đã huỷ | Vận đơn nháp, gửi lỗi, đã huỷ — không tính vào ba thẻ trên |

Đơn chờ xác nhận và đơn bị từ chối **không** được coi là đang vận chuyển. Bộ lọc chặng / "Đang lỗi gửi" áp trong thẻ đang chọn.

| Cột | Mô tả |
|---|---|
| Vận đơn | Mã vận đơn Lilog (và mã nhóm đơn chặng 1) |
| Chặng | 1 hoặc 2 |
| Phiếu kho | Mã phiếu kho |
| Mã XECA | Mã yêu cầu bên XECA (VD: `KV1-261001-00001`) |
| Trạng thái XECA | Tên trạng thái giống trên XECA (VD "Chờ Sao Nghệ xác nhận", "Sao Nghệ từ chối", "Đã nhập kho Sao Nghệ") |
| Xuất kho | Chặng 1: đã xuất kho XECA lần mấy; cảnh báo "Đã xuất kho trên Lilog, XECA chưa nhận báo xuất kho" (mục 2) |
| Lỗi gần nhất | Lỗi gửi / nhận sự kiện |

Nút **"Gửi lại"** (quyền "XECA - Gửi lại yêu cầu, xử lý lỗi tích hợp") chỉ có khi **lần gửi gần nhất bị lỗi**. Đơn đối tác đã xác nhận thì
không có nút và máy chủ từ chối gửi lại — gửi lại sẽ làm XECA đưa đơn về "Chờ đối tác xác nhận" và gỡ tài xế. Lỗi khi nhận sự kiện của
XECA (vd nhận hàng) do XECA tự gửi lại.

**"Xuất kho XECA", "In tờ khai"** chỉ có ở đơn **đã xác nhận**. Đơn chưa xác nhận bấm (hoặc gọi thẳng) đều bị chặn với thông báo "Đối tác chưa
xác nhận" (đơn bị từ chối: "Đối tác đã từ chối: <lý do>"); tồn kho không đổi.

### Chi tiết đơn hàng (bấm vào dòng vận đơn)

Bấm vào một dòng vận đơn (bất kỳ chỗ nào trừ cột nút) để mở phần chi tiết ngay dưới dòng; bấm lại để đóng. Dùng được ở cả bốn thẻ,
chặng 1 và chặng 2, chỉ để xem — ai mở được trang "Vận đơn gửi XECA" đều xem được.

| Phần | Nội dung |
|---|---|
| Hàng hoá | Mã hàng, tên hàng, đơn vị tính, số lượng (lúc tạo lệnh), khối lượng (kg), **số kiện** (đúng trường "Số kiện" của dòng phiếu, ví dụ 2,08; dòng đã tách khi xuất kho thì cộng các dòng tách); dòng **Tổng** số lượng, khối lượng, số kiện và "Thực giao: n kiện" nếu thủ kho đã nhập. Dòng phiếu chưa có số kiện hiện chữ đỏ "chưa có số kiện" |
| Lô — chặng 2 | Lô, hạn dùng, số **đang giữ** của từng dòng |
| Lô — chặng 1 đã "Xuất kho XECA" | Lô, hạn dùng, số **đã xuất** theo lần báo xuất kho mới nhất (đã trừ phần nhập lại). Chưa xuất kho thì không có cột này |
| Điểm đến — chặng 1 | Kho trung chuyển (đối tác), địa chỉ, người nhận tại bến nếu có |
| Điểm đến — chặng 2 | Bưu điện (mã điểm VNPOST), địa chỉ, người nhận, số điện thoại |

Lịch sử trạng thái và sự kiện xem trên form vận đơn (Vận chuyển → Vận đơn).

### Số kiện (gói 2.1.0, YCBS-03 Gói C)

- **Số kiện lấy từ Lilog:** trường "Số kiện" của dòng phiếu kho (Lilog tự tính từ quy cách đóng gói khi lập phiếu, tự chia khi tách dòng lúc xuất,
  nhập kho). XECA hiện đúng số này ở mọi nơi (web, ứng dụng tài xế, tờ khai, phiếu xuất kho, bảng kê), không tính lại.
- **"Tổng số kiện thực giao"** (khi quản trị bật `integ.xeca.handover_packs_input`): ô cạnh nút "Xuất kho XECA". Thủ kho đếm số kiện thực tế giao
  cho tài xế (số nguyên) và nhập vào đây — **không bắt buộc**. Tài xế đếm theo số này khi nhận hàng (bước 7) và khi bàn giao tại bến (bước 9).
  Để trống: tài xế nhập số từng dòng như hiện nay.
- **Dòng không có số kiện:** mặt hàng chưa khai quy cách đóng gói lúc lập phiếu (khai sau thì phiếu cũ vẫn trống). XECA cảnh báo "Lilog chưa có số kiện".
  Khi quản trị bật `integ.xeca.block_missing_pack`, Lilog **không tạo yêu cầu XECA** có mặt hàng thiếu quy cách (câu báo nêu mã hàng). Danh sách
  mặt hàng thiếu quy cách: bản kê `ban-ke-thieu-quy-cach-<ngày>.csv` (lệnh `xuat-ban-ke.js`, ghi chú phát hành đợt 1 mục G).
- Khi xuất kho một dòng lấy từ nhiều lô, Lilog tách dòng và tính lại số kiện từng dòng tách — tổng có thể lệch dòng gốc 0,01 (đang hỏi đội quản trị
  Lilog). XECA hiện đúng số các dòng tách.
- Số kiện thực nhận ở các bước sau lưu trên XECA, **không gửi về Lilog**; tồn kho Lilog không đổi vì số kiện.

---

## 5a. Tài xế XECA báo thiếu khi nhận hàng ở bước 7 (YCBS-03 Gói J)

Khi tài xế XECA nhập số thực nhận ít hơn số đã xuất (kể cả 0) và chụp ảnh trên ứng dụng, XECA báo sang Lilog. Cách Lilog xử lý tuỳ thiết lập
**`integ.xeca.pickup_shortage_mode`** (quản trị đặt theo ghi chú phát hành):

| Thiết lập | Lilog làm gì | Thủ kho làm gì |
|---|---|---|
| `off` (mặc định) | Ghi lịch sử, báo chuông thủ kho | Tự "Nhập lại phần chênh" như trước |
| `approve` (đợt 1) | Chờ thủ kho duyệt | Bấm **"Duyệt nhập lại"** hoặc **"Không đồng ý"** |
| `auto` | Tự nhập lại ngay | Chỉ in tờ khai mới |

- **Đặt giống** thiết lập `xeca-khovan.lilog.pickup_shortage_events` của XECA Kho vận (cùng `off` / `approve` / `auto`). XECA dựa vào giá trị của
  mình để chọn mốc cảnh báo khi Lilog chưa trả lời (15 phút với `approve`, 5 phút với `auto`); hai bên lệch nhau thì cảnh báo sai mốc hoặc sai lời.
- **`auto`** nhập lại dưới tài khoản dịch vụ (`integ.xeca.service_user`, mặc định `svc-xeca`): phải **gán tài khoản dịch vụ vào kho tổng** của
  phiếu; nếu không, Lilog không nhập lại được và sự kiện báo thiếu hiện lỗi trên màn Vận đơn gửi XECA (mục 11).
- Thứ tự bật và cách quay lui: ghi chú phát hành YCBS-03 đợt 1, mục J.3 và J.5.

**Ở chế độ `approve`:**
1. Chuông Lilog báo "Tài xế báo thiếu khi nhận hàng — vào Vận đơn gửi XECA để Duyệt nhập lại hoặc Không đồng ý". Thẻ **Đã xác nhận** có số
   đỏ **"N chờ duyệt nhập lại"**.
2. Ngay dưới dòng vận đơn có khung đỏ: bảng **mã hàng, tên hàng, lô, đã xuất, tài xế báo, sẽ nhập lại kho tổng**; ảnh tài xế chụp (bấm để
   xem lớn; cần đang đăng nhập web XECA trên cùng trình duyệt).
3. **"Duyệt nhập lại"** (cần quyền «XECA - Xuất kho, in tờ khai», được gán chủ hàng và được gán **kho tổng** của phiếu): Lilog tạo phiếu nhập
   trả `XECA-NL-<vận đơn>-<lần>` vào đúng vị trí, lô, hạn dùng đã xuất, nhập kho ngay, báo XECA số xuất kho mới. XECA huỷ tờ khai cũ — thủ kho
   bấm **"In tờ khai"** để in tờ mới, hai bên ký, **thu hồi 02 liên cũ**. Nhãn "Tài xế báo thiếu, đã nhập lại — in tờ khai mới" mất khi in xong.
4. **"Không đồng ý"** (bắt buộc lý do): không nhập lại; XECA mở khoá cho tài xế, báo tài xế và nhóm XECA, BTCOM. Hai bên đếm lại: đủ hàng thì
   tài xế nhận theo số đã xuất; vẫn thiếu thì tài xế báo thiếu lại.
5. **Tài xế báo không có hàng nào:** duyệt thì nhập lại toàn bộ; Lilog **không** báo xuất kho mới. BTCOM huỷ vận đơn trên Lilog (form vận đơn)
   → XECA huỷ đơn.

**Hàng thực tế NHIỀU hơn số đã xuất:** ứng dụng không cho tài xế nhập vượt số đã xuất ("Chỉ nhận đúng số đã xuất; hàng thừa để lại kho và báo
thủ kho xuất bổ sung trên Lilog nếu cần gửi thêm"). Cần gửi thêm thì thủ kho **xuất bổ sung trên Lilog** cho vận đơn và **in tờ khai mới**; tài xế
**không nhận quá số trên tờ khai**.

**Phần "đang đi đường" còn treo (lỗi có sẵn của Lilog, cả khi nhập lại tay):** sau khi nhập lại, phiếu chuyển kho vẫn ghi phần đó là đã xuất,
đang đi đường. Sau khi kho trung chuyển nhập kho (bước 12), phần này còn treo trên phiếu chuyển kho. Người có quyền nhập kho tại kho trung
chuyển bấm **"Chốt chênh lệch"** trên phiếu chuyển kho, ghi lý do **"Đã nhập lại kho tổng — phiếu NK…"**. Lưu ý: lịch sử phiếu sẽ ghi
"Chốt chênh lệch (hao hụt)" dù không phải hao hụt — đang chờ đội quản trị Lilog trả lời (ghi chú phát hành J.6).

---

## 6. Xử lý khi đối tác từ chối

Khi vận hành đối tác **từ chối** yêu cầu (bước 3 hoặc bước 15):

1. Vận đơn sang thẻ **Đối tác từ chối**, hiện lý do và thời điểm.
2. Lilog ghi lịch sử vận đơn và thông báo người phụ trách kho nguồn.
3. XECA báo ngay nhóm Telegram BTCOM và nhóm XECA (mã yêu cầu, mã vận đơn Lilog, lý do). Quá **02 ngày làm việc** chưa huỷ / gửi lại thì
   nhắc hai nhóm này mỗi ngày làm việc một lần.

### Cách xử lý — ba nút trên dòng vận đơn (quyền "XECA - Tạo yêu cầu", được gán chủ hàng của vận đơn)

| Nút | Làm gì |
|---|---|
| **Huỷ** | Huỷ vận đơn (về Nháp rồi Huỷ), XECA đóng đơn. Lô đang giữ được **nhả** (lệnh khác giữ được). Phiếu do màn "Tạo yêu cầu XECA" tạo thì **huỷ cả phiếu**; lệnh tạo từ phiếu xuất kho có sẵn thì **giữ phiếu** (tạo lệnh giao khác từ phiếu đó được). Lý do huỷ không bắt buộc |
| **Sửa và gửi lại** | Vận đơn về **Nháp**, **giữ lô**, mở form vận đơn để sửa (ngày, ghi chú, người nhận…). Sửa xong quay lại bấm **Thử lại**: chuyển Sẵn sàng và gửi lại XECA; đơn về "Chờ đối tác xác nhận" |
| **Gửi lại không sửa** | Gửi lại nguyên vận đơn (vd đã thống nhất lại qua điện thoại). **Bắt buộc lý do**; lý do ghi vào lịch sử vận đơn và gửi kèm sang XECA |

Mọi thao tác ghi lịch sử vận đơn (người làm, lý do). Nút "Gửi lại" chung không dùng được cho đơn bị từ chối.

**Huỷ bị dừng giữa chừng** (mất mạng, lỗi quyền…): bấm **Huỷ** lần nữa — hệ thống làm tiếp bước còn thiếu, bỏ qua bước đã xong. Vận đơn đã
huỷ mà còn giữ lô hiện ở thẻ "Chưa gửi / đã huỷ" với dòng đỏ "Còn giữ lô — bấm Huỷ để nhả".

---

## 7. Chốt chênh lệch số lượng

Trong quá trình vận chuyển, số lượng thực tế có thể **lệch** so với yêu cầu ở các bước:
- **Bước 7** (tài xế XECA nhận tại kho tổng): nhận thiếu → phần thiếu vẫn ở kho tổng.
- **Bước 9** (tài xế đối tác nhận tại bến): nhận thiếu so với b7.
- **Bước 12** (nhập kho trung chuyển): nhập thiếu so với b9.
- **Bước 18** (giao bưu điện): giao thiếu → tạo phiếu nhập trả phần chênh.

### Khi nào cần chốt

- Sau bước 7 hoặc bước 12, nếu số nhận < số gửi, phần chênh lệch nằm ở trạng thái **đang vận chuyển** trên phiếu kho (SHIPPED nhưng chưa RECEIVED).
- Phiếu kho sẽ **treo ở IN_RECEIVING** cho đến khi BTCOM chốt chênh lệch.
- **Nút "Chốt chênh lệch" trên màn Vận đơn gửi XECA (gói 2.1.1)** chỉ hiện khi đủ ba điều kiện: đơn chặng 1 **đã "Xuất kho XECA"**, XECA
  **đã nhập kho trung chuyển xong** (trạng thái "Đã nhập kho …" trở đi) và phiếu **còn dòng đã xuất chưa nhận**. Trước đó hàng còn trên đường,
  chốt sẽ thành hao hụt sai — máy chủ cũng từ chối, nêu lý do. Lý do chốt bắt buộc.

### Cách chốt

1. Mở vận đơn trên trang **Vận đơn gửi XECA** (hoặc trực tiếp phiếu kho liên quan).
2. Hệ thống hiển thị:
   - **Số phiếu:** số lượng theo phiếu kho ban đầu.
   - **Số XECA báo:** số lượng thực tế mà XECA xác nhận ở mỗi bước.
   - **Chênh lệch:** phần cần chốt.
3. Nhấn **"Chốt chênh lệch"**.
4. Hệ thống xử lý phần thiếu thành **hao hụt**: tách dòng, trạng thái CANCELED, ghi lịch sử.
5. Phiếu kho chuyển về **COMPLETED**.

**Quyền cần có:** `INV_CLOSE_SHORTAGE` (quyền mới). Thao tác được ghi audit log.

---

## 8. Duyệt đề xuất đổi lô

Ở chặng 2, vận hành đối tác có thể **đề xuất đổi lô** khi phát hiện lô hàng có vấn đề (hết hạn, hỏng, thiếu…). Đề xuất được gửi từ XECA về Lilog qua sự kiện `lot_change.proposed`.

### Khi nào nhận được đề xuất

- Sau bước 15 (đối tác xác nhận) hoặc trong quá trình chuẩn bị giao.
- Hệ thống tạo bản ghi đề xuất đổi lô và gửi thông báo cho BTCOM.

### Xem đề xuất

1. Vào trang **Vận đơn gửi XECA**, mở vận đơn có đề xuất đổi lô.
2. Hoặc xem danh sách đề xuất (nếu có mục riêng).
3. Mỗi đề xuất gồm:
   - **Dòng hàng** bị đề xuất đổi.
   - **Lý do** đổi lô (bắt buộc từ phía đối tác).
   - **Lô đề xuất thay thế** (nếu đối tác gợi ý).
   - **Ảnh minh chứng** (bắt buộc).

### Duyệt

1. Nhấn **"Duyệt"** trên đề xuất.
2. Chọn **lô mới** để thay thế (nếu lô đề xuất không phù hợp, chọn lô khác).
3. Hệ thống tự động:
   - **Trả lô cũ** (`release`): bỏ giữ lô đã đặt trước.
   - **Giữ lô mới** (`hold` + `_allocated`).
   - Gửi `transport_request.updated` sang XECA với thông tin lô mới.
4. Trạng thái đề xuất chuyển thành **Đã duyệt** (`approved`).

### Từ chối

1. Nhấn **"Từ chối"**.
2. Nhập lý do.
3. Hệ thống gửi thông tin từ chối sang XECA. Đối tác phải giao theo lô ban đầu.
4. Trạng thái đề xuất chuyển thành **Đã từ chối** (`rejected`).

---

## 9. Quản lý kho trung chuyển

**Đường dẫn:** Vận chuyển → XECA → Kho trung chuyển
**Quyền cần có:** `integ_xeca_manage`

### Kho trung chuyển là gì

Kho trung chuyển (hub) là kho của đối tác (Sao Nghệ, Văn Minh…) dùng làm điểm trung gian giữa kho tổng BTCOM và bưu điện. Mỗi hub gắn với một **kho Lilog** (`wh_warehouse`) và một **vị trí nhận hàng** (`wh_location`).

### Danh sách kho trung chuyển

Màn hình hiển thị các kho trung chuyển đã tạo:

| Cột | Mô tả |
|---|---|
| Kho | Kho Lilog liên kết (ví dụ: Kho Sao Nghệ) |
| Đối tác | Tên đối tác (Sao Nghệ, Văn Minh…) |
| Vị trí nhận hàng | Vị trí trong kho để nhận hàng nhập (ví dụ: SN-01) |
| Trạng thái | Hoạt động / Không hoạt động |

### Tạo kho trung chuyển

1. Nhấn **Tạo mới**.
2. Chọn **Kho** (từ danh sách kho Lilog).
3. Chọn **Vị trí nhận hàng** (vị trí trong kho, dùng khi hệ thống nhập kho tự động ở bước 12).
4. Nhập **Tên đối tác**.
5. Đánh dấu **Hoạt động**.
6. Nhấn **Lưu**.

### Lưu ý

- Mỗi kho Lilog chỉ gắn với **một** kho trung chuyển (duy nhất).
- Chưa có kho trung chuyển nào → màn **Tạo yêu cầu XECA** sẽ báo lỗi.
- Khi gửi yêu cầu sang XECA, hệ thống tự gửi kèm thông tin kho (mã, tên, đối tác, địa chỉ, toạ độ). XECA tự tạo/cập nhật kho tương ứng.
- Kho không hoạt động sẽ không hiển thị khi tạo yêu cầu.

### Xác định chặng tự động

Hệ thống tự xác định chặng dựa trên phiếu kho:
- Phiếu **INTERNAL** có kho đến thuộc hub → **chặng 1**.
- Phiếu **SHIP** có kho xuất thuộc hub → **chặng 2**.

---

## 10. Sự kiện XECA trả về và ảnh hưởng lên tồn kho

Khi XECA thực hiện các bước vận chuyển, sự kiện được gửi về Lilog tự động. **BTCOM không cần thao tác gì** — hệ thống xử lý hoàn toàn tự động:

### Chặng 1

| Sự kiện | Bước | Lilog xử lý tự động |
|---|---|---|
| `accepted` | b3 | Ghi lịch sử vận đơn |
| `rejected` | b3 | Thông báo BTCOM sửa lại (xem mục 6) |
| **`picked_up`** | b7 | **Xuất kho** (`ship`) phiếu chuyển kho theo số thực nhận — **tự chọn lô và vị trí** (xem dưới). Hàng chuyển "đang vận chuyển". Vận đơn → PICKED. Phần thiếu: cảnh báo BTCOM |
| `handed_over` | b9 | Ghi lịch sử (theo dõi chuỗi bàn giao) |
| `handover_refused` | b9 | Cảnh báo khẩn BTCOM, xử lý tay |
| **`stocked_in`** | b12 | **Nhập kho** (`receive`) phiếu chuyển kho tại kho trung chuyển với lô, hạn dùng từ XECA. Vận đơn → COMPLETED. Chênh lệch: hiện ở "Chốt chênh lệch" (mục 7) |

### Xuất kho ở bước 7 — tự chọn lô, vị trí

Phiếu chặng 1 **không cần chọn vị trí xuất** trước. Khi tài xế XECA nhận hàng (b7), Lilog:

1. Lập kế hoạch xuất cho **tất cả dòng trước**, theo **hạn dùng sớm nhất** (rồi ngày nhập) trên **cả kho nguồn**, đúng chủ hàng của phiếu.
2. Hàng nằm ở **nhiều vị trí** thì **gom** đủ số từ các vị trí — mỗi vị trí tách thành một dòng xuất riêng.
3. Dòng đã được người dùng chọn sẵn vị trí xuất và vị trí đó đủ hàng thì xuất đúng vị trí đó.
4. Có dòng **không đủ tồn** ⇒ **không xuất dòng nào** (không còn chuyện phiếu xuất dở một nửa). Lỗi `STOCK_SHORT` ghi rõ: mã sản phẩm, số cần, tồn từng vị trí — xem ở *Vận chuyển → XECA → Vận đơn gửi XECA*. Bổ sung tồn hoặc chọn vị trí xuất trên phiếu; XECA tự gửi lại và lần sau sẽ qua.
5. XECA gửi lại sự kiện (vd sau một lần lỗi) thì chỉ xuất **phần còn thiếu**, không xuất trùng.

### Chặng 2

| Sự kiện | Bước | Lilog xử lý tự động |
|---|---|---|
| `accepted` | b15 | Ghi lịch sử |
| `rejected` | b15 | Thông báo BTCOM sửa lại |
| **`shipped`** | b17 | **Xuất kho** (`ship`) phiếu xuất, đúng lô đã giữ. Vận đơn → PICKED |
| **`delivered`** | b18 | Vận đơn → DELIVERED. Giao thiếu: tạo **phiếu nhập trả** phần chênh vào kho trung chuyển, đúng lô |
| **`returned`** | b18 | Bưu điện từ chối toàn bộ: tạo phiếu **nhập trả toàn bộ**. Vận đơn → DELIVERY_FAILED. Thông báo BTCOM quyết định giao lại hay thu hồi |
| `completed` | b19 | Vận đơn → COMPLETED. Lưu URL ảnh biên bản vào ghi chú vận đơn |
| `lot_change.proposed` | b15 | Tạo đề xuất đổi lô (xem mục 8) |

### Nguyên tắc

- Mọi sự kiện xử lý **idempotent**: gửi trùng không gây tác động kép.
- Sự kiện đến theo **thứ tự** (`seq`). Nếu thiếu sự kiện trước đó, Lilog từ chối và XECA gửi lại.
- **Chặng 1, sau bước 7:** khi phiếu **chưa xuất kho xong** ở b7, Lilog từ chối các sự kiện bàn giao / nhập kho (`NOT_SHIPPED`), và XECA **tạm khoá** các bước 8–12 trên app tài xế (tài xế thấy "Kho BTCOM chưa xuất kho xong"). Xử lý xong lỗi b7 thì mọi thứ tự chạy tiếp — không cần làm lại.
- Tồn kho Lilog luôn phản ánh đúng thực tế: hàng đã xuất kho = hàng đã rời kho vật lý.

---

## 11. Xử lý lỗi và gửi lại

### Gửi XECA thất bại

Khi vận đơn chuyển READY nhưng gửi sang XECA lỗi (mạng, XECA không phản hồi…):

1. Hệ thống **tự thử lại** trong khoảng 24 giờ (cách nhau tăng dần), ghi lỗi lên dòng vận đơn ngay từ lần đầu.
2. Hết lượt: gửi thông báo cho người tạo.
3. Trong lúc có lỗi, dòng vận đơn có nút **"Gửi lại"** (chỉ khi lần gửi gần nhất bị lỗi, không có ở đơn đối tác đã xác nhận — mục 5).
   Cột lỗi ghi cả mã và câu lỗi gốc, ví dụ *(lần 1/11, sẽ tự thử lại) ENOTFOUND | getaddrinfo ENOTFOUND …*; gửi được thì lỗi tự mất.
4. **Vận đơn chưa tới XECA** (lỗi gửi, vd *PAYLOAD_INVALID | Dòng MUOI1: thiếu khối lượng (kg)* với đơn tạo trước gói 2.1.1) nằm ở thẻ
   "Chưa gửi / đã huỷ", có hai cách (gói 2.1.1):
   - sửa nguyên nhân (vd bổ sung khối lượng trên danh mục sản phẩm — dòng nhắc ngay dưới nút) rồi bấm **"Gửi lại"**;
   - bấm **"Huỷ"** (quyền "XECA - Tạo yêu cầu"): huỷ vận đơn, nhả lô, phiếu do màn "Tạo yêu cầu XECA" tạo thì huỷ cả phiếu; XECA không nhận
     gì. Lịch sử vận đơn ghi "XECA: huỷ vận đơn gửi XECA bị lỗi (chưa tới XECA)" kèm lỗi gửi.

### Lỗi nghiệp vụ

| Mã lỗi | Ý nghĩa | Cách xử lý |
|---|---|---|
| `VALIDATION` | Dữ liệu không hợp lệ (thiếu dòng, thiếu kho trung chuyển…) | Sửa dữ liệu, chuyển DRAFT → READY lại |
| `LOCKED` | XECA đã nhận hàng, không sửa/huỷ được | Liên hệ vận hành XECA xử lý |
| `STOCK_SHORT` | Bước 7: kho nguồn không đủ tồn cho ít nhất một dòng (chưa xuất dòng nào) | Xem tồn từng vị trí trong lỗi; bổ sung tồn / chỉnh vị trí xuất trên phiếu. XECA tự gửi lại |
| `NOT_SHIPPED` | Sự kiện sau bước 7 đến khi phiếu chưa xuất kho xong | Xử lý lỗi bước 7 trước; các sự kiện sau tự chạy tiếp |
| `DRIVER_NOT_ACCEPTED` | "Xuất kho XECA" khi tài xế XECA chưa nhận việc (thiết lập `integ.xeca.require_driver_accepted` bật) | Chờ tài xế XECA nhận việc; nút hiện lại tự động |
| `UNKNOWN_ORDER` | XECA gửi sự kiện cho vận đơn Lilog không có | XECA dừng gửi sự kiện đó, báo nhóm vận hành XECA; không cần làm gì trên Lilog |

### Sự kiện nhận từ XECA lỗi

- Sự kiện xử lý lỗi được ghi trong bảng `xeca_event_inbox` với trạng thái `failed` và mã lỗi.
- Lỗi hiện ở trang **Vận đơn gửi XECA** trong cột sự kiện.
- Khi XECA gửi lại sự kiện (retry), hệ thống xử lý tiếp.
- Nếu lỗi kéo dài, liên hệ quản trị viên kiểm tra log và bảng `xeca_event_inbox`.

### Gói tích hợp XECA cài đặt chưa hoàn tất (gói 2.1.0)

Mỗi lần Lilog khởi động, gói chạy các bước cài đặt (menu, hàng đợi, từng thiết lập, kiểm tra cột do migration của gói thêm). Một bước lỗi thì
gói **ghi lại và làm tiếp** — Lilog vẫn chạy bình thường — và:

- **Mọi màn Vận chuyển → XECA** có khung đỏ: "Gói tích hợp XECA cài đặt chưa hoàn tất: bước "…" lỗi. Báo quản trị Lilog." Người có quyền «XECA -
  Gửi lại yêu cầu, xử lý lỗi tích hợp» thấy thêm phiên bản gói, thời điểm và lỗi gốc từng bước.
- Người có quyền đó và tài khoản quản trị nhận **một chuông** (khởi động lại vẫn lỗi y hệt thì không báo lặp).
- Thiết lập `integ.xeca.install_status` ghi trạng thái (gói tự ghi, không sửa tay).

**Người dùng:** báo quản trị Lilog, chụp khung đỏ. Các chức năng XECA khác có thể vẫn dùng được, nhưng chức năng liên quan bước lỗi sẽ lỗi lúc dùng.

**Quản trị Lilog:** đọc lỗi gốc trên khung đỏ (hoặc nhật ký Lilog, tìm `integ-xeca install failed ở bước`). Thường gặp nhất: "thiếu cột … — chưa chạy
migration của gói" → chạy `npm run migrate up` của Lilog. Sửa xong **khởi động lại Lilog**; cài đặt thành công thì khung đỏ tự mất.

### Huỷ yêu cầu

- Huỷ vận đơn (chuyển CANCELLED) **trước khi XECA nhận hàng** → hệ thống gửi `transport_request.cancelled` sang XECA.
- **Sau khi XECA nhận hàng** (bước 7 chặng 1, bước 17 chặng 2): hệ thống trả lỗi `LOCKED`, không huỷ được.

---

## Phụ lục: Chuẩn bị dữ liệu ban đầu

Trước khi dùng module XECA, quản trị viên cần chuẩn bị:

| # | Việc | Nơi thực hiện | Ghi chú |
|---|---|---|---|
| 1 | Tạo **Kho trung chuyển** (ví dụ: Kho Sao Nghệ) trong Lilog | Kho → Danh sách kho | Loại `warehouse`, có địa chỉ và toạ độ |
| 2 | Tạo **vị trí** trong kho trung chuyển (ví dụ: SN-01) | Kho → Vị trí | Bắt buộc cho nhập kho tự động (bước 12) |
| 3 | Tạo đơn vị vận chuyển **XECA** | Vận chuyển → Đơn vị vận chuyển | Provider = `xeca`. Chỉ vận đơn có carrier này mới được gửi XECA |
| 4 | Tạo **kho trung chuyển** (hub) trong module XECA | Vận chuyển → XECA → Kho trung chuyển | Gắn kho ở mục 1 + vị trí ở mục 2, nhập tên đối tác |
| 5 | Tạo tài khoản dịch vụ **`svc-xeca`** | Hệ thống → Người dùng | Quyền: xuất/nhập kho, chuyển trạng thái vận đơn, gán chủ hàng BTCOM. Phải gán vào **mọi kho nguồn và mọi kho trung chuyển** — thiếu kho nào thì xuất/nhập tự động ở kho đó bị từ chối. **Không cấp ALL_WAREHOUSE / ALL_STORER** |
| 6 | Cấu hình **Service Provider** `xeca-khovan` | Hệ thống → Service Providers | `baseUrl`, `username`, `password` (tài khoản `svc-lilog-btcom` trên XECA, chỉ gán vai trò **XECA - Lilog BTCOM**), `webhookToken` (để XECA gửi sự kiện về) |
| 7 | Cấp quyền `integ_xeca_create` cho nhân viên BTCOM | Hệ thống → Vai trò | Thêm vào vai trò hiện có của nhân viên BTCOM |

**Làm nhanh bằng script:** các mục 1–5 và 7 làm được bằng `node modules/integ-xeca/scripts/setup-xeca.js` (mặc định chạy thử, thêm `--apply` mới ghi). Thêm kho trung chuyển của đối tác khác: `--sn-code <mã kho> --sn-location <mã vị trí> --partner "<tên đối tác>"`. Có nhiều kho nguồn: lặp lại `--hn`. **Sau khi thêm kho trung chuyển trên màn, chạy lại script** để gán `svc-xeca` vào kho mới. Chi tiết tham số: README của module integ-xeca.

**Tắt tính năng:** Chưa tạo carrier XECA hoặc chưa có Service Provider → Lilog chạy bình thường, module XECA không ảnh hưởng.

**Rollback khi cần:** Bỏ carrier XECA khỏi vận đơn mới. Đặt provider XECA về `mode = log`. Vận đơn đang chạy xử lý tay theo nhật ký `xeca_event_inbox`.

---

*Tài liệu sinh từ SPEC-lilog-btcom-tich-hop.md và PLAN-lilog-btcom-tich-hop-xeca.md.*

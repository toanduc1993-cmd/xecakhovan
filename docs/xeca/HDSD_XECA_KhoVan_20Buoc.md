# HƯỚNG DẪN SỬ DỤNG — HỆ THỐNG XECA KHO VẬN

## Quy trình 20 bước: BTCOM → Kho trung chuyển → VNPOST

**Phiên bản:** 1.2 · **Ngày:** 22/12/2026

**Mới trong bản 1.2 (bản "luồng đúng tròn" chặng 1):** tờ khai gửi hàng là tờ khai điện tử do XECA tự cấp khi kho tổng xuất kho; kho tổng
được xuất kho trước khi tài xế XECA nhận việc; bước 7 chỉ cần ảnh hàng; bước 12 không nhập đôi khi phiếu đã nhập tay trên Lilog (bước 6, 7,
9, 12 và mục 5.5).

---

## MỤC LỤC

1. [Giới thiệu](#1-giới-thiệu)
2. [Vai trò người dùng](#2-vai-trò-người-dùng)
3. [Chặng 1: Kho tổng BTCOM → Kho trung chuyển (Bước 1–13)](#chặng-1)
4. [Chặng 2: Kho trung chuyển → Bưu điện (Bước 14–20)](#chặng-2)
5. [Quy ước chung](#5-quy-ước-chung)

---

## 1. Giới thiệu

Hệ thống XECA Kho vận quản lý quy trình vận chuyển hàng hóa từ kho tổng BTCOM (Hà Nội) qua kho trung chuyển (Sao Nghệ, Văn Minh…) đến các bưu điện huyện (VNPOST). Quy trình gồm 20 bước, chia thành 2 chặng:

- **Chặng 1 (bước 1–13):** Kho tổng BTCOM → Bến xe → Kho trung chuyển
- **Chặng 2 (bước 14–20):** Kho trung chuyển → Bưu điện huyện

Mỗi bước chuyển trạng thái được ghi nhận đầy đủ: thời điểm, người thực hiện, vị trí, ảnh chụp, số lượng thực tế. Hệ thống tự động thông báo qua **chuông thông báo trên web**, **nhóm Telegram** (nhóm vận hành XECA và nhóm của từng kho trung chuyển) và **thông báo đẩy trên app tài xế** — xem [mục 5.1](#51-thông-báo).

**Mới trong bản 1.1:** mỗi đối tác chỉ thấy đơn của kho mình; bước của tài xế chỉ tài xế được giao mới làm được; chuông thông báo cho vận hành; điền sẵn giờ có mặt ở bước 5; tạo chuyến ngay ở bước 16; các bước sau bước 7 tạm khoá khi kho BTCOM chưa xuất kho xong.

---

## 2. Vai trò người dùng

| Ký hiệu | Vai trò (role trên hệ thống) | Nơi thao tác | Làm các bước |
|---|---|---|---|
| SRC | Lilog BTCOM (`XECA - Lilog BTCOM`) | Hệ thống Lilog | 1, 14 — tạo / sửa / huỷ yêu cầu |
| OPS3 | Vận hành đối tác (`XECA - Vận hành đối tác`) | Web XECA | 3, 12, 15, 16, 17 (in tờ khai), 20 |
| OPSX | Vận hành XECA (`XECA - Vận hành XECA`) | Web XECA | 5 |
| DRV-HN | Tài xế XECA (`XECA - Tài xế XECA`) | App tài xế | 6, 7, 8 |
| DRV-SN | Tài xế đối tác (`XECA - Tài xế đối tác`) | App tài xế | 4, 9, 10, 11, 17 (xuất kho), 18, 19 |
| SYS | Hệ thống | Tự động | 2, 13, thông báo |

**Ai làm được bước nào:**
- Mỗi bước là một **quyền** riêng (vd "b12 · Nhập kho trung chuyển"). Role ở bảng trên là bộ quyền tạo sẵn; quản trị có thể tạo role khác, vd thủ kho chỉ có quyền b12 (xem HDSD quản trị).
- **Bước của tài xế** (4, 6–11, 17–19): ngoài quyền, phải là **tài xế được giao** cho yêu cầu đó — tài xế khác không thấy nút và không bấm thay được.
- **Mỗi đối tác chỉ thấy đơn của kho trung chuyển của mình.** Vận hành và tài xế của Sao Nghệ không thấy, không thao tác được đơn của Văn Minh và ngược lại. Vận hành XECA thấy tất cả.

---

## CHẶNG 1: Kho tổng BTCOM → Kho trung chuyển (Bước 1–13) {#chặng-1}

### Bước 1 — Tạo yêu cầu vận chuyển

- **Ai làm:** Lilog BTCOM (SRC)
- **Ở đâu:** Hệ thống Lilog, menu *Vận chuyển → XECA → Tạo yêu cầu XECA*
- **Trạng thái sau:** `Chờ đối tác xác nhận`

**Cách thực hiện:**

1. Trên Lilog BTCOM, vào menu **Vận chuyển → XECA**.
2. Chọn vận đơn (carrier XECA) ở trạng thái *Sẵn sàng*.
3. Nhấn **Tạo yêu cầu XECA**.
4. Hệ thống tự động gửi thông tin yêu cầu sang XECA gồm:
   - Mã vận đơn, mã phiếu xuất kho
   - Danh sách dòng hàng: mã sản phẩm, tên, đơn vị, số lượng, trọng lượng
   - Điểm lấy hàng (kho tổng BTCOM) và kho trung chuyển đích
   - Ngày mong muốn giao hàng

**Lưu ý:**
- Mỗi yêu cầu gắn với một phiếu xuất kho cụ thể.
- Thông tin kho trung chuyển (hub) là bắt buộc — thiếu sẽ bị từ chối.
- Yêu cầu được gán mã tự động dạng `KV1-YYMMDD-XXXXX`.

---

### Bước 2 — Hệ thống tiếp nhận

- **Ai làm:** Hệ thống (SYS)
- **Tự động:** Có

**Mô tả:**

Hệ thống XECA tự động:
1. Kiểm tra dữ liệu hợp lệ (đủ dòng hàng, số lượng > 0, trọng lượng > 0).
2. Kiểm tra kho trung chuyển tồn tại.
3. Tạo bản ghi yêu cầu vận chuyển chặng 1.
4. Thông báo cho **vận hành đối tác của kho trung chuyển** của đơn:
   - **Chuông thông báo** trên web XECA: "Yêu cầu mới từ BTCOM … Cần: Xác nhận / Từ chối". Bấm vào là mở thẳng chi tiết yêu cầu.
   - **Telegram:** nhóm vận hành XECA và nhóm Telegram của kho trung chuyển (nếu đã cấu hình).
   - Sau **5 phút** mà chưa ai đọc (chưa bấm vào thông báo hoặc chưa mở yêu cầu) và đơn vẫn chờ xác nhận: hệ thống **nhắc lại qua Telegram**, kèm tên người chưa đọc.
   - Không có tài khoản vận hành nào của kho: vận hành XECA nhận cảnh báo trên chuông.

**Nếu lỗi:** Trả mã lỗi `VALIDATION` về Lilog, vận hành BTCOM kiểm tra lại dữ liệu.

---

### Bước 3 — Đối tác xác nhận / từ chối

- **Ai làm:** Vận hành đối tác (OPS3)
- **Ở đâu:** Web XECA, trang *Danh sách yêu cầu*
- **Trạng thái trước:** `Chờ đối tác xác nhận`
- **Trạng thái sau:** `Đối tác đã xác nhận` hoặc `Đối tác từ chối`

**Cách xác nhận:**

1. Mở danh sách yêu cầu, lọc trạng thái *Chờ đối tác xác nhận*.
2. Nhấn vào yêu cầu cần xử lý để xem chi tiết.
3. Kiểm tra thông tin: dòng hàng, số lượng, trọng lượng, ngày mong muốn.
4. **Chọn tài xế** ở ô *Tài xế xác nhận (Sao Nghệ)* — tên trong ngoặc là đối tác của kho (bắt buộc).
   - Chỉ hiện **tài xế thuộc kho trung chuyển của đơn** (quản trị gán ở *Kho trung chuyển → Người thuộc kho*). Không hiện tài xế XECA hay tài xế đối tác khác.
   - Danh sách trống: nhờ quản trị gán tài xế vào kho.
5. Nhấn **Xác nhận**.

**Cách từ chối:**

1. Nhấn **Từ chối**.
2. Nhập **lý do từ chối** (bắt buộc).
3. Nhấn **Gửi**.

**Đổi tài xế đối tác (reassign):**

- Nếu yêu cầu đang ở trạng thái *Đã xác nhận* hoặc *Đã có lịch nhận*, vận hành có thể đổi tài xế đối tác khác.
- Khi đổi tài xế, lịch nhận hàng (nếu đã đặt) sẽ bị xóa — tài xế mới phải đặt lịch lại.

**SLA:**
- Quá 2 giờ làm việc chưa xử lý: nhắc nhở.
- Quá 4 giờ làm việc: cảnh báo XECA.

---

### Bước 4 — Tài xế đối tác đặt lịch nhận hàng tại bến

- **Ai làm:** Tài xế đối tác (DRV-SN) — chính là người được gán ở bước 3
- **Ở đâu:** App tài xế
- **Trạng thái trước:** `Đối tác đã xác nhận`
- **Trạng thái sau:** `Đã có lịch nhận`

**Cách thực hiện:**

1. Mở app tài xế, vào tab *Việc của tôi*.
2. Nhấn vào yêu cầu có trạng thái *Đối tác đã xác nhận*.
3. Chọn **ngày giờ nhận hàng tại bến xe**.
4. Nhấn **Xác nhận lịch**.

**Điều kiện:**
- Chỉ cần chọn ngày giờ nhận. Ô chọn ngày cho chọn từ 7 ngày trước tới 60 ngày sau, gợi ý sẵn ngày mong muốn của đơn.
- Không còn điều kiện "sau hiện tại ít nhất 4 giờ"; lệch ngày mong muốn không bắt ghi lý do (có thể ghi nếu muốn). Thay đổi từ 20/12/2026.

**Sau khi chốt:** tin Telegram và chuông thông báo gửi vận hành XECA (việc kế tiếp: phân công tài xế XECA) ghi rõ **"Nhận tại bến: 09:00 16/10/2026"**.

**SLA:** Quá 2 giờ chưa đặt lịch → nhắc tài xế và vận hành đối tác.

---

### Bước 5 — Vận hành XECA phân công tài xế XECA

- **Ai làm:** Vận hành XECA (OPSX)
- **Ở đâu:** Web XECA
- **Trạng thái trước:** `Đã có lịch nhận`
- **Trạng thái sau:** `Đã phân công tài xế XECA`

**Cách thực hiện:**

1. Mở chi tiết yêu cầu đang ở trạng thái *Đã có lịch nhận*.
2. Chọn **tài xế XECA** sẽ lấy hàng tại kho BTCOM.
   - Chỉ hiện tài xế XECA. Người thuộc kho trung chuyển của đối tác **không** hiện ở đây, kể cả khi được gán nhầm role tài xế XECA.
3. **Giờ tài xế XECA có mặt tại bến xe** được **điền sẵn** = giờ đối tác chốt ở bước 4 **trừ 30 phút**.
   - Dưới ô có dòng "Đối tác chốt nhận tại bến lúc …. Có mặt trước: **30 phút · 45 phút · 60 phút**" — bấm để đổi nhanh, hoặc sửa tay.
   - Giờ điền sẵn chỉ là gợi ý. Từ 20/12/2026 hệ thống không còn bắt giờ có mặt sớm hơn giờ nhận 30 phút, cũng không bắt phân công trước giờ nhận 30 phút.
4. Nhấn **Phân công**.

**Sau khi phân công:** tài xế XECA nhận thông báo đẩy "Cần làm: Nhận việc — Nhận tại bến: 09:00 16/10/2026 · Tài xế XECA có mặt tại bến: 08:30 16/10/2026"; tin Telegram cũng ghi hai mốc giờ này.

---

### Bước 6 — Tài xế XECA nhận / từ chối việc

- **Ai làm:** Tài xế XECA (DRV-HN)
- **Ở đâu:** App tài xế
- **Trạng thái trước:** `Đã phân công tài xế XECA`
- **Trạng thái sau:** `Tài xế XECA đã nhận việc` hoặc quay lại `Đã có lịch nhận`

**Chỉ tài xế XECA được phân công ở bước 5** mới thấy nút và làm được bước 6–8 của yêu cầu này. Tài xế khác (kể cả tài xế đối tác của cùng đơn) bấm sẽ báo *"Bạn không phải người được giao việc này"*.

**Cách nhận việc:**

1. Tài xế nhận thông báo đẩy trên app (kèm giờ nhận tại bến và giờ có mặt).
2. Mở chi tiết yêu cầu.
3. Nhấn **Nhận việc**.

**Cách từ chối:**

1. Nhấn **Từ chối**.
2. Nhập **lý do** (bắt buộc).
3. Yêu cầu quay về trạng thái *Đã có lịch nhận*, vận hành XECA phân công tài xế khác.

**Kho tổng BTCOM xuất kho lúc nào:** bất kỳ lúc nào từ khi đối tác đã xác nhận (bước 3) tới trước khi tài xế XECA nhận hàng (bước 7) — không
phải chờ tài xế nhận việc. Thủ kho xuất phiếu chuyển kho trên Lilog (nút "Xuất kho XECA" hoặc chức năng xuất kho thường); khi phiếu xuất đủ
mọi dòng, Lilog tự báo XECA. XECA lưu số đã xuất theo từng lô và **tự cấp tờ khai gửi hàng điện tử**.

---

### Bước 7 — Tài xế XECA nhận hàng tại kho BTCOM

- **Ai làm:** Tài xế XECA (DRV-HN)
- **Ở đâu:** App tài xế, tại kho tổng BTCOM
- **Trạng thái trước:** `Tài xế XECA đã nhận việc`
- **Trạng thái sau:** `Đang chuyển ra bến`

**Điều kiện:** kho tổng BTCOM đã xuất phiếu chuyển kho trên Lilog và XECA đã nhận báo xuất kho. Chưa có thì app báo *"Kho tổng BTCOM chưa
xuất phiếu chuyển kho trên Lilog — chờ thủ kho xuất kho rồi nhận hàng"*. Tờ khai gửi hàng điện tử đã được XECA tự cấp, app hiện
**"Tờ khai điện tử số …"** — tài xế **không phải chờ thủ kho in**.

**Cách thực hiện:**

1. Đến kho tổng BTCOM theo lịch.
2. Mở chi tiết yêu cầu trên app.
3. Nhấn **Nhận hàng**.
4. Kiểm đếm, nhập **số thực nhận từng dòng (theo lô)**. Số thực nhận phải **bằng số kho đã xuất** ở mọi dòng.
5. Chụp ảnh lô hàng đã lên xe (**bắt buộc ít nhất 1 ảnh hàng**). Ảnh tờ khai giấy là tuỳ chọn.
6. Nhấn **Xác nhận nhận hàng**.

**Số thực nhận khác số đã xuất:** không xác nhận được. Nhấn **Báo chênh lệch** (kèm ảnh) để thủ kho điều chỉnh trên Lilog; Lilog báo số
mới, XECA huỷ tờ khai cũ và cấp tờ khai mới, khi đó nhận hàng theo số mới.

**Lưu ý quan trọng:**
- Từ bước này trở đi, Lilog BTCOM **không thể sửa hoặc huỷ** yêu cầu nữa (khoá sửa nguồn).
- Không còn xác nhận bằng PIN / OTP / chữ ký của thủ kho; xác nhận nhận hàng trên app là bằng chứng đã bàn giao tờ khai.
- App bản 1.1.0 và 1.1.1 vẫn đòi một ảnh ở ô **"Ảnh tờ khai đã ký"**: chụp một ảnh bất kỳ của lô hàng vào ô đó là đi tiếp được. Từ bản
  1.1.2 ô này không bắt buộc.

---

### Bước 8 — Tài xế XECA yêu cầu bàn giao tại bến xe

- **Ai làm:** Tài xế XECA (DRV-HN)
- **Ở đâu:** App tài xế, tại bến xe (điểm bàn giao)
- **Trạng thái trước:** `Đang chuyển ra bến`
- **Trạng thái sau:** `Chờ đối tác nhận tại bến`

**Cách thực hiện:**

1. Di chuyển đến điểm bàn giao tại bến xe.
2. Mở chi tiết yêu cầu trên app.
3. Nhấn **Yêu cầu bàn giao**.
4. Hệ thống kiểm tra vị trí GPS:
   - Phải nằm trong **bán kính cho phép** quanh điểm bàn giao (mặc định 500m).
   - Nếu ngoài bán kính: phải ghi **lý do**.
5. Hệ thống sinh **mã bàn giao 6 số** — hiển thị trên app để đọc cho tài xế đối tác.

**Chế độ ngoại tuyến:**
- App có thể tự sinh mã bàn giao khi không có mạng.
- Thao tác được lưu vào hàng đợi, tự gửi khi có mạng.

**SLA:** Quá 30 phút ở trạng thái *Chờ đối tác nhận tại bến* → cảnh báo.

---

### Bước 9 — Tài xế đối tác nhận hàng tại bến / từ chối

- **Ai làm:** Tài xế đối tác (DRV-SN)
- **Ở đâu:** App tài xế, tại bến xe
- **Trạng thái trước:** `Chờ đối tác nhận tại bến`
- **Trạng thái sau:** `Đối tác đã nhận tại bến` hoặc `Từ chối nhận tại bến`

**Cách nhận hàng:**

1. Nhận thông báo đẩy trên app.
2. Mở chi tiết yêu cầu.
3. (Tùy chọn) Nhập **mã bàn giao 6 số** từ tài xế XECA để xác minh.
4. Kiểm tra và nhập **số lượng thực nhận từng dòng**.
   - Lệch so với số bước 7: phải ghi lý do + chụp ảnh.
   - Số nhận **không được vượt** số đã nhận ở bước 7.
5. (Tùy chọn) Nhập **biển số xe khách**.
6. Nhấn **Xác nhận nhận hàng**.

**Kết quả:**
- Tờ khai gửi hàng hóa điện tử đã có từ lúc kho tổng xuất kho (xem bước 6, 7 và mục 5.5) — bước 9 không sinh tờ khai mới. Số nhận lệch số bước 7 thì hệ thống lập **biên bản chênh lệch điện tử**, tài xế XECA xác nhận trên app.

**Cách từ chối:**

1. Nhấn **Từ chối nhận**.
2. Nhập **lý do** (bắt buộc).
3. Chụp ảnh (bắt buộc ít nhất 1 ảnh).

**Hai bên cùng ngoại tuyến:**
- Nếu tài xế XECA chưa gửi được bước 8, bước 9 sẽ trả lỗi `WAITING_COUNTERPART`.
- App tự động giữ và gửi lại khi bước 8 lên.

---

### Bước 10 — Tài xế đối tác bắt đầu vận chuyển về kho

- **Ai làm:** Tài xế đối tác (DRV-SN)
- **Ở đâu:** App tài xế
- **Trạng thái trước:** `Đối tác đã nhận tại bến`
- **Trạng thái sau:** `Đang về kho trung chuyển`

**Cách thực hiện:**

1. Sau khi nhận hàng xong, nhấn **Bắt đầu vận chuyển**.
2. Hệ thống ghi nhận thời điểm xe xuất phát.

**SLA:** Quá 18 giờ (giờ thực) ở trạng thái *Đang về kho trung chuyển* → cảnh báo.

---

### Bước 11 — Tài xế đối tác đến kho trung chuyển

- **Ai làm:** Tài xế đối tác (DRV-SN)
- **Ở đâu:** App tài xế, tại kho trung chuyển
- **Trạng thái trước:** `Đang về kho trung chuyển`
- **Trạng thái sau:** `Chờ nhập kho`

**Cách thực hiện:**

1. Di chuyển đến kho trung chuyển.
2. Nhấn **Đã đến kho**.
3. Hệ thống kiểm tra vị trí GPS:
   - Phải nằm trong **bán kính cho phép** quanh kho trung chuyển.
   - Nếu ngoài bán kính: phải ghi **lý do**.

---

### Bước 12 — Vận hành đối tác nhập kho

- **Ai làm:** Vận hành đối tác (OPS3)
- **Ở đâu:** Web XECA
- **Trạng thái trước:** `Chờ nhập kho`
- **Trạng thái sau:** `Đã nhập kho trung chuyển`

**Cách thực hiện:**

1. Mở chi tiết yêu cầu trên web.
2. Nhấn **Nhập kho**.
3. Nhập **số lượng thực nhận từng dòng**:
   - Không được vượt số đã nhận ở bước 9.
   - Lệch thì phải ghi lý do + chụp ảnh.
4. Nhập **số lô** và **hạn dùng** cho từng dòng (bắt buộc).
5. Nhấn **Xác nhận nhập kho**.

**Lưu ý:**
- Sự kiện `stocked_in` được gửi về Lilog BTCOM; Lilog **tự nhập kho** phiếu chuyển kho vào kho trung chuyển theo đúng số này.
- **Không nhập tay phiếu chuyển kho trên Lilog** — mọi lần nhập kho trung chuyển làm ở bước 12 trên XECA. Nếu phiếu lỡ đã được nhập tay
  trên Lilog: bước 12 vẫn làm bình thường để đóng đơn và tính cước; Lilog không nhập lần hai, tồn kho không đổi; số khác nhau thì người quản
  lý tích hợp bên BTCOM nhận thông báo để đối chiếu.

---

### Bước 13 — Hệ thống thông báo và đóng yêu cầu chặng 1

- **Ai làm:** Hệ thống (SYS)
- **Tự động:** Có

**Mô tả:**

Trong cùng giao dịch với bước 12:
1. Hệ thống ghi nhận mốc bước 13.
2. Gửi thông báo Telegram cho nhóm vận hành.
3. Gửi sự kiện `stocked_in` về Lilog BTCOM.
4. Đóng yêu cầu chặng 1.

---

## CHẶNG 2: Kho trung chuyển → Bưu điện huyện (Bước 14–20) {#chặng-2}

### Bước 14 — Lilog BTCOM tạo yêu cầu giao bưu điện

- **Ai làm:** Lilog BTCOM (SRC)
- **Ở đâu:** Hệ thống Lilog, menu *Vận chuyển → XECA → Tạo yêu cầu XECA*
- **Trạng thái sau:** `Chờ đối tác xác nhận`

**Cách thực hiện:**

1. Trên Lilog, tạo yêu cầu chặng 2 với vận đơn đã có hàng trong kho trung chuyển.
2. Thông tin bao gồm:
   - Danh sách dòng hàng kèm **số lô** và **hạn dùng** (bắt buộc cho chặng 2).
   - Bưu điện đích (tên, địa chỉ).
3. Hệ thống gửi yêu cầu sang XECA, gán mã dạng `KV2-YYMMDD-XXXXX`.

---

### Bước 15 — Đối tác xác nhận / từ chối

- **Ai làm:** Vận hành đối tác (OPS3)
- **Ở đâu:** Web XECA
- **Trạng thái trước:** `Chờ đối tác xác nhận`
- **Trạng thái sau:** `Đối tác đã xác nhận` hoặc `Đối tác từ chối`

**Cách thực hiện:** Tương tự bước 3, nhưng không cần chọn tài xế ở bước này.

**Đề xuất đổi lô:**

Nếu hàng trong kho cần đổi lô (hàng hết hạn, lô hỏng…):
1. Nhấn **Đề xuất đổi lô**.
2. Chọn dòng hàng cần đổi.
3. Nhập **lý do** cho từng dòng (bắt buộc).
4. (Tùy chọn) Gợi ý lô thay thế.
5. Chụp ảnh minh chứng (bắt buộc).
6. Nhấn **Gửi đề xuất**.

Đề xuất được gửi về Lilog BTCOM. BTCOM xem xét và cập nhật lô mới rồi gửi lại.

**SLA:** Tương tự bước 3 (2 giờ nhắc, 4 giờ cảnh báo).

---

### Bước 16 — Vận hành đối tác gán chuyến giao

- **Ai làm:** Vận hành đối tác (OPS3)
- **Ở đâu:** Web XECA
- **Trạng thái trước:** `Đối tác đã xác nhận`
- **Trạng thái sau:** `Đã gán tài xế giao`

**Cách thực hiện:**

1. Mở chi tiết yêu cầu, nhấn **Gán vào chuyến giao**.
2. Chọn chuyến ở ô *Chuyến giao (nháp)* — chỉ hiện chuyến nháp **cùng kho trung chuyển** với yêu cầu, kèm tên tài xế.
3. Chưa có chuyến phù hợp: form **"Tạo chuyến mới"** tự mở ngay bên dưới (hoặc bấm *+ Tạo chuyến mới*):
   - Ngày giao (mặc định ngày yêu cầu), tài xế chuyến (chỉ tài xế đối tác của kho; kho có một tài xế thì tự chọn), ghi chú hướng tuyến.
   - Bấm **Tạo chuyến** — chuyến vừa tạo được chọn sẵn.
4. Nhấn **Xác nhận**. Tổng trọng lượng sau khi thêm **không được vượt tải** xe.

Cũng có thể tạo chuyến ở menu *Chuyến giao bưu điện* (chọn kho trung chuyển, ngày giao, tài xế, xe, tải trọng). Yêu cầu chỉ gắn được vào chuyến **cùng kho**.

**Bỏ gán chuyến:** Nhấn *Bỏ gán chuyến* để đưa yêu cầu về trạng thái *Đã xác nhận*.

---

### Bước 17 — In phiếu giao và tài xế đối tác xuất kho

- **Ai làm:** Vận hành đối tác (OPS3) in phiếu; Tài xế đối tác (DRV-SN) xuất kho
- **Ở đâu:** Web XECA (in phiếu) + App tài xế (xuất kho)
- **Trạng thái trước:** `Đã gán tài xế giao`
- **Trạng thái sau:** `Đã xuất kho – đang giao`

**Vận hành in phiếu:**

1. Mở chi tiết yêu cầu (hoặc chuyến).
2. Nhấn **In phiếu giao**. Hệ thống ghi nhận thời điểm in.
3. In và giao phiếu cho tài xế.

**Tài xế xuất kho:**

1. Tài xế **của chuyến** nhận thông báo trên app (chỉ tài xế của chuyến làm được bước 17–19).
2. Mở chi tiết yêu cầu.
3. Kiểm tra dòng hàng và nhập **số lượng xuất** từng dòng.
   - Phải xuất **đúng số lượng** lệnh. Nếu lệch, vận hành phải gửi *Đề xuất đổi lô / báo thiếu* (bước 15) trước.
4. Nhấn **Xuất kho**.

**Điều kiện:** Phiếu phải được in trước khi tài xế xuất kho (vận hành phải nhấn *In phiếu* trước).

**Lưu ý:** Từ bước này, Lilog BTCOM không thể sửa hoặc huỷ yêu cầu chặng 2 (khoá sửa nguồn).

---

### Bước 18 — Tài xế đối tác giao hàng tại bưu điện

- **Ai làm:** Tài xế đối tác (DRV-SN)
- **Ở đâu:** App tài xế, tại bưu điện huyện
- **Trạng thái trước:** `Đã xuất kho – đang giao`
- **Trạng thái sau:** `Đã giao – chờ biên bản` hoặc `Trả về kho`

**Cách thực hiện:**

1. Di chuyển đến bưu điện.
2. Mở chi tiết yêu cầu trên app.
3. Nhấn **Giao hàng**.
4. Nhập **số lượng thực giao** từng dòng.
   - Không được vượt số đã xuất kho (bước 17).
5. Nhập **tên người nhận VNPOST** (bắt buộc).
6. Hệ thống ghi nhận **toạ độ GPS** tại bưu điện (bắt buộc).
7. Nhấn **Xác nhận giao hàng**.

**Trường hợp đặc biệt:**
- **Bưu điện từ chối toàn bộ** (tổng giao = 0): yêu cầu tự động chuyển sang trạng thái *Trả về kho* thay vì *Đã giao*.

---

### Bước 19 — Tài xế đối tác hoàn tất biên bản

- **Ai làm:** Tài xế đối tác (DRV-SN)
- **Ở đâu:** App tài xế
- **Trạng thái trước:** `Đã giao – chờ biên bản`
- **Trạng thái sau:** `Hoàn tất`

**Cách thực hiện:**

1. Mở chi tiết yêu cầu đang *Đã giao – chờ biên bản*.
2. Chụp và đính kèm ảnh:
   - **Ảnh biên bản / phiếu giao đã ký** (bắt buộc, loại `receipt`).
   - **Ảnh hàng tại điểm giao** (bắt buộc, loại `goods`).
3. Nhấn **Hoàn tất**.

---

### Bước 20 — Vận hành đối tác lưu trữ biên bản

- **Ai làm:** Vận hành đối tác (OPS3)
- **Ở đâu:** Web XECA
- **Trạng thái trước:** `Hoàn tất`
- **Trạng thái sau:** `Đã lưu biên bản`

**Cách thực hiện:**

1. Mở chi tiết yêu cầu đang ở trạng thái *Hoàn tất*.
2. Kiểm tra ảnh biên bản và ảnh hàng do tài xế chụp.
3. Nhấn **Lưu biên bản** để đóng yêu cầu chặng 2.

**SLA:** Quá 2 ngày ở trạng thái *Hoàn tất* chưa lưu → cảnh báo XECA.

---

## 5. Quy ước chung

### 5.1. Thông báo

| Kênh | Ai nhận | Khi nào |
|---|---|---|
| **Chuông thông báo** (góc phải web XECA) | Vận hành có quyền làm việc kế tiếp **và** thuộc kho của đơn (vận hành XECA: mọi kho) | Có việc của vận hành: xác nhận (b3, b15), phân công tài xế XECA (b5), nhập kho (b12), gắn chuyến (b16), in tờ khai (b17), lưu trữ (b20). Bấm vào mở chi tiết yêu cầu |
| **Telegram** | Nhóm vận hành XECA **và** nhóm Telegram của kho trung chuyển của đơn | Mỗi lần chuyển bước. Tin ghi mã yêu cầu, bước, trạng thái, **đối tác · kho**, người thực hiện; bước 4–5 ghi thêm giờ nhận tại bến / giờ có mặt |
| **Thông báo đẩy (app)** | Tài xế **được giao** việc kế tiếp | Có việc cần làm; nhận việc / nhận hàng (tài xế XECA) kèm giờ nhận tại bến và giờ có mặt |

**Nhắc lại:**
- Vận hành chưa đọc thông báo sau **5 phút** (đơn vẫn chờ việc đó): nhắc một lần qua Telegram, kèm tên người chưa đọc. Mở chi tiết yêu cầu cũng tính là đã đọc.
- Tài xế chưa xem việc sau 5 phút → đẩy lại; sau 15 phút → báo người dự phòng qua Telegram.

### 5.2. Ngoại tuyến

- App tài xế hỗ trợ thao tác ngoại tuyến: thao tác được lưu vào hàng đợi nội bộ và tự gửi khi có mạng.
- Thời gian thao tác lấy theo đồng hồ máy (`client_time`), hệ thống đánh dấu `late_sync` nếu nhận muộn.

### 5.3. Huỷ yêu cầu

- Lilog BTCOM có thể huỷ yêu cầu ở bất kỳ trạng thái nào **trước bước khoá sửa**:
  - Chặng 1: trước bước 7 (nhận hàng).
  - Chặng 2: trước bước 17 (xuất kho).
- Sau khoá sửa, hệ thống trả lỗi `409 LOCKED`.

### 5.4. Cập nhật từ nguồn

- Lilog BTCOM có thể cập nhật thông tin yêu cầu (đổi dòng hàng, số lượng…) nếu chưa bị khoá sửa.
- Nếu yêu cầu đang ở trạng thái *Đối tác từ chối*, cập nhật sẽ đưa lại về *Chờ đối tác xác nhận*.

### 5.5. Tờ khai gửi hàng hóa

- Tờ khai là **tờ khai điện tử**: XECA tự cấp ngay khi nhận báo xuất kho của Lilog (kho tổng xuất đủ phiếu chuyển kho), không cần ai bấm in.
- Lilog báo xuất kho lần sau (thủ kho điều chỉnh số, nhập lại phần chênh): XECA huỷ tờ khai cũ, cấp tờ mới (số có hậu tố -A, -B…).
- **In giấy là tuỳ chọn:** nút **In tờ khai** (trên Lilog và web XECA) in đúng tờ khai đã cấp.
- Thiếu thông tin bên gửi / bên nhận / đơn vị vận tải: tờ khai vẫn được cấp để hàng đi được, Vận hành XECA nhận cảnh báo; muốn **in** thì
  phải bổ sung đủ cấu hình trước.
- Mã bàn giao 6 số ở bước 8 – 9 dẫn xuất từ số tờ khai.
- Mẫu tờ khai sửa được tại Cài đặt hệ thống → Mẫu In.
- Thông tin ba bên trên tờ khai lấy từ cấu hình kho trung chuyển (menu *Kho trung chuyển*).

### 5.6. Giờ làm việc (SLA)

Giờ làm việc: **07:00 – 19:00** (múi giờ Asia/Ho_Chi_Minh). Các mốc SLA chỉ tính trong giờ làm việc (trừ `transit_18h` tính giờ thực).

### 5.7. Ai thấy gì

- **Vận hành đối tác, tài xế đối tác** (đã được gán vào kho trung chuyển): chỉ thấy yêu cầu, chuyến, tài xế **của kho mình**. Mở yêu cầu của kho khác báo *Không tìm thấy*.
- **Vận hành XECA:** thấy mọi kho, mọi đối tác.
- **Tài xế:** tab *Việc của tôi* chỉ có việc được giao cho mình; chỉ bấm được bước của chính mình.
- **Mã bàn giao bước 8** chỉ hiện cho tài xế XECA và vận hành XECA — tài xế đối tác phải hỏi tài xế XECA.

### 5.8. Sơ đồ trạng thái tóm tắt

**Chặng 1:**
```
[Tạo] → Chờ xác nhận → Đã xác nhận → Đã có lịch nhận
  → Đã phân công TX XECA → TX XECA đã nhận việc
  → Đang chuyển ra bến → Chờ đối tác nhận tại bến
  → Đối tác đã nhận → Đang về kho → Chờ nhập kho
  → Đã nhập kho (đóng)
```

**Chặng 2:**
```
[Tạo] → Chờ xác nhận → Đã xác nhận → Đã gán chuyến
  → Đã xuất kho → Đã giao → Hoàn tất → Đã lưu biên bản
```

---

*Tài liệu này được sinh từ SPEC-xeca-khovan-v1.md và mã nguồn state machine.*

# HƯỚNG DẪN SỬ DỤNG — HỆ THỐNG XECA KHO VẬN

## Quy trình 20 bước: BTCOM → Kho trung chuyển → VNPOST

**Phiên bản:** 1.0 · **Ngày:** 07/10/2026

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

Mỗi bước chuyển trạng thái được ghi nhận đầy đủ: thời điểm, người thực hiện, vị trí, ảnh chụp, số lượng thực tế. Hệ thống tự động thông báo qua Telegram và đẩy thông báo về app tài xế.

---

## 2. Vai trò người dùng

| Ký hiệu | Vai trò | Nơi thao tác | Mô tả |
|---|---|---|---|
| SRC | Lilog BTCOM | Hệ thống Lilog | Tạo yêu cầu vận chuyển, huỷ yêu cầu |
| OPS3 | Vận hành đối tác | Web XECA | Xác nhận, phân công, kiểm soát kho trung chuyển |
| OPSX | Vận hành XECA | Web XECA | Phân công tài xế XECA |
| DRV-HN | Tài xế XECA | App tài xế | Nhận hàng tại kho BTCOM, chuyển ra bến xe |
| DRV-SN | Tài xế đối tác | App tài xế | Nhận hàng tại bến xe, chuyển về kho trung chuyển, giao bưu điện |
| SYS | Hệ thống | Tự động | Xử lý tự động, thông báo |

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
4. Gửi thông báo đến nhóm Telegram vận hành.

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
4. **Chọn tài xế đối tác** sẽ nhận hàng tại bến xe (bắt buộc).
   - Chỉ tài xế có role *XECA - Tài xế đối tác* mới hiển thị.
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
- Giờ nhận phải **sau thời điểm hiện tại ít nhất 4 giờ**.
- Nếu ngày nhận lệch quá 1 ngày so với ngày mong muốn, phải ghi lý do.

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
   - Chỉ tài xế có role *XECA - Tài xế XECA* mới hiển thị.
3. Nhập **giờ tài xế XECA có mặt tại bến xe**.
   - Giờ này phải **sớm hơn giờ tài xế đối tác nhận ít nhất 30 phút**.
4. Nhấn **Phân công**.

---

### Bước 6 — Tài xế XECA nhận / từ chối việc

- **Ai làm:** Tài xế XECA (DRV-HN)
- **Ở đâu:** App tài xế
- **Trạng thái trước:** `Đã phân công tài xế XECA`
- **Trạng thái sau:** `Tài xế XECA đã nhận việc` hoặc quay lại `Đã có lịch nhận`

**Cách nhận việc:**

1. Tài xế nhận thông báo đẩy trên app.
2. Mở chi tiết yêu cầu.
3. Nhấn **Nhận việc**.

**Cách từ chối:**

1. Nhấn **Từ chối**.
2. Nhập **lý do** (bắt buộc).
3. Yêu cầu quay về trạng thái *Đã có lịch nhận*, vận hành XECA phân công tài xế khác.

---

### Bước 7 — Tài xế XECA nhận hàng tại kho BTCOM

- **Ai làm:** Tài xế XECA (DRV-HN)
- **Ở đâu:** App tài xế, tại kho tổng BTCOM
- **Trạng thái trước:** `Tài xế XECA đã nhận việc`
- **Trạng thái sau:** `Đang chuyển ra bến`

**Cách thực hiện:**

1. Đến kho tổng BTCOM theo lịch.
2. Mở chi tiết yêu cầu trên app.
3. Nhấn **Nhận hàng**.
4. Kiểm tra và nhập **số lượng thực tế từng dòng hàng**.
   - Nếu số lượng lệch so với yêu cầu, phải ghi **lý do** cho dòng bị lệch.
5. Chụp ảnh lô hàng đã lên xe (**bắt buộc ít nhất 1 ảnh**).
6. **Xác nhận của thủ kho BTCOM** (bắt buộc):
   - Chọn phương thức: PIN, OTP, hoặc chữ ký.
   - Nhập tên thủ kho BTCOM xác nhận.
7. Nhấn **Xác nhận nhận hàng**.

**Lưu ý quan trọng:**
- Từ bước này trở đi, Lilog BTCOM **không thể sửa hoặc huỷ** yêu cầu nữa (khoá sửa nguồn).
- Mọi dòng hàng phải được xác nhận số lượng.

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
5. (Tùy chọn) Nhập **biển số xe khách** cho tờ khai gửi hàng.
6. Nhấn **Xác nhận nhận hàng**.

**Kết quả:**
- Hệ thống tự động sinh **Tờ khai gửi hàng hóa điện tử** (theo Luật Đường bộ 2024) gồm: số tờ khai, ba bên (người gửi BTCOM, người nhận, đơn vị vận tải), biển số xe, tuyến, dòng hàng theo số thực nhận.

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

**Lưu ý:** Sự kiện `stocked_in` được gửi về Lilog BTCOM để ghi nhận kho BTCOM nhận hàng (phiếu nhập kho tại Lilog).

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

1. Tạo **chuyến giao** (nếu chưa có):
   - Vào menu *Chuyến giao bưu điện*, nhấn **Tạo chuyến**.
   - Chọn ngày giao, tài xế (chỉ *Tài xế đối tác*), xe, tải trọng tối đa.
2. Mở chi tiết yêu cầu, nhấn **Gán chuyến**.
3. Chọn chuyến phù hợp:
   - Chuyến phải ở trạng thái *Nháp* (`draft`).
   - Tổng trọng lượng sau khi thêm **không được vượt tải** xe.
4. Nhấn **Xác nhận**.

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

1. Tài xế nhận thông báo trên app.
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

- **Telegram:** Mỗi lần chuyển trạng thái, hệ thống gửi tin nhắn vào nhóm Telegram vận hành (mã yêu cầu, bước, trạng thái, người thực hiện).
- **Thông báo đẩy (FCM):** Tài xế có việc cần làm tiếp sẽ nhận thông báo trên app.
- **Nhắc lại:** Nếu tài xế chưa xem sau 5 phút → gửi lại. Sau 15 phút → báo người dự phòng qua Telegram.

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

- Tờ khai điện tử được tự động sinh khi bước 9 thành công.
- Nút **In tờ khai** trên web chỉ hiện khi đã có tờ khai (sau bước 9).
- Mẫu tờ khai sửa được tại Cài đặt hệ thống → Mẫu In.
- Thông tin ba bên trên tờ khai lấy từ cấu hình kho trung chuyển (menu *Kho trung chuyển*).

### 5.6. Giờ làm việc (SLA)

Giờ làm việc: **07:00 – 19:00** (múi giờ Asia/Ho_Chi_Minh). Các mốc SLA chỉ tính trong giờ làm việc (trừ `transit_18h` tính giờ thực).

### 5.7. Sơ đồ trạng thái tóm tắt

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

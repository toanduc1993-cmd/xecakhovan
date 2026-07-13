% HƯỚNG DẪN SỬ DỤNG — TẠO & QUẢN LÝ TUYẾN ĐI
% Module "Quản lý đi tuyến" (DMS)
% Dành cho người dùng nghiệp vụ — không cần kiến thức kỹ thuật

---

## GIỚI THIỆU NHANH

Tài liệu này hướng dẫn bạn 4 việc chính trên hệ thống:

1. **Tạo tuyến** — lập một tuyến đi bán hàng (ví dụ: "Tuyến Cầu Giấy — Thứ 2,4,6").
2. **Quản lý tuyến** — tìm, xem chi tiết, sửa, sao chép, khóa/mở tuyến.
3. **Thêm điểm bán vào tuyến** — gắn các cửa hàng/khách hàng vào tuyến, đặt tần suất & thứ tự ghé thăm.
4. **Gán tuyến cho nhân viên kinh doanh (NVKD)** — phân công ai đi tuyến nào.

> **Hình dung đơn giản:** Một **tuyến** giống như một "lịch trình đi bán". Bạn bỏ các **điểm bán** (cửa hàng) vào tuyến đó, rồi **giao tuyến** cho một nhân viên. Nhân viên dùng App điện thoại để đi theo tuyến và ghé từng điểm bán.

---

## CHUẨN BỊ TRƯỚC KHI BẮT ĐẦU

1. **Đăng nhập** vào hệ thống quản trị bằng tài khoản của bạn (trên trình duyệt máy tính).
2. Vào menu **"Quản lý đi tuyến"**.
3. Bạn cần có **quyền xem/sửa tuyến**. Nếu không thấy menu hoặc bị báo "không có quyền", hãy liên hệ quản trị viên để được cấp quyền.

**Các menu con bạn sẽ dùng** (nằm trong nhóm **"Cài đặt"** của module Quản lý đi tuyến):

| Menu | Dùng để |
|---|---|
| **Tuyến viếng thăm** | Tạo & quản lý tuyến (Phần 1, 2) |
| **Điểm bán trong tuyến** | Thêm điểm bán vào tuyến (Phần 3) |
| **Phân công nhân sự** | Gán tuyến cho NVKD (Phần 4) |
| **Quản lý điểm bán** | Kho danh sách cửa hàng/khách hàng (tham khảo) |

---

## PHẦN 1 — TẠO MỘT TUYẾN MỚI

**Bước 1.** Vào menu **Quản lý đi tuyến → Cài đặt → Tuyến viếng thăm**.

**Bước 2.** Bấm nút **"Tạo tuyến"** (nút màu xanh, góc trên bên trái). Một cửa sổ nhập thông tin sẽ hiện ra.

**Bước 3.** Điền thông tin tuyến:

| Ô nhập | Bắt buộc | Hướng dẫn điền |
|---|---|---|
| **Mã tuyến** | ✅ | Mã ngắn gọn, không trùng. Ví dụ: `CG-246`. **Lưu ý: không sửa được mã sau khi tạo.** |
| **Tên tuyến** | ✅ | Tên dễ hiểu. Ví dụ: `Cầu Giấy — Thứ 2,4,6`. |
| **Địa bàn** | nên có | Khu vực đi tuyến. Ví dụ: `Quận Cầu Giấy`. |
| **Vùng/Nhóm** | tùy chọn | Phân nhóm để dễ lọc. Ví dụ: `Miền Bắc` hoặc `Nhóm A`. |
| **Không giới hạn (đi tuyến mọi ngày)** | tùy chọn | Tích vào nếu tuyến này **đi bất kỳ ngày nào** (không cố định thứ). |
| **Ngày đi tuyến (thứ)** | ✅ (nếu không chọn "Không giới hạn") | Tích các thứ trong tuần tuyến sẽ chạy: **T2, T3, T4, T5, T6, T7, CN**. Ví dụ tuyến Thứ 2,4,6 → tích **T2, T4, T6**. |
| **Ngày bắt đầu** | nên có | Ngày tuyến bắt đầu áp dụng. |
| **Đang dùng** | ✅ | Để **tích** thì tuyến hoạt động. Bỏ tích = tuyến bị khóa (xem Phần 2). |

> **Mẹo:** Nếu tích **"Không giới hạn"**, các ô chọn thứ sẽ bị mờ đi (không cần chọn) — vì tuyến chạy mọi ngày.

**Bước 4.** Bấm **"Lưu lại"**. Tuyến mới sẽ xuất hiện trong danh sách.

✅ **Xong!** Bạn vừa tạo một tuyến rỗng (chưa có điểm bán). Tiếp theo hãy sang **Phần 3** để thêm điểm bán.

---

## PHẦN 2 — QUẢN LÝ TUYẾN

Tại màn **Tuyến viếng thăm**, danh sách tuyến hiển thị dạng bảng với các cột:
**Mã · Tên tuyến · Địa bàn · Vùng/Nhóm · Ngày bắt đầu · NV phụ trách · Số điểm bán · Trạng thái · Thao tác.**

- Cạnh tên tuyến có nhãn nhỏ: **"Không giới hạn"** (màu vàng) hoặc các thứ chạy tuyến như **T2, T4, T6**.
- Cột **Trạng thái**: **"Đang dùng"** (xanh) hoặc **"Đã khóa"** (xám).

### 2.1. Tìm một tuyến
Gõ **mã / tên / địa bàn** vào ô tìm kiếm ở trên cùng, rồi bấm **"Tìm"** (hoặc nhấn Enter).

### 2.2. Xem chi tiết tuyến (cửa sổ 4 thẻ)
**Bấm vào mã hoặc tên tuyến** → mở cửa sổ chi tiết gồm 4 thẻ (tab):

1. **Thông tin chung** — toàn bộ thông tin tuyến (mã, tên, địa bàn, ngày chạy, nhân viên, tổng số khách hàng…).
2. **Khách hàng** — danh sách điểm bán trong tuyến, kèm **thứ tự ghé** và lịch các tuần **W1–W4** (tuần nào trong tháng sẽ ghé).
3. **Bản đồ** — vẽ lộ trình tuyến trên bản đồ (xem mục 2.5).
4. **Lịch sử KH** — lịch sử **thêm/bớt** điểm bán của tuyến; có thể lọc theo ngày, tìm theo mã/tên và **Xuất Excel**.

> Trong cửa sổ chi tiết, bấm **"Sửa"** để chỉnh nhanh thông tin tuyến.

### 2.3. Sửa tuyến
Mở chi tiết tuyến → bấm **"Sửa"** (hoặc mở lại cửa sổ nhập như khi tạo), chỉnh thông tin → **"Lưu lại"**.
*(Riêng **Mã tuyến** không sửa được.)*

### 2.4. Khóa / Mở lại tuyến
- **Khóa tuyến** (ngừng dùng): Sửa tuyến → **bỏ tích "Đang dùng"** → Lưu. Trạng thái chuyển thành **"Đã khóa"**.
- **Mở lại**: Sửa tuyến → **tích "Đang dùng"** → Lưu.

### 2.5. Sao chép tuyến
Khi muốn tạo tuyến mới **giống một tuyến có sẵn** (cùng danh sách điểm bán):
1. Ở cột **Thao tác**, bấm **"Sao chép"** trên dòng tuyến mẫu.
2. Nhập **mã tuyến mới** khi được hỏi → bấm OK.
3. Hệ thống tạo tuyến mới sao chép từ tuyến gốc. Bạn chỉ cần chỉnh lại tên/ngày chạy cho phù hợp.

### 2.6. Xem lộ trình trên bản đồ (thẻ "Bản đồ")
- Bản đồ vẽ đường đi nối các điểm bán theo **thứ tự ghé**.
  - **"Bám đường"** (xanh): lộ trình đi theo đường thật + hiển thị **tổng quãng đường (km)** và **thời gian (phút)**.
  - **"Nối thẳng"** (cam, đứt nét): khi chưa tính được đường thật.
- Bấm **"Xem thứ tự tối ưu"** để hệ thống **gợi ý** thứ tự ghé ngắn nhất (chỉ **xem trước**, chưa lưu).
  - Nếu thấy hợp lý, bấm **"Lưu thứ tự này"** để cập nhật thứ tự ghé cho tuyến.
  - Hoặc bấm **"Quay lại thứ tự hiện tại"** để giữ nguyên.
- Điểm bán **chưa có tọa độ** sẽ được ghi chú và **không vẽ** lên lộ trình.

---

## PHẦN 3 — THÊM ĐIỂM BÁN VÀO TUYẾN

Có 2 cách: **thêm từng điểm** (thủ công) hoặc **nhập hàng loạt bằng Excel**.

**Bước 1.** Vào menu **Quản lý đi tuyến → Cài đặt → Điểm bán trong tuyến**.

**Bước 2.** Ở ô **"Tuyến:"** phía trên, chọn **tuyến** bạn muốn thêm điểm bán vào. Danh sách bên dưới sẽ lọc theo tuyến đó.

> Bạn cũng có thể vào nhanh từ Phần 2: ở danh sách tuyến, bấm **"Xem điểm bán"** trên dòng tuyến — màn này sẽ tự lọc đúng tuyến.

### 3.1. Thêm từng điểm bán (thủ công)

**Bước 3.** Bấm nút **"Thêm điểm bán"** (màu xanh). Cửa sổ nhập hiện ra.

**Bước 4.** Điền thông tin:

| Ô nhập | Hướng dẫn điền |
|---|---|
| **Tuyến** | Đã chọn sẵn theo tuyến đang lọc. Kiểm tra lại cho đúng. |
| **Điểm bán** | Gõ tên/mã cửa hàng để **tìm và chọn** từ danh sách khách hàng có sẵn. |
| **Tần suất (F1/F2/F4/F8)** | Số lần ghé trong tháng — xem bảng giải thích bên dưới. |
| **Thứ trong tuần** | Nhập số thứ sẽ ghé điểm này, ví dụ `2,4` (Thứ Hai, Thứ Tư). **Để trống hoặc gõ `0` = mọi ngày của tuyến.** |
| **Thứ tự** | Thứ tự ghé trên tuyến (số nhỏ ghé trước). Ví dụ điểm đầu = `1`, điểm kế = `2`… |

**Giải thích Tần suất (số lần ghé mỗi tháng):**

| Tần suất | Số lần/tháng | Ý nghĩa (tuần ghé trong tháng) |
|---|---|---|
| **F1** | 1 lần | Ghé **tuần 1** (W1) |
| **F2** | 2 lần | Ghé **tuần 1 và tuần 3** (W1, W3 — cách tuần) |
| **F4** | 4 lần | Ghé **cả 4 tuần** (mỗi tuần 1 lần) |
| **F8** | 8 lần | Ghé **mỗi tuần** (≈ 2 lần/tuần) |

> Cột **W1–W4** trong thẻ "Khách hàng" (Phần 2.2) chính là 4 tuần trong tháng — dấu ✓ nghĩa là tuần đó có ghé điểm này.

**Bước 5.** Bấm **"Lưu lại"**. Điểm bán xuất hiện trong danh sách của tuyến.

**Lặp lại** Bước 3–5 cho từng điểm bán cần thêm.

### 3.2. Nhập hàng loạt bằng Excel

Khi cần thêm **nhiều điểm bán** cùng lúc:

1. **Chọn tuyến đích** ở ô "Tuyến:" trước (bắt buộc — nếu chưa chọn, hệ thống sẽ báo lỗi khi nhập).
2. Bấm **"Xuất Excel"** để tải file mẫu/danh sách hiện tại làm khuôn.
3. Điền danh sách điểm bán vào file Excel theo đúng các cột.
4. Bấm **"Nhập Excel"**, chọn file vừa điền. Hệ thống sẽ thêm các điểm bán vào tuyến đã chọn.
5. Kiểm tra lại danh sách sau khi nhập.

### 3.3. Sửa / kiểm tra điểm bán trong tuyến
- Bảng hiển thị các cột: **Tuyến · Điểm bán · Tên điểm bán · Tần suất · Thứ trong tuần · Thứ tự.**
- **Bấm vào một dòng** để mở cửa sổ chỉnh sửa (đổi tần suất, thứ trong tuần, thứ tự…), rồi **"Lưu lại"**.

---

## PHẦN 4 — GÁN TUYẾN CHO NHÂN VIÊN KINH DOANH

**Bước 1.** Vào menu **Quản lý đi tuyến → Cài đặt → Phân công nhân sự**.

**Bước 2.** Bấm nút **"Gán nhân sự"** (màu xanh). Cửa sổ nhập hiện ra.

**Bước 3.** Điền thông tin phân công:

| Ô nhập | Hướng dẫn điền |
|---|---|
| **Tuyến** | Chọn tuyến cần giao. |
| **Nhân viên** | Gõ tên nhân viên để **tìm và chọn**. |
| **Ca** | Ca làm việc (nếu có). Ví dụ: `Sáng`, `Chiều`. Có thể để trống. |
| **Từ ngày** | Ngày bắt đầu nhân viên phụ trách tuyến này. |
| **Đến ngày** | Ngày kết thúc (để trống nếu phụ trách lâu dài). |

**Bước 4.** Bấm **"Lưu lại"**. Phân công xuất hiện trong bảng (Tuyến · Nhân viên · Tên nhân viên · Ca · Từ ngày · Đến ngày).

> Sau khi gán xong, ở màn **Tuyến viếng thăm**, cột **"NV phụ trách"** của tuyến sẽ hiển thị tên nhân viên. Nhân viên mở **App đi tuyến** trên điện thoại sẽ thấy tuyến được giao và đi theo.

### Sửa / đổi người phụ trách
Bấm vào dòng phân công trong bảng → chỉnh thông tin (đổi nhân viên, đổi ngày, đổi ca) → **"Lưu lại"**.

---

## QUY TRÌNH ĐẦY ĐỦ (TÓM TẮT 4 BƯỚC)

1. **Tạo tuyến** (Tuyến viếng thăm → Tạo tuyến) → đặt mã, tên, ngày chạy.
2. **Thêm điểm bán** (Điểm bán trong tuyến → chọn tuyến → Thêm điểm bán) → đặt tần suất & thứ tự.
3. **Gán nhân viên** (Phân công nhân sự → Gán nhân sự) → chọn tuyến + nhân viên + ngày.
4. **Kiểm tra**: mở chi tiết tuyến (thẻ Khách hàng & Bản đồ) để xác nhận điểm bán và lộ trình.

---

## XỬ LÝ SỰ CỐ THƯỜNG GẶP

| Tình huống | Cách xử lý |
|---|---|
| **Không tìm thấy điểm bán khi thêm vào tuyến** | Điểm bán phải tồn tại trong **Quản lý điểm bán** trước. Nếu chưa có, tạo khách hàng/điểm bán mới rồi quay lại thêm. |
| **Không tìm thấy nhân viên khi gán** | Gõ đúng tên; nếu vẫn không thấy, có thể tài khoản nhân viên chưa được tạo — liên hệ quản trị viên. |
| **Nhập Excel báo lỗi "Chọn tuyến đích trước khi nhập"** | Bạn chưa chọn tuyến ở ô "Tuyến:". Chọn tuyến rồi nhập lại. |
| **Bản đồ báo "Nối thẳng" / không vẽ đường** | Một số điểm bán chưa có tọa độ, hoặc dịch vụ bản đồ chưa sẵn sàng. Bổ sung tọa độ cho điểm bán hoặc liên hệ kỹ thuật. |
| **Không sửa được Mã tuyến** | Đúng thiết kế — mã cố định sau khi tạo. Nếu cần mã khác, dùng "Sao chép" sang tuyến mã mới. |
| **Đã khóa tuyến nhưng vẫn muốn dùng lại** | Sửa tuyến → tích lại "Đang dùng" → Lưu. |
| **Tạo tuyến báo trùng mã** | Mã tuyến phải duy nhất. Đặt mã khác chưa dùng. |

---

*Tài liệu hướng dẫn sử dụng — Module Quản lý đi tuyến (DMS).*

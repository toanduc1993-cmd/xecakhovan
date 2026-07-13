# Hướng dẫn gán KPI cho Nhân viên kinh doanh (NVKD)

> Tài liệu dành cho người dùng nghiệp vụ (không cần biết kỹ thuật).
> Mục tiêu: làm theo từng bước để **gán chỉ tiêu KPI cho 1 nhân viên kinh doanh trong 1 tháng** và kiểm tra kết quả.
>
> *Ảnh minh hoạ trong tài liệu là màn hình thật, chụp từ hệ thống với ví dụ gán KPI "Doanh thu" cho nhân viên "Giám sát bán hàng" kỳ tháng 06/2026.*

---

## 1. Trước khi bắt đầu cần có gì?

| Điều kiện | Giải thích |
|---|---|
| **Tài khoản có quyền quản lý KPI** | Chỉ người có quyền quản lý mới thấy các nút **"+ Thêm KPI"**, **"Lưu"**, **"Xoá"**. Nếu tài khoản chỉ có quyền xem, bạn vẫn vào được màn hình nhưng **không sửa được** (các nút sẽ bị ẩn/khoá). |
| **Đã có "Loại KPI" trong danh mục** | Khi gán KPI bạn phải chọn 1 loại KPI (vd: Doanh thu, Số khách hàng mua lại…). Hệ thống đã tạo sẵn vài loại mẫu; nếu chưa đủ, xem **Mục 3** để tự thêm. |
| **Biết nhân viên và tháng cần gán** | Ví dụ: gán cho nhân viên "Trần Duy Vũ", kỳ "Tháng 06/2026". |

---

## 2. Vào đúng menu

1. Đăng nhập vào trang quản trị.
2. Trên thanh menu, mở nhóm **"KPI Nhân viên kinh doanh"**.
3. Nhóm này có 5 mục con — bạn sẽ dùng chủ yếu 2 mục:
   - **Danh mục loại KPI** — nơi khai báo các loại chỉ tiêu (làm 1 lần, dùng lại nhiều lần).
   - **Gán KPI cho NVKD** — nơi gán chỉ tiêu cho từng nhân viên theo tháng. **Đây là màn hình chính của hướng dẫn này.**

> Các mục còn lại: *Tổng hợp KPI đã gán* (xem lại toàn bộ), *Nhập thực đạt* (nhập số thực tế cuối kỳ), *Kết quả KPI* (xem điểm/xếp loại).

---

## 3. (Nếu cần) Tạo "Loại KPI" trước — màn **Danh mục loại KPI**

Bỏ qua mục này nếu loại KPI bạn cần đã có sẵn trong danh sách.

1. Vào **KPI Nhân viên kinh doanh → Danh mục loại KPI**.
2. Bấm nút **"Thêm loại KPI"** (góc trên).
3. Điền các ô trong cửa sổ hiện ra:
   - **Mã loại KPI** *(bắt buộc)* — viết liền không dấu, vd `REVENUE_TOTAL`.
   - **Tên** *(bắt buộc)* — vd `Doanh thu`.
   - **Nhóm chỉ số** — chọn nhóm (Khách hàng / Doanh thu / Sản phẩm / Nhóm sản phẩm).
   - **Đối tượng đo, Phép tổng hợp** — chọn cho đúng bản chất (vd Doanh thu + Tổng).
   - **Đơn vị tính** — vd `VNĐ`, `combo`, `%`.
   - **Nguồn thực đạt** — để **"Nhập tay"** (mặc định). Tùy chọn "Tự động" dành cho giai đoạn sau.
   - **Cách đánh giá mặc định** — chọn Đạt/Không đạt, % + xếp loại, hoặc Cả hai.
   - **Thang xếp loại mặc định** — có thể để trống (dùng thang chuẩn chung).
   - **Đang dùng** — để được tích (✓) thì loại KPI mới hiện ra khi gán.
4. Bấm **"Lưu lại"**. Loại KPI mới xuất hiện trong bảng danh mục.

![Màn Danh mục loại KPI — danh sách các loại KPI đang dùng](kpi-img/01_danh_muc_loai_kpi.png)

---

## 4. Gán KPI cho nhân viên — màn **Gán KPI cho NVKD** (các bước chính)

### Bước 4.1 — Chọn nhân viên và kỳ
1. Vào **KPI Nhân viên kinh doanh → Gán KPI cho NVKD**.

![Màn Gán KPI cho NVKD khi mới mở (chưa chọn nhân viên)](kpi-img/02_gan_kpi_trong.png)

2. Ở ô **"Chọn NVKD…"** (góc trên): gõ tên nhân viên rồi chọn từ danh sách gợi ý hiện ra.

![Gõ tên rồi chọn nhân viên từ danh sách gợi ý](kpi-img/03_chon_nvkd.png)

3. Ở ô **"Kỳ"**: chọn **tháng/năm** cần gán (vd 06/2026).
4. Bấm **"Tải KPI đã gán"**.
   - Nếu nhân viên này **chưa có KPI** cho tháng đó, hệ thống báo: *"Kỳ … chưa gán KPI nào… Bấm + Thêm KPI"*.
   - Nếu **đã có**, danh sách KPI đã gán sẽ hiện ra để bạn xem/sửa.

### Bước 4.2 — Thêm 1 KPI
1. Bấm **"+ Thêm KPI"** (góc trên bên phải). Một **khối KPI** mới hiện ra.

![Khối KPI mới sau khi bấm "+ Thêm KPI"](kpi-img/04_them_kpi_moi.png)

2. Điền thông tin trong khối:
   - **Loại KPI** *(bắt buộc)* — chọn từ danh mục (vd "Doanh thu").
   - **Chỉ tiêu** *(bắt buộc)* — nhập con số mục tiêu cần đạt (vd `100000000`). Đơn vị hiện ngay cạnh nhãn (vd "(VNĐ)"); bên dưới có dòng hiển thị số đã định dạng cho dễ đọc.
   - **Trọng số** — độ quan trọng của KPI này (mặc định `1`). KPI quan trọng hơn để số lớn hơn.
   - **Cách đánh giá** — để **"Theo loại KPI"** nếu muốn dùng theo mặc định của loại; hoặc chọn riêng (Đạt/Không đạt, % + xếp loại, Cả hai).
   - **Logic đạt** — khi có nhiều điều kiện: chọn **"Đạt TẤT CẢ điều kiện"** (phải thỏa hết) hoặc **"Đạt 1 trong các điều kiện"** (chỉ cần 1 cái).
   - **Thang xếp loại** — tùy chọn; để trống là dùng thang chuẩn.

### Bước 4.3 — (Tùy chọn) Thêm "Điều kiện đạt"
Phần này để định nghĩa rõ "thế nào là đạt". Có thể bỏ qua nếu chỉ cần so chỉ tiêu đơn giản.

1. Bấm **"+ Thêm điều kiện"**.
2. Chọn **Kiểu**:
   - **So sánh ngưỡng** — chọn **Toán tử** (≥, >, =, ≤, hoặc "trong khoảng") và nhập **Ngưỡng**. Nếu chọn "trong khoảng" thì nhập thêm ô **"Đến (cận trên)"**.
   - **Công thức** — nhập **Biểu thức** (vd `DS_COMBO / actual * 100`). Bấm **"▶ Chạy thử"** để hệ thống liệt kê các biến, bạn nhập giá trị giả rồi bấm **"Tính"** để xem ra **ĐẠT** hay **KHÔNG đạt**.
3. Đặt **Tên điều kiện** cho dễ hiểu (vd "Sàn doanh số combo").
4. Muốn bỏ 1 điều kiện: bấm dấu **×** ở cuối dòng điều kiện đó.

![Khối KPI đã điền đầy đủ: Loại KPI, Chỉ tiêu và một điều kiện đạt](kpi-img/05_dien_chi_tieu.png)

### Bước 4.4 — Lưu lại
1. Trong khối KPI, bấm **"Lưu KPI"** (lần đầu) hoặc **"Lưu thay đổi"** (khi sửa).
2. Thành công sẽ có thông báo màu xanh và danh sách tự tải lại. Mỗi KPI đã lưu sẽ có mã **#gán …** bên cạnh tên.

![Lưu thành công — có thông báo "Thành công!" và KPI hiện mã #gán](kpi-img/06_luu_thanh_cong.png)

> Có thể lặp lại **Bước 4.2 → 4.4** để gán nhiều KPI cho cùng 1 nhân viên trong 1 tháng.

---

## 5. Sửa hoặc xoá KPI đã gán

- **Sửa:** chọn lại nhân viên + kỳ → **"Tải KPI đã gán"** → chỉnh trong khối → bấm **"Lưu thay đổi"**.
- **Xoá:** bấm **"Xoá"** ở góc khối KPI. Hệ thống hỏi xác nhận; khi xoá thì **các điều kiện và số thực đạt kèm theo cũng bị xoá**.

---

## 6. Kiểm tra kết quả gán (đối chiếu)

1. Vào **KPI Nhân viên kinh doanh → Tổng hợp KPI đã gán**.
2. Xem lại toàn bộ KPI vừa gán có hiện đúng nhân viên, đúng kỳ, đúng chỉ tiêu không.
3. (Cuối kỳ) Dùng **Nhập thực đạt** để nhập số thực tế, rồi xem **Kết quả KPI** để biết điểm/xếp loại.

![Màn Tổng hợp KPI đã gán — đối chiếu lại KPI vừa tạo](kpi-img/07_tong_hop.png)

---

## 7. Lỗi thường gặp & cách xử lý

| Hiện tượng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| Không thấy nút **"+ Thêm KPI" / "Lưu" / "Xoá"** | Tài khoản chỉ có quyền **xem** | Dùng tài khoản có quyền **quản lý KPI** |
| Nút **"Tải KPI đã gán" / "+ Thêm KPI"** bị mờ (bấm không được) | Chưa chọn **nhân viên** hoặc chưa chọn **kỳ** | Chọn đủ cả NVKD và tháng |
| Lưu báo lỗi **thiếu chỉ tiêu / thiếu loại KPI** | Bỏ trống ô bắt buộc | Điền **Loại KPI** và **Chỉ tiêu** |
| Lưu báo **"thiếu ngưỡng so sánh"** | Thêm điều kiện kiểu "So sánh ngưỡng" nhưng chưa nhập Ngưỡng | Nhập **Ngưỡng** (và **cận trên** nếu chọn "trong khoảng") |
| Lưu báo lỗi **công thức** | Biểu thức viết sai | Bấm **"▶ Chạy thử"** sửa cho hết lỗi rồi lưu lại |
| Danh sách chọn **Loại KPI** trống | Chưa có loại KPI đang dùng | Vào **Danh mục loại KPI** thêm loại và tích **"Đang dùng"** (xem Mục 3) |

---

## 8. Tóm tắt nhanh (checklist test)

- [ ] Vào **KPI Nhân viên kinh doanh → Gán KPI cho NVKD**
- [ ] Chọn **NVKD** + **Kỳ (tháng)** → **Tải KPI đã gán**
- [ ] **+ Thêm KPI** → chọn **Loại KPI** + nhập **Chỉ tiêu** (bắt buộc)
- [ ] (tùy chọn) đặt **Trọng số / Cách đánh giá / Logic đạt / Điều kiện đạt**
- [ ] Bấm **Lưu KPI** → thấy thông báo xanh + mã **#gán**
- [ ] Đối chiếu ở **Tổng hợp KPI đã gán**

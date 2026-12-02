# Đặc tả YCBS-03 – Gói C: Số kiện và đối chiếu kiện khi bàn giao (YC3-04)

| Mục | Nội dung |
|---|---|
| Căn cứ | Tài liệu yêu cầu `XECA_YCBS-03_PhanXECATuPhatTrien_v1.2.md` mục 5 (và mục 7.5, mục 12 số 3); quyết định mặc định của người quản lý dự án ngày 01/12/2026 (đợt 2) |
| Kho mã | `xecakhovan` (máy chủ, web), `integ-XECA` (gói 2.1.0), `App-drive` (ứng dụng 1.2.0) — nhánh `feature/ycbs03-goi-c-so-kien` tách từ `dot-2/ycbs03` |
| Tình trạng | Làm lại theo quyết định của Ban sản phẩm 01/12/2026 lần 2 (mục 0): số kiện lấy từ Lilog. Chờ bấm thử nghiệm thu |

## 0. Quyết định của Ban sản phẩm (01/12/2026, lần 2): SỐ KIỆN LẤY TỪ LILOG, XECA KHÔNG TỰ TÍNH — thay thế cách tự tính ở mục 2

Số kiện từng dòng = `wh_inventory_line.qty_box` của Lilog; bỏ hàm tự tính, kiện gom lẻ, sửa tổng theo quy cách. Số kiện để đếm khi bàn giao:
thủ kho nhập "Tổng số kiện thực giao" khi "Xuất kho XECA" (chặng 1), Vận hành đối tác nhập ở bước 17 (chặng 2).

### 0.1. Kiểm trước khi sửa (bộ giả lập, đọc mã mô-đun kho Lilog — chỉ đọc)

**a) Lilog có điền `qty_box` không; tổng dòng con có bằng dòng gốc không**
- `wh.inventory.write` điền `qty_box = round(qty_base / items_per_box, 2)` cho dòng MỚI khi mặt hàng có quy cách lúc lập phiếu. Có trên phiếu chuyển
  kho chặng 1 do "Tạo yêu cầu XECA" tạo (CK40: 25 chai = 2,08) và phiếu xuất kho có sẵn (XK45–XK47: 2,08). Phiếu xuất kho chặng 2 do màn
  "Tạo yêu cầu XECA" tạo đi qua cùng hàm `write` nhưng **chưa chạy thử riêng**.
- `ship` (Xuất kho XECA) tách dòng hai cách:
  - theo vị trí: chia theo tỉ lệ, phần còn lại = gốc − phần đã chia (giữ tổng, có thể lệch số lẻ dấu phẩy động);
  - theo lô: **mỗi dòng con tự tính lại `round(qty_base / items_per_box, 2)`**, không đối chiếu số gốc.
- **Thử thật (VD84, phiếu CK46): dòng gốc 25 chai = 2,08; sau "Xuất kho XECA" lấy 20 chai lô 110 (1,67) + 5 chai lô 125 (0,42) = 2,09 — LỆCH 0,01.**
  → **Số kiện của Lilog không ổn định khi tách theo lô** (điều kiện dừng lại hỏi).
- **Sau khi kho trung chuyển nhập kho (bước 12)**, Lilog đổi `org_line_id` của dòng tách về chính nó (VD85, phiếu CK47: dòng 131 trỏ 131 thay vì 130)
  — mối nối dòng gốc / dòng tách mất. Chi tiết đơn hàng trên Lilog vì vậy cộng số kiện **mọi dòng phiếu cùng mặt hàng** khi mặt hàng chỉ có một dòng
  trên vận đơn (chỉ dùng mối nối khi nhiều dòng cùng mặt hàng). Báo xuất kho không bị ảnh hưởng (lập trước khi nhập kho, "Gửi lại" dùng bản đã lưu).
- Chặng 2: lô đang giữ nằm ở `wh_inventory_line_out` (`line_source, line, quantity, batch_id`) — **không có `qty_box` theo lô**; chỉ dòng phiếu có
  `qty_box`. Dòng giữ nhiều lô thì Lilog không có số kiện từng lô.

**b) `qty_box` trống / bằng 0 khi nào**
- Mặt hàng chưa khai quy cách lúc lập phiếu (MUOI1, NUOCMAM: trống).
- Khai quy cách **sau** khi lập phiếu: phiếu cũ vẫn trống (GAO25: CK1, XK2–XK4, NK1, NK2 trống dù hiện có quy cách 1) — Lilog không tính lại.
- Tách theo lô khi mặt hàng không có quy cách: phép chia cho rỗng ra NaN, mô hình dòng bỏ trường → trống.
- Bằng 0: không gặp trên bộ giả lập.

**c) Trường số kiện nguyên khác của Lilog**
- Vận đơn (`tp_order`, `tp_order_line`, `tp_order_wh`): không có trường số kiện.
- Dòng phiếu kho chỉ có thêm `container_box` ("Mã Thùng", chuỗi) và `packing_list` ("ID Nhập hàng") — không phải số kiện, bộ giả lập không có dữ liệu.
  → Không có trường số kiện nguyên nào; "Tổng số kiện thực giao" phải là ô mới (lưu trên `xeca_link` của gói).

### 0.2. Quyết định sau khi kiểm (người quản lý dự án, 01/12/2026)

1. **Lilog tách theo lô làm lệch tổng:** gói gửi **đúng số Lilog** từng dòng con; tổng của yêu cầu có thể đổi 0,01 sau báo xuất kho. Câu hỏi cho
   đội quản trị Lilog: sửa hàm `ship` (tách theo lô chia theo tỉ lệ, dòng cuối nhận phần còn lại) — ghi chú phát hành đợt 2 mục C.9. Không sửa
   ngoài gói.
2. **Chặng 2, một dòng phiếu giữ nhiều lô:** số kiện **theo dòng phiếu** — mọi dòng lô của cùng dòng phiếu mang `qty_box` của dòng phiếu kèm
   `box_group` (mã dòng phiếu); XECA tính mỗi dòng phiếu một lần, hiện số ở dòng lô đầu.

## 1. Hiện trạng (đọc mã ngày 01/12/2026, nhánh `dot-1/ycbs03`)

- Phiếu xuất kho có cột "Số kiện hàng" tính "x thùng + y lẻ" từ quy cách (`lib/px.js`). Luồng trạng thái, tờ khai, ứng dụng chưa có số kiện.
- Lilog có sẵn `wh_inventory_line.qty_box` (mục 0.1). Gói chưa gửi trường này sang XECA.

## 2. Thiết kế (thay thế cách tự tính của bản trước)

### 2.1. Số kiện Lilog — XECA lưu và hiển thị, không tính

| Chỗ | Gói gửi | XECA lưu |
|---|---|---|
| Tạo yêu cầu chặng 1 | `qty_box` của dòng phiếu | `kv_request_line.qty_box` |
| Báo xuất kho chặng 1 (`stock_shipped`) | theo lô: cộng `qty_box` các dòng đã xuất cùng lô; lô đã nhập lại một phần (Gói J) → trống | dòng theo lô thay dòng đơn |
| Tạo yêu cầu chặng 2 | mỗi dòng lô đang giữ: `qty_box` của dòng phiếu + `box_group` = mã dòng phiếu | `qty_box`, `box_group` |

- Tổng số kiện của yêu cầu = tổng các dòng, mỗi `box_group` một lần. Dòng nào trống: cảnh báo **"Lilog chưa có số kiện"**, không tự tính.
- Hiển thị: tối đa hai chữ số thập phân, dấu phẩy thập phân, bỏ số 0 thừa (2,08; 3). Nơi hiện: chi tiết đơn hàng Lilog (lấy thẳng `qty_box`,
  cộng dòng gốc và dòng tách), web XECA (danh sách, chi tiết), ứng dụng, tờ khai ("Số kiện: n" ở dòng tổng), phiếu xuất kho (cột "Số kiện hàng"
  in số Lilog; bỏ phép tính "x thùng + y lẻ" có từ trước), bảng kê tháng (cột Số kiện, chỉ hiển thị).
- Tờ khai, phiếu xuất kho: có dòng thiếu số kiện thì ô tổng để trống (không in tổng thiếu).

### 2.2. Số kiện đếm khi bàn giao — "Tổng số kiện thực giao" (số nguyên)

| Chặng | Ai nhập | Ở đâu | Lưu |
|---|---|---|---|
| 1 | Thủ kho kho tổng (không bắt buộc) | Lilog, ô "Tổng số kiện thực giao" cạnh nút "Xuất kho XECA" (thiết lập `integ.xeca.handover_packs_input`) | `xeca_link.handover_packs` (migration Gói C); gửi kèm **mọi** lần báo xuất kho (`handover_packs`) |
| 2 | Vận hành đối tác | XECA, thao tác "Tổng số kiện thực giao" ở bước 17 (`set_packs`, quyền `kv_b17_set_packs`); để trống = bỏ; khoá khi tài xế đã nhận phiếu | `kv_request.meta.packs.handover` (người nhập) |

### 2.3. Xác nhận theo kiện

| Bước | Thao tác | Có tổng số kiện thực giao | Không có |
|---|---|---|---|
| 7 | `pick_up` | Khớp: một thao tác, số từng dòng = số đã xuất; lệch: không xác nhận, chỉ dẫn "Báo chênh lệch" (Gói J) | Nhập từng dòng như hiện nay; số kiện Lilog hiện để tham khảo |
| 9 | `receive_handover` | Phải nhận = số thực nhận ở bước 7 (không có thì tổng thực giao). Khớp: một thao tác; lệch: lý do, ảnh, từng dòng, biên bản ghi số kiện | Như trên |
| 12 | `stock_in` (web) | Ô số kiện (điền sẵn số thực nhận ở bước 9), vẫn nhập từng dòng | Như trên |
| 18 | `deliver` | Ô số kiện thực giao (phải nhận = tổng thực giao chặng 2), vẫn nhập từng dòng | Như trên |

Số kiện thực nhận ghi ở điểm kiểm và biên bản, **không gửi Lilog**. Ứng dụng: ô số kiện ở đầu biểu mẫu; xác nhận nhanh chỉ khi có số phải nhận;
thao tác vẫn qua `SyncQueue.submit` (dùng được khi mất mạng).

### 2.4. Thiết lập (mặc định tắt)

| Thiết lập | Hệ thống | Mặc định | Tác dụng khi bật |
|---|---|---|---|
| `xeca-khovan.packs.enabled` | XECA | `false` | Hiện số kiện Lilog, xác nhận theo kiện, thao tác b17, ô số kiện b12 / b18 |
| `integ.xeca.handover_packs_input` | Lilog | `false` | Ô "Tổng số kiện thực giao" khi "Xuất kho XECA" |
| `integ.xeca.block_missing_pack` | Lilog | `false` | Không tạo yêu cầu XECA khi có mặt hàng thiếu quy cách (giữ như bản trước) |

### 2.5. Dữ liệu và tương thích

- Dữ liệu trao đổi: `qty_box` (mọi dòng), `box_group` (chặng 2), `handover_packs` (báo xuất kho) — không bắt buộc; XECA đợt 2 hiểu cả kiểu cũ.
  Gói chỉ gửi `qty_box` khi đọc được cột này (dòng phiếu Lilog luôn có cột).
- XECA: thêm cột `kv_request_line.qty_box NUMERIC(15,4)`, `box_group VARCHAR(50)` (đồng bộ bảng chỉ **thêm**); tạo lại bảng tổng hợp bảng kê
  (nhận biết bản cũ theo định nghĩa có `box_group`). Lilog: migration `1796400000000_integ-xeca-ycbs03-goi-c` (`xeca_link.handover_packs INTEGER`).
- Ứng dụng 1.1.0 vẫn dùng được (nhập từng dòng); ứng dụng 1.2.0 với máy chủ cũ / chưa bật: như cũ.

## 3. Tiêu chí nghiệm thu và kiểm thử đi đường thật

| Tiêu chí (tài liệu 5.3, chỉnh theo quyết định) | Kiểm thử |
|---|---|
| 1 — Mọi nơi hiện đúng số kiện Lilog | Gói: `buildLines` chặng 1, chặng 2 (hai lô một dòng phiếu), `reportLines` (lệch tách lô 1,67 + 0,42), "Xuất kho XECA" → `push` → sự kiện — ba tệp mẫu `test/fixtures/goi-c/`; XECA đọc đúng ba tệp: kiểm dữ liệu nhận, `handleStockShipped`, `packs.view`, phiếu xuất kho, tờ khai; chi tiết đơn hàng Lilog; ứng dụng đọc tệp mẫu chi tiết (XECA so với hàm máy chủ); kiểm thử tích hợp |
| 2 — Bước 9 nhập đúng tổng: một thao tác; lệch: lý do, ảnh, từng dòng, biên bản | XECA `transition.packsStep` → máy trạng thái; kiểm thử tích hợp; ứng dụng |
| 3 — Bước 12, 18 vẫn nhập từng dòng | XECA `packsStep` → máy trạng thái; ứng dụng bước 18 |
| 4 — Bước 9 mất mạng lên đúng một lần | Ứng dụng: hàng đợi đồng bộ hai lần gửi một lần; kiểm thử tích hợp: cùng `op_id` một điểm kiểm |
| Thêm — Không có tổng số kiện thực giao: nhập từng dòng | XECA, ứng dụng |
| Thêm — Mô tả thiết lập ≤ 250 ký tự | XECA (sự cố khi thử: mô tả dài làm cài đặt dừng giữa chừng) |

## 4. Quyết định đã tự chọn

1. Số kiện Lilog lưu ở cột mới của dòng yêu cầu (dòng thay khi báo xuất kho, nên phải nằm trên dòng); "Tổng số kiện thực giao" chặng 2 và số thực
   nhận lưu trong cột JSON có sẵn (`meta`, điểm kiểm).
2. Ô "Tổng số kiện thực giao" trên Lilog đặt cạnh nút "Xuất kho XECA", để trống được; lưu trên `xeca_link` để "Gửi lại báo xuất kho" vẫn mang số.
3. Lô đã nhập lại một phần (Gói J): gửi số kiện trống cho lô đó (Lilog không có số cho phần còn lại; không tự tính).
4. Tờ khai, phiếu xuất kho không in tổng khi có dòng thiếu số kiện; web, ứng dụng vẫn hiện tổng phần có số kèm cảnh báo.
5. Phải nhận ở bước 9 = số thực nhận đã ghi ở bước 7; bước 12 điền sẵn số thực nhận ở bước 9.
6. Bước 9 lệch kiện mà từng dòng khớp vẫn lập biên bản; trang biên bản hiện số kiện phải nhận / thực nhận.
7. Chặng 2 tổng số kiện thực giao sửa được tới khi tài xế nhận phiếu xuất kho.
8. Bỏ thao tác "Nhập kiện gom lẻ" (`set_loose_packs`, quyền `kv_b07_set_loose_packs`); thao tác `set_packs` giữ tên, đổi nội dung.
9. (Sửa 02/12/2026) **Tắt `xeca-khovan.packs.enabled` = như bản đang chạy:** phiếu xuất kho dùng lại phép tính cũ "x thùng + y lẻ" (giữ hàm
   `packText`, chỉ dùng khi tắt), tổng = số thùng chẵn kiểu số; ô tổng của mẫu bỏ định dạng `{}` như cũ; nút `set_packs` ẩn. Bản trước đã gỡ phép
   tính cũ và in số Lilog cả khi tắt — sai nguyên tắc "tắt thì như trước".
10. Khi bật, ô số kiện là số nguyên thì truyền **dạng số** cho bộ in (bộ in đổi chuỗi trông như số thành số: "1.234" sẽ thành 1,234); số lẻ truyền
    chữ "2,08". Hệ quả: tổng từ 1.000 kiện trở lên in không có dấu chấm phân cách nghìn (vd 1234).

## 5. Khác tài liệu yêu cầu

| Chỗ | Tài liệu | Đã làm | Lý do |
|---|---|---|---|
| 5.2 mục 1, 2 | Tách `packText`, số kiện = thùng nguyên + kiện gom lẻ | Số kiện lấy từ Lilog (`qty_box`); bỏ phép tính và kiện gom lẻ | Quyết định Ban sản phẩm 01/12/2026 lần 2 |
| 5.2 mục 4 | Nhập số kiện thực nhận, so với số kiện | So với "Tổng số kiện thực giao" (số nguyên do thủ kho / Vận hành đối tác nhập); không có thì nhập từng dòng | Số kiện Lilog có phần lẻ, không đếm được |
| 5.2 mục 7 | Chặn thiếu quy cách bằng thiết lập | Chặn ở Lilog khi tạo yêu cầu; XECA chỉ cảnh báo "Lilog chưa có số kiện" | Quyết định mục 6 |
| 7.5 | Gói chép công thức `lib/packs.js` | Không chép — gói gửi số Lilog | Như trên |

## 6. Hạn chế

- Lilog tách theo lô có thể lệch tổng 0,01 (mục 0.1); XECA hiện đúng số Lilog. Chờ đội quản trị Lilog.
- Phiếu lập trước khi khai quy cách không có số kiện (Lilog không tính lại) → cảnh báo, nhập từng dòng.
- Lô đã nhập lại một phần không có số kiện.
- Tờ khai đã cấp trước khi có số kiện không tự cập nhật; in tờ khai mới.

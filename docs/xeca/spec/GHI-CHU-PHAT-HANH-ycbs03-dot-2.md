# Ghi chú phát hành – YCBS-03 đợt 2 (phần còn lại, phát hành cùng đợt 1)

| Mục | Nội dung |
|---|---|
| Gửi | Đội triển khai XECA Kho vận; Đội quản trị Lilog; Đối soát; Ban sản phẩm; người phát hành ứng dụng tài xế |
| Căn cứ | XECA-KV-YCBS-03-XK01 phiên bản 1.2, mục 5–10; quyết định mặc định của người quản lý dự án ngày 01/12/2026 (đợt 2) |
| Kho mã | Nhánh tích hợp `dot-2/ycbs03` ở cả ba kho (`xecakhovan`, `integ-XECA` tách từ `dot-1/ycbs03`; `App-drive` tách từ `main`). Mỗi gói một nhánh `feature/ycbs03-goi-<x>-…` |
| Phiên bản | Gói `@liberico-ai/integ-xeca` **2.1.0**; ứng dụng XECA Tài xế **1.2.0** (bản dựng 8). Phiên bản tối thiểu của ứng dụng **chưa nâng** — bản 1.1.0 vẫn dùng được |
| Nội dung | Gói C – Số kiện (YC3-04). Các gói D, I (phần còn lại), J (phần ứng dụng), E, F bổ sung vào tệp này khi xong |
| Quan hệ với đợt 1 | Phát hành **cùng** đợt 1: làm toàn bộ ghi chú phát hành đợt 1 (`GHI-CHU-PHAT-HANH-ycbs03-dot-1.md`, bản chốt `CHOT-DOT-1-ycbs03.md`) trước, rồi các mục dưới đây. Nhánh `dot-2/ycbs03` đã chứa toàn bộ đợt 1 |

**Nguyên tắc chung của đợt 2**
- **Bên nhận phát hành trước:** XECA Kho vận (bản `dot-2/ycbs03`) → gói 2.1.0 trên Lilog → ứng dụng 1.2.0.
- **Mọi hành vi mới bật bằng thiết lập, mặc định tắt.** Phát hành xong mà chưa bật thì hệ thống chạy như đợt 1.

---

## Gói C – Số kiện và đối chiếu kiện (YC3-04)

Nhánh `feature/ycbs03-goi-c-so-kien` ở cả ba kho. Đặc tả: `docs/xeca/spec/SPEC-ycbs03-goi-C-so-kien.md`.
**Theo quyết định của Ban sản phẩm 01/12/2026 lần 2: số kiện lấy từ Lilog (`wh_inventory_line.qty_box`), XECA không tự tính.**

### C.1. Thay đổi người dùng sẽ thấy (khi đã bật)

- **Số kiện Lilog** (có phần lẻ, ví dụ 2,08) hiện ở: chi tiết đơn hàng trên Lilog, danh sách và chi tiết yêu cầu trên web XECA, ứng dụng tài xế,
  tờ khai ("Số kiện: n" ở dòng tổng), phiếu xuất kho (cột "Số kiện hàng" in số Lilog — **bỏ** "x thùng + y lẻ" tự tính), bảng kê tháng (cột Số
  kiện, không ảnh hưởng tiền). Dòng Lilog chưa có số: cảnh báo **"Lilog chưa có số kiện"**.
- **Thủ kho kho tổng (Lilog):** ô **"Tổng số kiện thực giao"** (số nguyên, không bắt buộc) cạnh nút "Xuất kho XECA".
- **Vận hành đối tác (XECA):** thao tác **"Tổng số kiện thực giao"** ở bước 17; ô "Số kiện thực nhận" ở bước 12.
- **Tài xế (ứng dụng 1.2.0):** có tổng số kiện thực giao thì bước 7, 9 nhập số kiện đếm được — khớp thì xác nhận một thao tác, lệch thì lý do,
  ảnh, từng dòng (bước 7 lệch: "Báo chênh lệch"). Không có tổng thì nhập từng dòng như hiện nay. Bước 18 có ô số kiện thực giao.

### C.2. Thiết lập mới

| Thiết lập | Hệ thống | Mặc định | Giá trị đích | Điều kiện bật |
|---|---|---|---|---|
| `xeca-khovan.packs.enabled` | XECA Kho vận | `false` | `true` | Sau khi gói 2.1.0 đã lên (dòng mới mới có số kiện Lilog) |
| `integ.xeca.handover_packs_input` | Lilog | `false` | `true` | Sau khi XECA Kho vận đợt 2 đã lên (XECA cũ không nhận `handover_packs`) |
| `integ.xeca.block_missing_pack` | Lilog | `false` | `true` | Khi BTCOM đã bổ sung quy cách theo bản kê thiếu quy cách (`xuat-ban-ke.js`, đợt 1 mục G) |

Quyền mới: `kv_b17_set_packs` → "XECA - Vận hành đối tác" (tự thêm vào vai trò mặc định).

### C.3. Trình tự bắt buộc

| Bước | Ai | Việc | Đạt khi |
|---|---|---|---|
| 1 | Đội triển khai | Phát hành XECA Kho vận từ `dot-2/ycbs03`. Chạy thử đồng bộ bảng: đúng mục C.4 | "Không có lệnh nào làm mất dữ liệu" |
| 2 | Đội quản trị Lilog | Cài gói 2.1.0, chạy migration `1796400000000_integ-xeca-ycbs03-goi-c` | `xeca_link` có cột `handover_packs`; chạy lại không lỗi; ba thiết lập Lilog có, đều `false` |
| 3 | Đội triển khai | Đặt `xeca-khovan.packs.enabled = true` | Chi tiết yêu cầu mới có dòng "Số kiện (Lilog)" |
| 4 | Đội quản trị Lilog | Đặt `integ.xeca.handover_packs_input = true` | Ô "Tổng số kiện thực giao" cạnh "Xuất kho XECA" |
| 5 | Người phát hành ứng dụng | Phát hành ứng dụng 1.2.0 (không nâng phiên bản tối thiểu) | Bản 1.1.0 vẫn làm việc được |
| 6 | Đội quản trị Lilog (khi BTCOM xong) | Đặt `integ.xeca.block_missing_pack = true` | Bản kê thiếu quy cách không còn dòng |

Đảo bước 1 và 2: XECA cũ từ chối dữ liệu có `qty_box` / `handover_packs` (trường lạ) — đơn mới kẹt. Nếu lỡ: quay lui gói, phát hành XECA trước.

### C.4. Đồng bộ bảng XECA: kết quả chạy thử mong đợi

```
kv.request.line ADD COLUMN qty_box NUMERIC(15,4)
kv.request.line ADD COLUMN box_group VARCHAR(50)
kv.charge DO $$ BEGIN ... DROP MATERIALIZED VIEW kv_mv_charge_month; ... END $$
kv.charge CREATE MATERIALIZED VIEW IF NOT EXISTS kv_mv_charge_month AS ... AS packs ...
kv.charge CREATE UNIQUE INDEX IF NOT EXISTS kv_mv_charge_month_charge_relation_unique ON kv_mv_charge_month (charge, relation)
kv.charge CREATE INDEX IF NOT EXISTS kv_mv_charge_month_period_index ON kv_mv_charge_month (period, relation, party)
```
- Chỉ **thêm** hai cột; bảng tổng hợp là dẫn xuất, tạo lại không mất dữ liệu (chặn màn Bảng kê vài giây — phát hành ngoài giờ như đợt 1).
- Đã chạy thử và đồng bộ trên cơ sở dữ liệu thử ở máy: đúng các dòng trên.

### C.5. Kiểm sau phát hành

1. Một đơn chặng 1 mới: chi tiết đơn hàng Lilog cột Số kiện = `qty_box`; thủ kho nhập "Tổng số kiện thực giao" khi xuất kho → XECA chi tiết yêu cầu
   có "Tổng số kiện thực giao: n — thủ kho nhập trên Lilog", số kiện Lilog từng lô đúng như phiếu chuyển kho; tờ khai có "Số kiện".
2. Tài xế XECA (1.2.0) nhận hàng bước 7 bằng số kiện; tài xế đối tác bước 9 bằng số kiện; bước 12 nhập số kiện và từng dòng.
3. Một đơn chặng 2: Vận hành đối tác nhập tổng số kiện thực giao ở bước 17; phiếu xuất kho cột Số kiện hàng = số Lilog.
4. Ứng dụng 1.1.0 làm bước 9 bằng từng dòng: được.
5. Sự kiện gửi Lilog không có số kiện thực nhận: `SELECT count(*) FROM kv_outbox WHERE payload::text LIKE '%packs_received%';` = 0.

### C.6. Cách quay lui

1. Tắt theo thứ tự ngược: `integ.xeca.block_missing_pack`, `integ.xeca.handover_packs_input` (Lilog) → `xeca-khovan.packs.enabled` (XECA).
2. Quay lui gói về 2.0.0: làm bước 1 trước. Cột `xeca_link.handover_packs` để lại.
3. Quay lui XECA Kho vận về bản đợt 1: làm bước 1, 2 trước. Hai cột mới của `kv_request_line` để lại (mã cũ không đọc); **không chạy đồng bộ bảng
   bằng ảnh cũ** (sẽ xoá hai cột).

### C.7. Lỗi có sẵn

- **Lilog tách theo lô khi xuất kho làm lệch tổng số kiện** (dòng con tự tính lại `round(số lượng ÷ quy cách, 2)`): thử thật 2,08 thành 1,67 + 0,42
  = 2,09. XECA hiện đúng số Lilog. Không sửa (ngoài gói) — câu hỏi C.9 số 1.
- **Lilog đổi `org_line_id` của dòng tách về chính nó khi nhập kho trung chuyển** (mối nối dòng gốc / dòng tách mất sau bước 12). Chi tiết đơn hàng trên
  Lilog cộng số kiện mọi dòng phiếu cùng mặt hàng (khi mặt hàng chỉ có một dòng trên vận đơn) nên vẫn đúng. Không sửa (ngoài gói).
- Bản trước của Gói C có hai bản sửa (XECA giữ quy cách, đơn giá khi tách dòng theo lô; gói gửi quy cách chặng 1). **Đã gỡ** — cách mới không dùng
  quy cách ở chặng 1, phiếu xuất kho (chặng 2) và đơn giá không đi qua chỗ đó.

### C.8. Việc phải kiểm trên Lilog thử

| # | Kiểm | Đạt khi |
|---|---|---|
| C1 | Cài gói 2.1.0, migration Gói C | Cột `xeca_link.handover_packs`; chạy lại không lỗi |
| C2 | `qty_box` có trên phiếu chuyển kho chặng 1 và phiếu xuất kho chặng 2 do "Tạo yêu cầu XECA" tạo, và phiếu xuất kho có sẵn | XECA nhận đúng số |
| C3 | "Xuất kho XECA" một dòng lấy từ hai lô | XECA nhận số kiện từng lô đúng như dòng con trên Lilog |
| C4 | "Xuất kho XECA" có / không nhập tổng số kiện thực giao | Có: XECA nhận đúng số; để trống: tài xế nhập từng dòng |
| C5 | "Gửi lại báo xuất kho" | Sự kiện gửi lại vẫn có `handover_packs`, `qty_box` |
| C6 | Chi tiết đơn hàng của đơn có dòng thiếu số kiện | "chưa có số kiện"; tổng để trống |
| C7 | Bật `integ.xeca.block_missing_pack`, tạo yêu cầu có mặt hàng thiếu quy cách (hai cách tạo) | Không tạo được, câu báo nêu mã hàng |

### C.9. Câu hỏi cho đội quản trị Lilog

Bốn điểm dưới đây là cách Lilog đang xử lý "Số kiện" (`wh_inventory_line.qty_box`); XECA hiện đúng số Lilog, không tự tính. Đã thử trên bộ giả lập
(bản sao mã Lilog); cần đội quản trị Lilog xác nhận trên Lilog thật và cho biết có sửa không.

| # | Hiện tượng | Thử thật | Ảnh hưởng | Câu hỏi |
|---|---|---|---|---|
| a | **Tổng số kiện lệch 0,01 sau khi tách lô.** Khi "Xuất kho XECA" lấy một dòng từ nhiều lô, hàm `wh.inventory.ship` tách dòng và tính lại `qty_box` của mỗi dòng con bằng `round(qty_base / items_per_box, 2)`, không đối chiếu số gốc | VD84 (CK46): dòng 25 chai = 2,08 → 20 chai 1,67 + 5 chai 0,42 = **2,09** | Tổng số kiện của yêu cầu đổi 0,01 sau báo xuất kho; tờ khai, phiếu, bảng kê hiện số đã đổi | Có sửa để chia theo tỉ lệ và dòng con cuối nhận phần còn lại (như khi tách theo vị trí) không? Mặt hàng không có quy cách thì phép chia cho rỗng ra giá trị lỗi và bị bỏ — xác nhận dòng để trống là đúng ý |
| b | **Lilog đổi `org_line_id` của dòng tách khi nhập kho trung chuyển**, mối nối dòng gốc với dòng tách mất | VD85 (CK47): trước nhập kho dòng 131 trỏ 130; sau bước 12 dòng 131 trỏ chính nó | Không lần ra dòng tách thuộc dòng gốc nào sau nhập kho. Gói đang cộng số kiện theo mặt hàng khi mặt hàng chỉ có một dòng trên vận đơn; nhiều dòng cùng mặt hàng thì có thể thiếu | Việc đổi `org_line_id` khi `receive` là cố ý không? Có trường nào khác giữ mối nối dòng gốc sau nhập kho không? |
| c | **Phiếu lập trước khi khai quy cách không có số kiện**, Lilog không tính lại khi khai quy cách sau | GAO25: CK1, XK2–XK4, NK1, NK2 trống dù hiện có quy cách 1 | Đơn của các phiếu này hiện "Lilog chưa có số kiện" | Có lệnh hoặc thao tác tính lại `qty_box` cho phiếu đang mở sau khi khai quy cách không? Nếu không, BTCOM có cần lập lại phiếu không? |
| d | **Lô đã nhập lại một phần không có số kiện** (Gói J "Duyệt nhập lại"): phiếu nhập trả có `qty_box` riêng, nhưng dòng trên phiếu chuyển kho giữ số kiện cũ, không có số cho phần còn lại | Theo mã `returnDiff` (gói nhập lại bằng phiếu nhập trả; phiếu chuyển kho không đổi) | Gói gửi số kiện trống cho lô đó trong báo xuất kho lần sau (không tự trừ) | Có muốn gói lấy số kiện phần còn lại = số kiện dòng đã xuất − số kiện phiếu nhập trả (cả hai là số Lilog) không? Hay giữ trống? |

### C.10. Môi trường thử ở máy (nhóm phát triển)

Đã đồng bộ bảng XECA (`xeca_khovan_test`), chạy migration Gói C trên `lilog_sim_test` (hai lần không lỗi), bỏ cột `loose_packs` và thiết lập
`integ.xeca.loose_packs_input` của bản trước. Đơn VD84 (kiểm tách lô), VD85 (chuẩn bị tồn kho trung chuyển) là đơn của nhóm phát triển.

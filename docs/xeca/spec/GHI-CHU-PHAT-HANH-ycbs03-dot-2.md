# Ghi chú phát hành – YCBS-03 đợt 2 (phần còn lại, phát hành cùng đợt 1)

| Mục | Nội dung |
|---|---|
| Gửi | Đội triển khai XECA Kho vận; Đội quản trị Lilog; Đối soát; Ban sản phẩm; người phát hành ứng dụng tài xế |
| Căn cứ | XECA-KV-YCBS-03-XK01 phiên bản 1.2, mục 5–10; quyết định mặc định của người quản lý dự án ngày 01/12/2026 (đợt 2) |
| Kho mã | Nhánh tích hợp `dot-2/ycbs03` ở cả ba kho (`xecakhovan`, `integ-XECA` tách từ `dot-1/ycbs03`; `App-drive` tách từ `main`). Mỗi gói một nhánh `feature/ycbs03-goi-<x>-…` |
| Phiên bản | Gói `@liberico-ai/integ-xeca` **2.1.0**; ứng dụng XECA Tài xế **1.2.0** (bản dựng 8). Phiên bản tối thiểu của ứng dụng **chưa nâng** — bản 1.1.0 vẫn dùng được |
| Nội dung | Gói C – Số kiện (YC3-04); bảo vệ bước cài đặt của XECA Kho vận và gói integ-XECA (mục K — đi cùng đợt phát hành vì bảo vệ chính bước cài đặt của đợt 1). Các gói D, I (phần còn lại), J (phần ứng dụng), E, F bổ sung vào tệp này khi xong |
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
- **Khi chưa bật** (mặc định sau phát hành): phiếu xuất kho, tờ khai, màn hình XECA như bản đang chạy — khác biệt còn lại liệt kê ở **mục C.11**.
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

### C.11. Khi ba thiết lập Gói C còn tắt: mọi khác biệt còn lại so với bản đang chạy

Ba thiết lập: `xeca-khovan.packs.enabled`, `integ.xeca.handover_packs_input`, `integ.xeca.block_missing_pack` (mặc định `false`). Mục này chỉ nói
phần của Gói C; thay đổi của đợt 1 (Gói A, B, H, J) và mục K ở ghi chú của từng phần.

**Đã sửa ngày 02/12/2026** (phát hiện khi người duyệt đọc kết quả thử đường nâng cấp): Gói C bản trước in số kiện Lilog trên phiếu xuất kho **cả khi
tắt**, và hiện nút "Tổng số kiện thực giao" cho Vận hành đối tác khi tắt (bấm thì báo "Chưa bật số kiện"). Nay tắt thì in và hiện như bản đang chạy.
So từng ô bảng tính của bộ in (cùng một đơn, bốn mặt hàng có / không quy cách, có / không số kiện Lilog): bản mới tắt **trùng đợt 1** ở 261/261 ô
phiếu xuất kho và 176/176 ô tờ khai, PDF không khác dòng nào; các ô số kiện **trùng bản `main`** ("2 thùng + 1 CHAI", "3 thùng", trống, "6 CHAI";
tổng là số 5). Các ô khác với `main` là của Gói A (bố cục A4 ngang, bỏ cột "Mã vụ việc", sửa lỗi in tiền 506 → 506.000, dấu phẩy thập phân).

| Nơi | Khác bản đang chạy khi tắt | Người dùng thấy? |
|---|---|---|
| XECA — chi tiết, danh sách yêu cầu, biên bản chênh lệch, ô số kiện bước 12 | Không khác | — |
| XECA — bảng kê (màn hình, Excel) | Cột Số kiện trống như đợt 1 | — |
| XECA — phiếu xuất kho, tờ khai, biên bản | Như bản đang chạy (đã sửa, xem trên) | — |
| XECA — màn Thiết lập | Thêm dòng `xeca-khovan.packs.enabled` | Quản trị |
| XECA — màn Vai trò | "Vận hành đối tác" có thêm quyền "b17 · Nhập tổng số kiện thực giao chặng 2" (không dùng được khi tắt) | Quản trị |
| Ứng dụng tài xế | 1.2.0 không hiện gì mới (có kiểm thử trường hợp tắt); 1.1.0 bỏ qua trường mới | — |
| Lilog — "Vận đơn gửi XECA", "Tạo yêu cầu XECA" | Không có ô "Tổng số kiện thực giao", không chặn mặt hàng thiếu quy cách | — |
| Lilog — chi tiết đơn hàng (bấm dòng vận đơn; tính năng mới của đợt 1) | Không có cột "Số kiện", số ở dòng tổng, "Thực giao", chữ đỏ "chưa có số kiện" — chỉ hiện khi bật `integ.xeca.handover_packs_input` (**sửa khi chốt bản 02/12/2026**, gói `7b3854c`; trước đó hiện cả khi tắt) | — |
| Lilog — màn Thiết lập | Thêm 3 thiết lập Gói C (và `integ.xeca.install_status` của mục K) | Quản trị |
| Dữ liệu Lilog → XECA | Tạo yêu cầu: mỗi dòng thêm `qty_box` (chặng 2 thêm `box_group`); báo xuất kho: mỗi lô thêm `qty_box` — **luôn gửi**, XECA lưu, không hiện. `handover_packs` chỉ gửi khi bật `handover_packs_input` | Không |
| Dữ liệu XECA → Lilog | Không khác | — |
| Dữ liệu XECA → ứng dụng | Chi tiết yêu cầu có thêm khối `packs` (`enabled: false`), dòng có `qty_box`, `box_group`; ứng dụng bỏ qua | Không |
| Dữ liệu ứng dụng / web → XECA | Nhận thêm trường không bắt buộc `packs_received`, `handover_packs`; khi tắt: bỏ qua, thao tác `set_packs` bị từ chối | Không |
| Cơ sở dữ liệu XECA | Cột `kv_request_line.qty_box`, `box_group` (được ghi số Lilog cả khi tắt); bảng tổng hợp `kv_mv_charge_month` tạo lại có cột `packs`; thiết lập, quyền mới; định nghĩa mẫu in tờ khai có thêm ô số kiện (in ra trống khi tắt) | Không |
| Cơ sở dữ liệu Lilog | Cột `xeca_link.handover_packs` (trống khi tắt); 3 thiết lập | Không |

### C.10. Môi trường thử ở máy (nhóm phát triển)

Đã đồng bộ bảng XECA (`xeca_khovan_test`), chạy migration Gói C trên `lilog_sim_test` (hai lần không lỗi), bỏ cột `loose_packs` và thiết lập
`integ.xeca.loose_packs_input` của bản trước. Đơn VD84 (kiểm tách lô), VD85 (chuẩn bị tồn kho trung chuyển) là đơn của nhóm phát triển.

---

## K. Bảo vệ bước cài đặt (XECA Kho vận và gói integ-XECA)

**Vì sao:** khi thử ngày 01/12/2026, một mô tả thiết lập dài quá 250 ký tự làm bước cài đặt của XECA Kho vận dừng giữa chừng. Máy chủ vẫn chạy
bình thường nên không ai biết: vai trò, mẫu in sau bước lỗi không được cài, chỉ có một dòng "xeca-khovan install failed" trong nhật ký. Trên
production, lỗi kiểu này sẽ lặng lẽ để lại hệ thống cài dở. Từ bản này hai bên xử lý khác nhau theo đúng vai trò:

| | XECA Kho vận | Gói integ-XECA (chạy bên trong Lilog) |
|---|---|---|
| Khi một bước cài đặt lỗi | **Không mở cổng, thoát với mã lỗi 1.** Bản đang chạy giữ nguyên (mục K.2) | **Lilog vẫn chạy.** Bước lỗi được ghi lại, các bước sau vẫn chạy; khung cảnh báo trên mọi màn Vận chuyển → XECA, báo chuông người quản lý tích hợp (mục K.3) |
| Lỗi kết nối tạm thời tới cơ sở dữ liệu hoặc Redis | Như cũ: ghi lỗi, máy chủ vẫn chạy, lần khởi động sau cài lại | Như mọi lỗi khác của gói: ghi lại, Lilog vẫn chạy |
| Nhật ký | Mỗi bước một dòng "xeca-khovan cài đặt: xong bước" kèm tên bước; cuối cùng "hoàn tất" | Mỗi bước một dòng "integ-xeca cài đặt: xong bước"; cuối cùng "kết thúc" kèm danh sách bước lỗi |

### K.1. Các bước cài đặt

- **XECA Kho vận** (sáu bước, theo thứ tự): `thiết lập` → `mẫu in tờ khai` → `mẫu in phiếu xuất kho` → `bảng giá mặc định` → `quyền vai trò` →
  `bộ kết nối mặc định`. Cổng web chỉ mở **sau khi** cả sáu bước xong (trước đây cổng mở trước, cài đặt chạy sau).
- **Gói integ-XECA:** `menu Vận chuyển → XECA` → `hàng đợi gửi vận đơn và nhận sự kiện` → mỗi thiết lập một bước (`thiết lập integ.xeca.…`,
  một thiết lập lỗi không chặn thiết lập khác) → `kiểm tra cột do migration của gói thêm` (bước mới: thiếu cột nghĩa là chưa chạy migration của gói
  khi lên bản, chức năng mới sẽ lỗi lúc dùng).

### K.2. Bản mới của XECA Kho vận không khởi động được

**Điều gì xảy ra trên production:** vùng chứa mới thoát ngay với mã 1 và khởi động lại liên tục (trạng thái `CrashLoopBackOff`), không bao giờ
"sẵn sàng". Cấu hình triển khai đã có sẵn kiểm tra sẵn sàng (`deploy/gcp/app.yaml`: `readinessProbe` gọi `/health`; `maxUnavailable: 0`), nên
**các vùng chứa của bản cũ vẫn phục vụ bình thường**, người dùng không bị gián đoạn. `deploy/gcp/deploy.sh` chờ tối đa 10 phút rồi báo "Rollout
chưa xong. Quay lại: deploy/gcp/deploy.sh --rollback".

**Tìm bước lỗi:**
```bash
kubectl -n xeca-khovan get pods -l app=xeca-khovan                 # vùng chứa mới: CrashLoopBackOff / Error
kubectl -n xeca-khovan logs <tên vùng chứa mới> --previous | grep 'xeca-khovan'
```
Dòng cần đọc (mức lỗi 50, có `"fatal":true`):
```
{"level":50,"step":"thiết lập","err":"value too long for type character varying(250)","code":"22001","fatal":true,
 "msg":"xeca-khovan install failed ở bước \"thiết lập\" — KHÔNG mở cổng, thoát mã 1 (bản đang chạy giữ nguyên)"}
```
- `step` = bước lỗi; `err` = lỗi gốc; `code` = mã lỗi của cơ sở dữ liệu nếu có. Các dòng "xong bước" phía trên cho biết bước nào đã chạy xong.
- **Xử lý:** quay lại bản cũ ngay bằng `deploy/gcp/deploy.sh --rollback` (hoặc để nguyên — bản cũ vẫn chạy), gửi dòng nhật ký trên cho nhóm phát
  triển. Các bước chạy xong trước bước lỗi vẫn giữ kết quả — giống hệt cách cài đặt trước đây; bản này không đổi nội dung từng bước.
- **Không thấy dòng này** mà có "startup failed": lỗi xảy ra trước bước cài đặt (thường là không kết nối được cơ sở dữ liệu hoặc Redis) — như
  trước đây.
- Lỗi kết nối tạm thời **trong lúc** cài đặt (mã `ECONNREFUSED`, `ETIMEDOUT`, mã cơ sở dữ liệu `08…`, `57P0…`): máy chủ vẫn mở cổng, dòng
  nhật ký có `"transient":true`. Khởi động lại sau khi kết nối ổn định để các bước bị bỏ chạy lại.

Đã thử trên vùng chứa Linux (bản chép cơ sở dữ liệu thử, mạng khép kín): cố ý thêm một thiết lập mô tả 280 ký tự → vùng chứa thoát mã 1 sau
dưới 5 giây, không có dòng "server listening", nhật ký nêu đúng bước `thiết lập` và lỗi gốc; bỏ lỗi → sáu bước xong rồi mới mở cổng, `/health`
trả 200. Lần thử đầu còn phát hiện bộ ghi nhật ký của lõi không có mức "fatal" — đã sửa và có kiểm thử dùng bộ ghi thật.

### K.3. Gói integ-XECA cài đặt chưa hoàn tất

**Người dùng thấy:** trên **mọi** màn Vận chuyển → XECA (Tạo yêu cầu XECA, Vận đơn gửi XECA, Đề xuất đổi lô, Kho trung chuyển) có khung đỏ:
> Gói tích hợp XECA cài đặt chưa hoàn tất: bước "…" lỗi. Báo quản trị Lilog.

Người có quyền «XECA - Gửi lại yêu cầu, xử lý lỗi tích hợp» (`integ_xeca_manage`) thấy thêm phiên bản gói, thời điểm, lỗi gốc từng bước. Người
có quyền này và tài khoản quản trị nhận một chuông (một lần cho mỗi lỗi mới; khởi động lại mà vẫn lỗi y hệt thì không báo lặp).

**Trạng thái** lưu ở thiết lập `integ.xeca.install_status` (gói tự ghi mỗi lần Lilog khởi động, không sửa tay), ví dụ:
```json
{"ok":false,"version":"2.1.0","at":"2026-12-02T04:22:38Z","done":10,
 "failed":[{"step":"kiểm tra cột do migration của gói thêm","error":"thiếu cột xeca_link.handover_packs — chưa chạy migration của gói (npm run migrate up)","code":"MIGRATION_MISSING"}]}
```
**Xử lý:** sửa theo lỗi gốc (thường gặp nhất: chưa chạy migration — chạy `npm run migrate up` của Lilog), rồi **khởi động lại Lilog**. Cài đặt
thành công thì trạng thái thành `{"ok":true,…}` và khung đỏ tự mất. Nhật ký Lilog: tìm `integ-xeca install failed ở bước`.

Thay đổi hành vi so với trước: thiếu module `transport` trong cấu hình Lilog trước đây làm Lilog **không khởi động được**; nay Lilog vẫn chạy, bước
`menu Vận chuyển → XECA` báo lỗi theo cách trên.

Đã thử trên bản chép cơ sở dữ liệu Lilog giả lập (mạng khép kín): xoá cột `xeca_link.handover_packs` → Lilog vẫn mở cổng, mười bước xong, bước
kiểm cột lỗi đúng câu trên; bốn màn đều có khung đỏ kèm chi tiết; tài khoản `admin` nhận chuông. Thêm lại cột, khởi động lại → mười một bước xong,
trạng thái `ok`, khung đỏ mất trên cả bốn màn.

### K.4. Mô tả thiết lập rút ngắn (không đổi giá trị, không đổi hành vi)

Mọi mô tả thiết lập của hai bên nay **dưới 200 ký tự** (cột cho 250 — còn khoảng dư khi sửa); kiểm thử chặn mô tả từ 200 ký tự trở lên. Phần giải
thích dài chuyển vào hướng dẫn sử dụng:

| Thiết lập | Trước | Sau | Giải thích đầy đủ |
|---|---|---|---|
| `xeca-khovan.lilog.pickup_shortage_events` (XECA) | 239 | 184 | `HDSD_Admin_XECA_KhoVan.md` mục 15 |
| `integ.xeca.pickup_shortage_mode` (Lilog) | 234 | 170 | `HDSD_Lilog_BTCOM_Module_XECA.md` mục 5a |
| `integ.xeca.block_missing_pack` (Lilog — kiểm thử mới phát hiện) | 202 | 174 | `HDSD_Lilog_BTCOM_Module_XECA.md` mục "Số kiện" |

Lưu ý: thiết lập **đã có** trong cơ sở dữ liệu không được ghi đè mô tả khi cài đặt (cài đặt chỉ thêm thiết lập mới). Mô tả cũ trên màn thiết lập
giữ nguyên cho tới khi sửa tay; không ảnh hưởng hoạt động.

### K.5. Kiểm sau phát hành

1. XECA Kho vận: nhật ký vùng chứa mới có đủ sáu dòng "xong bước" và "xeca-khovan cài đặt: hoàn tất" **trước** dòng "server listening".
2. Lilog: nhật ký có "integ-xeca cài đặt: kết thúc" với `"failed":[]`; thiết lập `integ.xeca.install_status` có `"ok":true`; màn Vận đơn gửi XECA
   không có khung đỏ.

### K.6. Rà soát nhật ký các bản thử (01/12/2026 sáng tới 02/12/2026)

Mọi giờ dưới đây là giờ Việt Nam. Bản trước của mục này ghi "08:14" là giờ quốc tế và "sửa sau vài phút" — đã sửa lại theo số liệu dưới đây.

**Nhật ký còn giữ được:** hai bản thử hiện tại dựng lúc **15:14 ngày 01/12**; nhật ký chỉ in ra vùng chứa (không ghi tệp), nên còn từ 15:14 01/12
tới nay. Từ 11:14 (dựng cơ sở dữ liệu thử) tới 15:14, hai bản thử bị xoá và dựng lại 7 lần (11:38, 11:46, 12:09, 12:23, 12:29, 12:59, 15:03) —
**nhật ký khoảng này đã mất, không kiểm trực tiếp được**.

**Từ 15:14 01/12 tới nay:** XECA Kho vận khởi động 19 lần, Lilog giả lập 21 lần. Chỉ **một** lần cài đặt lỗi:

| | |
|---|---|
| Thời điểm | 20:40:28 ngày 01/12, lần khởi động thứ 18 của XECA Kho vận (nạp mã Gói C bản làm lại) |
| Bước lỗi | Ghi thiết lập `xeca-khovan.packs.enabled` — "value too long for type character varying(250)" (mô tả bản đang sửa dài quá 250 ký tự; bản này chưa từng commit) |
| Được sửa | 20:40:54 — lần khởi động thứ 19 chạy đủ các bước (mô tả đã rút ngắn). Lỗi kéo dài **26 giây**. Đây là lần khởi động cuối, bản thử chạy liên tục từ đó |
| Bị bỏ qua và ảnh hưởng thực tế | Thiết lập số kiện: chưa có trong 26 giây (tạo lúc 20:40:54). Mẫu in phiếu xuất kho: giữ ánh xạ ô cũ trong 26 giây (cập nhật lúc 20:40:54). Thiết lập tờ khai, mẫu in tờ khai, bảng giá mặc định, quyền vai trò, bộ kết nối: **không ảnh hưởng** — đã có sẵn và lần khởi động thứ 19 không phải đổi gì (không có dòng nào sửa lúc 20:40:54) |
| Thử nghiệm trong khoảng đó | **Không có.** Không có thao tác nghiệp vụ nào từ 20:39:31 tới 20:41:53. Thử Gói C bản đầu đã dừng lúc 20:25; thử Gói C bản làm lại bắt đầu sau 20:52; dữ liệu thử Gói C (C1–C9) dựng từ 20:41:53, sau khi đã sửa |

Lilog giả lập: không có lần nào. Từ 20:57 01/12 không có yêu cầu nào tới Lilog giả lập.

**Đối chiếu các lượt thử:**

| Lượt thử | Giờ (01/12) | Nhật ký cài đặt | Kết luận |
|---|---|---|---|
| Gói B — duyệt màn hình bảng kê | khoảng 11:44–12:18 | Mất | Không kiểm trực tiếp được (xem dưới) |
| Gói A — duyệt tệp PDF phiếu xuất kho, tờ khai | 12:30–15:09 | Không liên quan | Tệp PDF tạo bằng lệnh riêng đọc thẳng mã mẫu in, **không** qua mẫu in đã cài trên bản thử |
| Gói H (hai lượt, 27 và 30 bước) | 15:14–17:40 | Còn: 4 lần khởi động XECA, 9 lần Lilog | Cài đặt đủ |
| Gói J | khoảng 18:50–19:50 | Còn: từ lúc duyệt đặc tả 18:09 tới 19:52 có 9 lần khởi động XECA, 8 lần Lilog | Cài đặt đủ |
| Gói C bản đầu | khoảng 20:10–20:25 | Còn: 2 lần khởi động XECA, 2 lần Lilog | Cài đặt đủ |
| Gói C bản làm lại | từ 20:52 | Còn: XECA lần thứ 19 (20:40:54), Lilog lần thứ 20, 21 (20:40, 20:47) | Cài đặt đủ |

**Khoảng 11:14–15:14 (nhật ký mất) — dấu vết gián tiếp trong cơ sở dữ liệu thử:** mọi thứ do bước cài đặt tạo mới đều được tạo ngay lần khởi
động đầu tiên có mã tương ứng: thiết lập XECA 11:36–11:38, mẫu in 11:38, bộ kết nối 11:38 (bước cuối cùng), thiết lập Gói A 12:57; Lilog: thiết
lập 12:27 và 12:57 (gói lúc đó chỉ có bước thiết lập). Lần khởi động 15:14 chạy cùng mã cài đặt của Gói A, B và không lỗi. Không chứng minh được
các lần khởi động 11:41–15:03 không bỏ bước **cập nhật** (đổi quyền vai trò, đổi ánh xạ mẫu in), vì thời điểm sửa đã bị các lần sau ghi đè.
**Rủi ro còn lại:** kết quả duyệt màn hình Gói B (11:44–12:18; liên quan quyền vai trò Đối soát và bảng giá mặc định). Muốn chắc chắn thì xem lại
màn bảng kê Gói B bằng tài khoản Đối soát trên bản thử hiện tại (đã cài đặt đủ từ 15:14).

### K.7. Hạn chế đã biết của đợt 2

- **Mặt hàng chưa khai quy cách đóng gói thì không in được phiếu xuất kho** ("Dòng …: thiếu quy cách đóng gói") — lỗi có sẵn ở bản đang chạy, không
  đổi trong đợt này (cả khi bật Gói C, phiếu vẫn đòi quy cách). **Xử lý tay** (đã thử 02/12/2026 trên môi trường thử đường nâng cấp):
  1. BTCOM khai quy cách (số đơn vị một thùng) cho mặt hàng trên danh mục sản phẩm Lilog.
  2. Trên Lilog, đưa vận đơn chặng 2 về **Nháp** rồi chuyển lại **Sẵn sàng** — Lilog gửi lại dòng hàng kèm quy cách sang XECA (chỉ được trước bước
     17). Đơn trên XECA quay về **"Chờ đối tác xác nhận"**.
  3. Vận hành đối tác xác nhận lại, gắn lại chuyến, in phiếu xuất kho.
- **Chưa có nút "chạy lại cài đặt" trên màn hình** của gói integ-XECA. Sửa xong lỗi thì phải **khởi động lại Lilog** để cài đặt chạy lại; khung đỏ
  chỉ mất sau lần khởi động đó.
- Thiết lập đã có trong cơ sở dữ liệu không được cập nhật mô tả khi cài đặt (mục K.4).

---

## L. Thử đường nâng cấp từ bản đang chạy (02/12/2026) và mức độ kiểm thử

### L.1. Cách làm

Môi trường chính thức không dựng từ cơ sở dữ liệu trống mà nâng cấp từ bản đang chạy. Đợt 1 **chưa** thử đường này (không có ghi chép nào); lần
này thử cho cả đợt 1 và đợt 2 gộp lại, đúng thứ tự của bản chốt đợt 1 (mục 3) và mục C.3 của tệp này.

- Một cặp cơ sở dữ liệu riêng (`xeca_nangcap_test`, `lilog_nangcap_test`), Postgres và Redis riêng — không đụng hai bản thử chính.
- **Trạng thái ban đầu giống môi trường chính thức:** XECA Kho vận mã `main` (`299e8e6e`), gói `integ-xeca` nhãn `v1.0.0`. Dựng bảng bằng lệnh dựng của
  chính bản `main`; tài khoản cho đủ 11 vai trò mặc định; dữ liệu: kiểm thử tích hợp của bản `main` (đơn ở nhiều trạng thái, lượt phí, hai bảng kê),
  cộng 7 đơn đi qua đúng đường tích hợp Lilog → XECA: chặng 1 ở bước 2, 6, 7 (đã xuất kho, đã in tờ khai), 8, đã nhập kho trung chuyển; chặng 2
  chờ xác nhận và đã gán chuyến.
- **Nâng cấp:** truy vấn quyền Q1–Q3 → XECA: xem trước đồng bộ bảng bằng mã `dot-2/ycbs03` (`b3ae0885`) → đồng bộ → thay ứng dụng → lệnh chuyển đổi
  lượt phí (chạy thử rồi ghi) → khởi động lại lần hai → gói `dot-2/ycbs03` (`745b376`): chép ba migration sang thư mục migration như lệnh cập nhật
  của Lilog, chạy, chạy lại → thay gói → khởi động lại lần hai.

### L.2. Kết quả: đạt, không có lỗi nào

| Hạng mục | Kết quả |
|---|---|
| Xem trước đồng bộ bảng XECA | Đúng bằng mục B.4 (đợt 1) cộng C.4 (đợt 2): thêm `kv_request_line.qty_box`, `box_group`, `kv_charge.voids`; tạo lại bảng tổng hợp; thêm chỉ mục. "Không có lệnh nào làm mất dữ liệu". Xem trước lại sau đồng bộ: không còn dòng nào |
| Bản cũ chạy trên bảng mới (lúc chuyển đổi) | XECA bản `main` vẫn làm được bước 7, mở được màn bảng kê |
| Sáu bước cài đặt XECA (bản mới) | Đủ sáu bước, "hoàn tất", rồi mới mở cổng. Mẫu in tờ khai và phiếu xuất kho được cập nhật ánh xạ ô và tuỳ chọn in (`keep_footer`, `copy_page_total`) |
| Quyền vai trò sau nâng cấp | **Vận hành đối tác:** thêm `kv_statement_partner` (Gói B), `kv_b17_set_packs` (Gói C). **Hỗ trợ:** gỡ `kv_price_partner` một lần, có dòng cảnh báo "gỡ quyền thừa". **Quản trị, Đối soát** và 7 vai trò còn lại: không đổi. Q1 sau phát hành: Quản trị, Hỗ trợ không còn quyền thừa; Q3 có một dòng |
| Thiết lập mới XECA | `driver_events = false`, `pickup_shortage_events = off`, `packs.enabled = false`, `print.invalid_values` mặc định, `roles.manage_migrated` có giờ |
| Lệnh chuyển đổi lượt phí | Chạy thử và ghi cùng số lượt (2 lượt nhập kho tạo mới, 1 lượt giao thành công vô hiệu); chạy lại: 0. Bảng kê Nháp kỳ chưa chốt cập nhật đúng bằng cột "Sau" |
| Migration gói (H, J, C) | Chạy được; chạy lại: "No migrations to run!"; `xeca_link` đủ 7 cột mới. Gói `v1.0.0` vẫn nhận sự kiện bình thường trên bảng đã thêm cột |
| Bước cài đặt của gói (bản mới) | Đủ 11 bước, không bước nào lỗi; `integ.xeca.install_status = {"ok":true,…}`; bốn màn Vận chuyển → XECA không có khung đỏ |
| Thiết lập mới Lilog | `invalid_values` mặc định; `block_invalid_drop`, `require_driver_accepted`, `handover_packs_input`, `block_missing_pack` = `false`; `pickup_shortage_mode = off` |
| Đơn cũ (tạo ở bản cũ) | Đi tiếp được: xuất kho và in tờ khai bằng mẫu mới (2 liên, chân trang "Liên · Trang"), nhận hàng, bàn giao, nhập kho trung chuyển; Lilog gói mới nhập kho đúng. Chi tiết đơn đã xong ở bản cũ mở được |
| Bảng kê cũ | Đối soát và Vận hành đối tác xem dòng, xuất Excel; Đối soát chốt, Vận hành đối tác xác nhận được; Hỗ trợ bị từ chối (đúng thiết kế) |
| Khởi động lại lần hai | XECA và Lilog: không sửa thêm gì (vai trò, mẫu in, thiết lập giữ nguyên cả thời điểm sửa); không có dòng chuyển quyền, gỡ quyền thừa |
| Khoảng giữa: XECA mới, gói còn `v1.0.0` | Tạo yêu cầu, xác nhận (Lilog nhận sự kiện), tài xế nhận việc (không gửi sự kiện mới vì thiết lập tắt), Lilog báo xuất kho, in tờ khai, nhận hàng bước 7, xác nhận đơn chặng 2: chạy bình thường; Lilog 0 sự kiện lỗi |
| Sau nâng cấp đủ hai bên | Đơn mới chặng 1 đi trọn bước 1–12; đơn mới chặng 2 in phiếu xuất kho bằng mẫu mới (chấm phân cách nghìn, chân trang "XK3 · Liên 1 · Trang 1/1") và xuất kho bước 17; Lilog trừ kho đúng. **Lỗi phát hiện sau đó:** cột "Số kiện hàng" của phiếu này in số Lilog dù Gói C còn tắt — khác bản đang chạy; đã sửa (mục C.11) |

**Ba điểm ghi nhận, không phải lỗi nâng cấp:**
1. Phiếu xuất kho chặng 2 của mặt hàng **chưa khai quy cách đóng gói** không in được ("thiếu quy cách đóng gói") — **giống hệt bản `main`** trước
   nâng cấp. Khai quy cách thì in được.
2. Bảng kê Nháp của **chính tháng đang chạy** không được cập nhật tổng sau lệnh chuyển đổi (bản mới chỉ cập nhật bảng kê Tạm tính của tháng hiện
   tại). Trường hợp này chỉ có do kiểm thử tự lập; bản `main` trên môi trường chính thức chỉ lập bảng kê Nháp cho tháng trước vào ngày mùng 1, nên
   bảng kê chưa chốt lúc phát hành là kỳ 11 — đã thử, cập nhật đúng.
3. Bốn sự kiện "dead" trên XECA thuộc đơn giả của kiểm thử tích hợp bản `main` (không có trên Lilog) — tạo trước nâng cấp.

Nhật ký và ảnh chụp trạng thái từng giai đoạn: thư mục làm việc của nhóm phát triển (`nangcap/snap-*.txt`, `nangcap/logs/`).

### L.3. Mức độ kiểm thử

| Phần | Đã kiểm | Chưa kiểm hoặc giới hạn |
|---|---|---|
| Kiểm thử đơn vị | XECA 357 đạt (1 bỏ qua: so tệp mẫu ứng dụng — đạt trên máy Mac; gồm nhóm "Gói C tắt = như bản đang chạy"); gói 263/263 (giờ Việt Nam và giờ quốc tế); ứng dụng 74/74 | — |
| Kiểm thử tích hợp (XECA) | 68/68 lúc làm lại Gói C (01/12) | Chưa chạy lại sau bản bảo vệ bước cài đặt (đang thử Gói C trên bản thử chính) |
| Đường nâng cấp | Mục L.2 | Lilog dùng bản giả lập trên mã XECA Kho vận, không phải mã Lilog thật — đội quản trị Lilog vẫn phải kiểm trên Lilog thử (bản chốt đợt 1, mục 6.1) |
| Duyệt màn hình Gói B ngày 01/12 (khoảng 11:44–12:18) | Người duyệt đã nhận Gói B | **Không còn nhật ký cài đặt** của bản thử lúc đó để đối chiếu (mục K.6). Xem lại màn hình bảng kê trên bản thử đã cài đặt đủ: **chưa xem lại** — điền ngày khi xem xong |

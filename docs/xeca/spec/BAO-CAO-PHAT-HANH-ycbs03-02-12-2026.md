# BÁO CÁO PHÁT HÀNH – Yêu cầu bổ sung số 03 (YCBS-03), bản dùng trước – 02/12/2026 (bản sửa `ycbs03-rc.2` – 03/12/2026)

| | |
|---|---|
| Gửi | Đội kỹ thuật: triển khai XECA Kho vận; triển khai gói integ-XECA lên Lilog; lập trình trong Lilog (mô-đun Vận chuyển, mô-đun Kho, phần lõi) |
| Người lập | Nhóm phát triển XECA (phía XECA không sửa mã Lilog) |
| Đầu mối hỏi đáp và báo kết quả | anh Toàn |
| Bản | **Bản dùng trước** (release candidate, viết tắt rc — bản ứng viên, dùng thử trước khi gắn nhãn chính thức) |

**Nơi lưu:** tệp này nằm trong kho `xecakhovan`, nhánh `phat-hanh/ycbs03-2026-12`, đường dẫn `docs/xeca/spec/BAO-CAO-PHAT-HANH-ycbs03-02-12-2026.md`;
mọi đường dẫn tới tài liệu trong báo cáo bấm được trên GitHub. Đường dẫn mã nguồn (dạng `tệp:dòng`) xem ở phụ lục, mục "Mở mã nguồn trên GitHub".

**Cách đọc:** **mục 0 là bản sửa `ycbs03-rc.2` (03/12/2026) — đội đọc trước**; mục 1 là tóm tắt và các việc chặn phát hành; mục 4 là danh sách việc của đội, đánh số; mục 5 là thứ tự chung. Các mục 2, 3, 6–9 là chi
tiết để tra cứu. Mọi mã commit, số liệu lấy từ lịch sử git của nhánh phát hành và từ các lần chạy kiểm thử ghi ở mục 6; chỗ nào không kiểm lại được
có ghi rõ.

**Một số từ dùng trong báo cáo:**
- **Commit:** một lần lưu thay đổi vào lịch sử mã, có mã nhận diện 8 ký tự (ví dụ `af7a60b7`).
- **Nhánh phát hành, nhãn (tag):** nhánh `phat-hanh/ycbs03-2026-12` cố định mã của bản này; nhãn là tên gắn vào đúng một commit để cài đặt.
- **Migration:** tệp thay đổi cấu trúc bảng cơ sở dữ liệu, chạy bằng lệnh `npm run migrate` của Lilog.
- **Đồng bộ bảng:** lệnh `setup.js db --sync -M xeca-khovan` của XECA Kho vận, tạo hoặc sửa bảng theo mô hình dữ liệu trong mã.
- **Bộ giả lập Lilog:** bản sao mã Lilog chạy ở máy của nhóm phát triển (trong kho `xecakhovan`), có sẵn các phần Lilog đã sửa cho XECA. Không phải Lilog thật.
- **Bước 1–20:** 20 bước của quy trình phối hợp BTCOM → Sao Nghệ → XECA (tài liệu yêu cầu [XECA_URD_QuyTrinh_PhoiHop_BTCOM_SaoNghe_XECA_20Buoc.docx](../XECA_URD_QuyTrinh_PhoiHop_BTCOM_SaoNghe_XECA_20Buoc.docx)).

---

## 0. Bản sửa `ycbs03-rc.2` (03/12/2026) — lệnh chuyển đổi lượt phí tính từ 01/11/2026

**Vì sao.** Quyết định ngày 03/12/2026 của anh Toàn (phụ trách sản phẩm XECA): lệnh chuyển đổi lượt phí tạo lượt nhập kho trung chuyển cho
**mọi mốc nhập kho bước 12 của chặng 1 từ đầu tháng 11/2026** thuộc kỳ chưa chốt. Bản `ycbs03-rc.1` chỉ tạo cho mốc từ 17/11/2026, nên các đơn
nhập kho từ 01/11 đến 16/11 **mất lượt phí**: lượt giao thành công cũ của chúng vẫn bị vô hiệu nhưng không có lượt nhập kho thay.

**Thay đổi trong `ycbs03-rc.2`** (một commit trên nhánh `phat-hanh/ycbs03-2026-12`, ngay sau đầu nhánh cũ; nhãn `ycbs03-rc.1` giữ nguyên):
- `modules/xeca-khovan/lib/charge-convert.js`: mốc nhập kho bước 12 đổi từ 17/11/2026 sang **01/11/2026 00:00 giờ Việt Nam**. Vẫn bỏ qua mọi
  lượt thuộc kỳ đã chốt như cũ. Giữ một mốc cố định (không bỏ hẳn mốc) vì kỳ không có bảng kê nào cũng bị coi là chưa chốt: bỏ mốc sẽ tạo lượt
  phí ngược cho mọi mốc nhập kho của tháng 10/2026 trở về trước.
- `modules/xeca-khovan/scripts/ycbs03-convert-charges.js`: kết quả in thêm hai phần — dòng **"Mốc nhập kho bước 12 được tạo lượt: từ 01/11/2026
  00:00 giờ Việt Nam"** và **"Lượt nhập kho sau chuyển đổi, theo kỳ"** (số lượt, tổng kg của từng kỳ, gồm lượt đã có trước). Chạy thử vẫn không ghi.
- Kiểm thử, [đặc tả Gói B](SPEC-ycbs03-goi-B-bang-ke-thang.md) mục 2.7, [bản chốt đợt 1](CHOT-DOT-1-ycbs03.md) mục 6.
- **Không** đổi bảng dữ liệu, thiết lập, màn hình, quyền, mẫu in. Gói integ-XECA **không đổi** (vẫn `v2.1.0-rc.1` / `v2.1.0`). Mã ứng dụng đang chạy
  (ghi lượt phí khi nhập kho, bảng kê) giữ nguyên; chỉ lệnh chuyển đổi chạy một lần là khác.

**Đội kỹ thuật làm theo thứ tự** (thay cho A12–A13 của bản `ycbs03-rc.1`):

| Số | Làm gì | Đạt khi | Lệnh / tra |
|---|---|---|---|
| R1 | Giữ việc A7: Đối soát **chưa chốt kỳ 11/2026** tới khi xong R5. Nếu đã có bên chốt kỳ 11, **dừng, báo anh Toàn** trước khi làm tiếp (lệnh sẽ bỏ qua bên đó) | Đối soát xác nhận | `SELECT relation, party, status FROM kv_statement WHERE period = '2026-11' ORDER BY 1, 2;` — chỉ có `draft` / `provisional` |
| R2 | **Triển khai `ycbs03-rc.2`** bằng `deploy/gcp/deploy.sh` (như A9). Bản này không đổi bảng: chạy thử đồng bộ bảng **không có lệnh nào**; có lệnh bất kỳ thì **dừng** | Kết quả chạy thử đồng bộ bảng rỗng; nhật ký khởi động đủ sáu dòng "xong bước" rồi "server listening" (như A10) | [deploy/gcp/README.md](../../../deploy/gcp/README.md) |
| R3 | **Chạy thử lại** lệnh chuyển đổi (không `--apply`): `deploy/gcp/setup-job.sh 'node modules/xeca-khovan/scripts/ycbs03-convert-charges.js'` | In "CHẠY THỬ — KHÔNG GHI" **và** dòng "Mốc nhập kho bước 12 được tạo lượt: từ 01/11/2026 00:00 giờ Việt Nam". Không có dòng này là ảnh cũ: **dừng** | — |
| R4 | **Gửi anh Toàn trước khi ghi thật:** toàn văn kết quả R3 (số lượt tạo, vô hiệu, bỏ qua; dòng "kỳ 2026-11: … lượt, … kg"; bảng trước / sau từng bên) **kèm kết quả truy vấn đối chiếu dưới bảng này**. Dự kiến trên dữ liệu thật kỳ 2026-11: **10 lượt nhập kho, khoảng 11.359,6 kg** (số chính xác theo số thực nhập). Số lượt, tổng kg của R3 phải bằng số dòng có `kg > 0`, tổng cột `kg` của truy vấn | Anh Toàn nhận đủ | Truy vấn dưới bảng |
| R5 | **Chỉ khi anh Toàn đồng ý bằng văn bản:** `deploy/gcp/setup-job.sh 'node modules/xeca-khovan/scripts/ycbs03-convert-charges.js --apply --yes'`, rồi làm A14 (kiểm tổng tiền kỳ 11 từng bên) và báo Đối soát được chốt kỳ 11 | In "ĐÃ GHI"; số lượt bằng R3; A14 đạt | Mục 4A, A14 |

Truy vấn đối chiếu cho R4 — **chỉ đọc**, chạy trên cơ sở dữ liệu XECA chính thức; liệt kê mọi mốc nhập kho bước 12 của chặng 1 trong kỳ 2026-11 (giờ
Việt Nam), khối lượng theo số thực nhập, cách lấy thời điểm giống hệt lệnh chuyển đổi. Dòng `kg = 0` (nhập 0 cả đơn) lệnh bỏ qua, không tạo lượt:

```sql
BEGIN READ ONLY;
SELECT r.code,
       to_char(cp.at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD HH24:MI') AS nhap_kho_gio_vn,
       round(sum(cl.qty * COALESCE(l.unit_weight, CASE WHEN l.qty > 0 THEN l.weight / l.qty ELSE 0 END)), 1) AS kg,
       EXISTS (SELECT 1 FROM kv_charge c WHERE c.request = r.id AND c.kind = 'stock_in') AS da_co_luot_nhap_kho
  FROM kv_request r
  JOIN LATERAL (SELECT cp.id, CASE WHEN cp.clock_flag OR cp.client_time IS NULL THEN cp.server_time ELSE cp.client_time END AS at
                  FROM kv_checkpoint cp WHERE cp.request = r.id AND cp.step = 12 AND cp.action = 'stock_in'
                 ORDER BY cp.server_time, cp.id LIMIT 1) cp ON true
  JOIN kv_checkpoint_line cl ON cl.checkpoint = cp.id
  JOIN kv_request_line l ON l.id = cl.request_line
 WHERE r.leg = 1 AND cp.at >= '2026-10-31T17:00:00Z' AND cp.at < '2026-11-30T17:00:00Z'
 GROUP BY r.id, r.code, cp.at
 ORDER BY cp.at, r.code;
ROLLBACK;
```

**Nếu đã ghi thật (A13) bằng `ycbs03-rc.1`:** vẫn làm R2–R5. Lệnh chạy lại không tạo trùng, không vô hiệu trùng: chỉ tạo thêm lượt nhập kho còn
thiếu (mốc 01/11–16/11); cột "Trước" khi đó là số đã ghi bằng `ycbs03-rc.1`.

**Quay lui:** `deploy/gcp/deploy.sh --rollback` về ảnh `ycbs03-rc.1` chỉ đổi ảnh (bản này không đổi bảng). Lượt phí đã ghi ở R5 giữ nguyên; gỡ thì
theo Ghi chú đợt 1 mục B.7.

**Kiểm thử bản sửa** (03/12/2026, vùng chứa Linux, ảnh thử `xeca-khovan:local-test` gắn mã `ycbs03-rc.2`): kiểm thử đơn vị XECA Kho vận 358 đạt,
1 bỏ qua (như mục 6); kiểm thử tích hợp bảng kê `it_statement.js` trên bản sao riêng cơ sở dữ liệu thử: **24/24 đạt** — mốc nhập kho đúng 00:00
ngày 01/11 có lượt, ngày 10/11 (trước mốc cũ) có lượt, 23:59:59 ngày 31/10 không có lượt và không vào danh sách bỏ qua; kỳ đã chốt vẫn bỏ qua; chạy
hai lần không trùng. Cùng bộ kiểm thử với mốc cũ 17/11: 3 bài hỏng (kiểm thử bắt được lỗi). Truy vấn đối chiếu R4 đã thử trên dữ liệu thử (ranh
giới 00:00 ngày 01/11, 23:59 ngày 30/11, giờ máy điện thoại): khớp cách tính của lệnh. **Chưa chạy trên dữ liệu thật** — số 10 lượt / khoảng
11.359,6 kg chờ R3–R4.

---

## 1. Tóm tắt

**Bản này gồm** toàn bộ đợt 1 và phần đã làm của đợt 2 YCBS-03:
- XECA Kho vận: phiếu xuất kho và tờ khai mới; bảng kê tháng tính theo số nhập kho ở bước 12; báo Lilog khi tài xế XECA nhận việc; tài xế báo thiếu
  ở bước 7; tin Telegram; sửa lỗi phân quyền; máy chủ dừng khởi động khi bước cài đặt lỗi; số kiện lấy từ Lilog (có mã nhưng **đang tắt**).
- Gói integ-XECA **2.1.0** trên Lilog: kiểm và nhập đè người nhận chặng 2; bốn thẻ và ba nút cho đơn bị từ chối; chỉ xuất kho khi tài xế XECA đã
  nhận việc; duyệt nhập lại khi tài xế báo thiếu; xem chi tiết đơn hàng; lệnh xuất hai bản kê; khung đỏ khi cài đặt gói lỗi; số kiện (**đang tắt**).

**Lấy từ đâu:**

| Kho | Nhánh phát hành | Nhãn | Commit | So với bản đang chạy |
|---|---|---|---|---|
| `xecakhovan` (XECA Kho vận) | `phat-hanh/ycbs03-2026-12` | **`ycbs03-rc.2`** (thay `ycbs03-rc.1` = `af7a60b7`; mục 0) | `e63a46a1` (nhãn; đầu nhánh có thêm commit chỉ tài liệu — phụ lục) | Bản trước YCBS-03: `299e8e6e`; 49 commit mã và tài liệu tới `ycbs03-rc.1` |
| `integ-XECA` (gói Lilog) | `phat-hanh/ycbs03-2026-12` | `v2.1.0-rc.1` (Lilog thử); `v2.1.0` sẽ gắn trên cùng commit | `66fa993b` | nhãn `v1.0.0` (= `8a5d941`); 30 commit |

GitHub: `toanduc1993-cmd/xecakhovan`, `toanduc1993-cmd/integ-XECA`. Nhánh `main` của `xecakhovan` **đang ở `5149a7a4`** do đội kỹ thuật
gộp khi triển khai (đi tiến thẳng từ `299e8e6e`; `5149a7a4` = `ycbs03-rc.1` + ba commit chỉ tài liệu, là đầu nhánh phát hành trước bản sửa
`ycbs03-rc.2`). **`main` chưa có bản sửa `ycbs03-rc.2`**: triển khai từ nhãn `ycbs03-rc.2`, không từ `main`.

**Nhãn của gói trên Lilog:** Lilog thử cài **`v2.1.0-rc.1`**. Khi 27 việc kiểm ở bảng 4B.1 đạt và C7, C8 xong, đội báo anh Toàn; **phía XECA gắn nhãn
`v2.1.0` trên cùng commit `66fa993b`**. **Lilog chính thức chỉ cài `v2.1.0`**, không cài bản `-rc`.

**Thứ tự phát hành bắt buộc: XECA Kho vận trước, gói integ-XECA sau.** XECA bản cũ từ chối dữ liệu mới của gói (trường lạ), gói bản cũ từ chối
các sự kiện mới của XECA và làm kẹt các sự kiện sau của cùng đơn. Đã thử khoảng giữa (XECA mới, gói còn `v1.0.0`): chạy bình thường (mục 6).

**Việc phải xong trước khi phát hành (chặn):**
1. Đội xác nhận trên Lilog thật mọi hàm Lilog mà gói gọi (mục 4C, việc C7, C8) và kiểm trên Lilog thử 27 việc ở bảng 4B.1; phía XECA gắn nhãn `v2.1.0`.
2. Ba truy vấn chỉ đọc của Gói B, gán tài khoản đối tác / BTCOM, truy vấn quyền Q1–Q3, kiểm mẫu in đang dùng, ghép nhóm Telegram (4A, việc A1–A6).
3. Báo Đối soát không chốt kỳ 11/2026; Ban sản phẩm báo trước đối tác và BTCOM rằng tiền kỳ 11 sẽ đổi (A7, A8).
4. Lệnh chuyển đổi lượt phí: **chạy thử bằng `ycbs03-rc.2`, gửi anh Toàn (phụ trách sản phẩm XECA) tổng tiền kỳ 11 trước và sau theo từng bên và số lượt, kg nhập kho, chỉ ghi thật khi được đồng ý** (mục 0, R1–R5; thay A12–A13).

**Không nằm trong bản này:**
- **Ứng dụng tài xế 1.2.0** (nhánh `dot-2/ycbs03` của `App-drive`, chỉ để sao lưu). Máy chủ mới dùng với **ứng dụng 1.1.0 đang chạy**; phiên bản
  tối thiểu không nâng.
- **Gói C – số kiện:** có mã ở cả hai bên nhưng **ba thiết lập để tắt**; khi tắt, màn hình, bản in như bản đang chạy (mục 2.8). Chưa nghiệm thu.
- Gói D, phần còn lại của Gói I, Gói E, Gói F (mục 8).

| Vai trò | Số đầu việc | Việc chặn phát hành |
|---|---|---|
| (1) Triển khai XECA Kho vận — mục 4A | 30 (A1–A30) | A1–A8 trước phát hành; A12–A13 (chuyển đổi lượt phí, cần đồng ý) trước khi Đối soát chốt kỳ 11 |
| (2) Triển khai gói integ-XECA — mục 4B | 18 (B1–B18) | B1–B4 (Lilog thử, 27 việc kiểm) trước phát hành chính thức; B7 chỉ cài nhãn `v2.1.0`; B5 (hai bản kê) trước khi bật chặn điểm giao sai |
| (3) Lập trình trong Lilog — mục 4C | 8 (C1–C8) | **C7** (17 hàm gói gọi trực tiếp, xác nhận bằng việc kiểm 4B.1; bổ sung hàm thiếu) và **C8** chặn phát hành. C1–C6 không chặn |

---

## 2. Đã làm trên XECA Kho vận

### 2.1. Phiếu xuất kho và tờ khai gửi hàng (Gói A)
Phiếu xuất kho (bước 17, 03 liên) và tờ khai gửi hàng (bước 7, 02 liên) in khổ A4 ngang, phông Tinos đóng gói sẵn trong ảnh máy chủ (đủ tiếng Việt
có dấu), 15 dòng hàng một trang, khối chữ ký luôn cùng trang, chân trang "<mã phiếu> · Liên n · Trang x/y". Ô Giá, Tiền, Tổng tiền in đúng
(sửa lỗi đang có trên môi trường chính thức, mục 7). Người nhận tách họ tên và số điện thoại; giá trị giữ chỗ ("Không có", "0", "-"…) bị chặn in
và nêu chỗ sửa. Bỏ cột "Mã vụ việc".

### 2.2. Bảng kê tháng (Gói B)
Lượt phí chính phát sinh khi **nhập kho trung chuyển (bước 12), theo số thực nhập**; giao thành công ở bước 18 không còn tính phí; giao lại từ lần 2
và trả về kho vẫn tính. Kỳ tháng hiện tại luôn có bảng kê **Tạm tính**, cập nhật mỗi 2 phút; kỳ trước tự lập **Nháp** theo giờ Việt Nam (lỡ ngày
01 thì tự bù). Mỗi đối tác chỉ thấy bảng kê của mình, BTCOM chỉ thấy chủ hàng mình, Đối soát thấy tất cả, Quản trị không xem bảng kê. Có bộ lọc,
cột mới (số tờ khai, phiếu chuyển kho, kho trung chuyển), xuất Excel, tin Telegram khi chốt. Lệnh chuyển đổi một lần đổi lượt phí cũ của các kỳ
chưa chốt sang cách tính mới.

### 2.3. Báo tài xế XECA nhận việc (Gói H, phương án A)
Khi tài xế XECA nhận việc (bước 6), XECA báo Lilog; Lilog chỉ cho "Xuất kho XECA" sau thời điểm đó (khi bật thiết lập). Tránh lệch tồn khi thủ kho
xuất kho trước khi có tài xế (mục 7). Lệnh gửi bù cho các đơn đang ở bước 6 lúc bật.

### 2.4. Tài xế báo thiếu ở bước 7 (Gói J)
Tài xế XECA nhận ít hơn số đã xuất (có ảnh) thì XECA báo Lilog và khoá nhận hàng tới khi Lilog cập nhật số xuất kho; nhận được "Không đồng ý"
từ Lilog thì mở khoá; mọi dòng bằng 0 thì cho BTCOM huỷ đơn; cảnh báo sau 15 phút nếu Lilog chưa trả lời.

### 2.5. Thông báo Telegram
Nhóm vận hành XECA, nhóm của từng kho trung chuyển, nhóm BTCOM: đối tác từ chối đơn (ngay), nhắc hằng ngày sau 02 ngày làm việc, Lilog từ chối
sự kiện, báo thiếu, chốt bảng kê, cảnh báo thiếu phông. **Chưa gửi thật lần nào** (mục 6).

### 2.6. Sửa lỗi phân quyền
Vai trò Quản trị và Hỗ trợ bị thêm quyền ở mỗi lần khởi động (lỗi có sẵn). Bản này chuyển quyền cũ `kv_manage` một lần cho mỗi cơ sở dữ liệu,
tự gỡ quyền thừa một lần (có dòng cảnh báo trong nhật ký), và ghi dấu `xeca-khovan.roles.manage_migrated`.

### 2.7. Dừng khởi động khi bước cài đặt lỗi
Sáu bước cài đặt có tên (thiết lập → mẫu in tờ khai → mẫu in phiếu xuất kho → bảng giá mặc định → quyền vai trò → bộ kết nối mặc định). Cổng web
chỉ mở sau khi đủ sáu bước. Bước nào lỗi (không phải lỗi kết nối tạm thời): **không mở cổng, thoát mã 1**, nhật ký nêu bước và lỗi gốc; trên
môi trường chính thức bản cũ vẫn phục vụ vì có kiểm tra sẵn sàng (mục 4A, việc A30).

### 2.8. Số kiện lấy từ Lilog (Gói C) — đang tắt
Khi bật: số kiện Lilog (có phần lẻ, ví dụ 2,08) hiện trên web, ứng dụng 1.2.0, tờ khai, phiếu xuất kho, bảng kê; tài xế đếm theo "Tổng số kiện thực
giao". **Khi tắt (mặc định của bản này):** phiếu xuất kho in "x thùng + y lẻ" như bản đang chạy (đã so từng ô với bản đang chạy), tờ khai không
có dòng số kiện, không có nút "Tổng số kiện thực giao". Khác biệt còn lại khi tắt chỉ ở dữ liệu nền (cột mới được ghi số của Lilog), màn Thiết lập
và màn Vai trò (một quyền mới) — danh sách đủ: [Ghi chú đợt 2](GHI-CHU-PHAT-HANH-ycbs03-dot-2.md) mục C.11.

### 2.9. Bảng thay đổi

**Cơ sở dữ liệu XECA** (đồng bộ bảng khi phát hành; đã thử trên đường nâng cấp ngày 02/12, kết quả đúng như dưới):

| Thay đổi | Gói | Ghi chú |
|---|---|---|
| Thêm cột `kv_charge.voids` (UUID) | B | Lượt vô hiệu trỏ lượt bị vô hiệu |
| Chỉ mục duy nhất `kv_charge_stock_in_unique`, `kv_charge_void_unique` | B | Chống ghi trùng lượt |
| Chỉ mục duy nhất `kv_statement_relation_party_period_unique` | B | Chống lập trùng bảng kê; đang có bảng kê trùng thì chưa tạo, đồng bộ vẫn chạy |
| Tạo lại bảng tổng hợp `kv_mv_charge_month` và hai chỉ mục | B, C | Bảng dẫn xuất từ `kv_charge`, không mất dữ liệu; chặn màn Bảng kê vài giây — phát hành ngoài giờ |
| Thêm cột `kv_request_line.qty_box` NUMERIC(15,4), `box_group` VARCHAR(50) | C | Số kiện Lilog; được ghi cả khi Gói C tắt |
| Dữ liệu ghi khi khởi động / chạy lệnh | A, B, H, J, C, sửa quyền | Thiết lập mới; quyền vai trò; mẫu in mặc định (ánh xạ ô, `keep_footer`, `copy_page_total`); lượt phí qua lệnh chuyển đổi; bảng kê Tạm tính |

Không có lệnh xoá cột, xoá bảng. **Quay lui: không chạy đồng bộ bảng bằng ảnh cũ** (ảnh cũ sẽ xoá các cột mới).

**Thiết lập mới XECA** (tự tạo khi khởi động):

| Thiết lập | Mặc định | Giá trị đích | Điều kiện bật |
|---|---|---|---|
| `xeca-khovan.print.invalid_values` | `Không có\|Không\|0\|N/A\|-\|.` | Giống `integ.xeca.invalid_values` của Lilog | Không cần bật |
| `xeca-khovan.lilog.driver_events` | `false` | `true` | Gói đã cài và chạy migration Gói H (A21) |
| `xeca-khovan.lilog.pickup_shortage_events` | `off` | `approve` | Gói đã cài và chạy migration Gói J (A23). **Luôn cùng giá trị** với `integ.xeca.pickup_shortage_mode` |
| `xeca-khovan.packs.enabled` | `false` | Giữ `false` ở bản này | Gói C chưa nghiệm thu |
| `xeca-khovan.roles.manage_migrated` | (hệ thống tự ghi giờ) | — | Không sửa, không xoá (chỉ xoá khi quay lui, A29) |

Quyền mới: `kv_b17_set_packs` (Gói C) tự thêm vào vai trò "XECA - Vận hành đối tác"; không dùng được khi Gói C tắt.

**Lệnh chạy một lần** (môi trường chính thức chạy qua `deploy/gcp/setup-job.sh '<lệnh>'`):

| Lệnh | Việc | Chạy thử / ghi thật |
|---|---|---|
| `node modules/xeca-khovan/scripts/ycbs03-convert-charges.js` | Chuyển lượt phí các kỳ chưa chốt sang cách tính bước 12, cập nhật bảng kê Nháp / Tạm tính | Mặc định chạy thử (in "CHẠY THỬ — KHÔNG GHI", bảng trước / sau từng kỳ, từng bên); ghi thật: thêm `--apply --yes`. Chạy lại không tạo trùng |
| `node modules/xeca-khovan/scripts/ycbs03-send-driver-accepted.js` | Gửi bù sự kiện "tài xế XECA nhận việc" cho đơn chặng 1 đang ở bước 6 | Mặc định chạy thử; ghi thật: `--apply --yes`. Không gửi trùng |

**Thay đổi ngoài `modules/xeca-khovan`:**

| Tệp | Thay đổi | Commit |
|---|---|---|
| `core/db/models/excel-worker.js` (bộ in của lõi, 25 dòng thêm) | Tuỳ chọn mẫu in `keep_footer` (giữ khối chữ ký cùng trang), `copy_page_total` (tổng số trang theo từng liên). Mặc định tắt; mẫu in khác không đổi | `8e7d788a`, `2d633ff8` |
| `Dockerfile` | Cài `fontconfig`, chép phông Tinos, kiểm `fc-list` khi dựng ảnh | `265fe779` |
| `.dockerignore` | Bỏ hai tệp cấu hình chỉ có ở máy thử (`config/xeca-test.js`, `config/lilog-sim.js` — không có trong kho, theo thiết kế) và thư mục `packages/integ-xeca` khỏi ảnh | `04d9471a`, `265fe779` |
| `package.json` | Lệnh kiểm thử tích hợp chạy tuần tự | `04d9471a` |

---

## 3. Đã làm trên gói integ-XECA (phiên bản 2.1.0)

### 3.1. Theo góc nhìn người dùng Lilog
- **Kiểm và nhập đè người nhận (chặng 2):** khi tạo lệnh giao chặng 2, gói kiểm bốn ô bắt buộc của điểm giao (tên, địa chỉ, người nhận, số điện thoại),
  chặn giá trị giữ chỗ; người dùng nhập đè họ tên, số điện thoại ngay trên màn hình (không sửa danh mục khách hàng). Chặn hay chỉ cảnh báo theo
  thiết lập `integ.xeca.block_invalid_drop`.
- **Bốn thẻ và ba nút:** màn "Vận đơn gửi XECA" chia bốn thẻ (chờ đối tác xác nhận, đã xác nhận, đối tác từ chối, chưa gửi / đã huỷ) có số đếm. Đơn
  bị từ chối có ba nút: **Huỷ**, **Sửa và gửi lại**, **Gửi lại không sửa**. Nút "Gửi lại" chỉ có khi lần gửi gần nhất bị lỗi; nút ẩn theo quyền.
- **Chỉ xuất kho khi tài xế XECA đã nhận việc:** khi bật `integ.xeca.require_driver_accepted`, nút "Xuất kho XECA" chỉ hiện sau bước 6; có cảnh báo
  lệch kho và nút "Gửi lại báo xuất kho".
- **Duyệt nhập lại:** tài xế báo thiếu ở bước 7 → thủ kho bấm "Duyệt nhập lại" (Lilog lập phiếu nhập trả `XECA-NL-<vận đơn>-<lần>` vào đúng lô,
  hạn dùng, vị trí) hoặc "Không đồng ý" (bắt buộc lý do). Chế độ theo `integ.xeca.pickup_shortage_mode`.
- **Xem chi tiết đơn hàng:** bấm dòng vận đơn → hàng hoá, khối lượng, lô / hạn dùng, điểm đến, người nhận (chỉ đọc).
- **Lệnh xuất hai bản kê** (chỉ đọc): điểm giao sai; mặt hàng thiếu quy cách đóng gói — để BTCOM sửa dữ liệu trước khi bật chặn.
- **Khung đỏ khi cài đặt gói lỗi:** gói không bao giờ làm Lilog ngừng khởi động; bước lỗi được ghi lại, mọi màn Vận chuyển → XECA hiện khung đỏ
  "Gói tích hợp XECA cài đặt chưa hoàn tất: bước … lỗi. Báo quản trị Lilog.", báo chuông người có quyền `integ_xeca_manage` và tài khoản quản trị.
- **Số kiện, tổng số kiện thực giao (Gói C) — đang tắt:** ô "Tổng số kiện thực giao" cạnh "Xuất kho XECA", cột số kiện trong chi tiết đơn hàng, chặn
  mặt hàng thiếu quy cách — chỉ khi bật thiết lập.

### 3.2. Migration (thư mục `migrations/` của gói; chép sang Lilog bằng lệnh cập nhật của Lilog)

| Tệp | Thay đổi |
|---|---|
| [`1796113476493_integ-xeca-ycbs03-goi-h.js`](https://github.com/toanduc1993-cmd/integ-XECA/blob/v2.1.0-rc.1/migrations/1796113476493_integ-xeca-ycbs03-goi-h.js) | Thêm cột `xeca_link.accepted_at`, `rejected_at`, `reject_reason`, `driver_accepted_at`, `ship_report_error`; chỉ mục `xeca_link_xeca_status_index`. **Có một câu cập nhật dữ liệu:** `UPDATE xeca_link SET ship_report_error = last_error WHERE ship_report_error IS NULL AND leg = 1 AND shipped_report_no > 0 AND last_error LIKE 'BÁO XUẤT KHO:%'` (chép lỗi báo xuất kho cũ sang cột cảnh báo lệch kho; chỉ chép khi cột còn trống) |
| [`1796300000000_integ-xeca-ycbs03-goi-j.js`](https://github.com/toanduc1993-cmd/integ-XECA/blob/v2.1.0-rc.1/migrations/1796300000000_integ-xeca-ycbs03-goi-j.js) | Thêm cột `xeca_link.shortage` (JSONB) |
| [`1796400000000_integ-xeca-ycbs03-goi-c.js`](https://github.com/toanduc1993-cmd/integ-XECA/blob/v2.1.0-rc.1/migrations/1796400000000_integ-xeca-ycbs03-goi-c.js) | Thêm cột `xeca_link.handover_packs` (INTEGER) |

Mọi câu dùng `IF NOT EXISTS`; chạy lại không lỗi (đã thử ngày 02/12: lần hai báo "No migrations to run!").

### 3.3. Thiết lập mới phía Lilog (tự tạo khi khởi động Lilog)

| Thiết lập | Mặc định | Giá trị đích | Điều kiện bật |
|---|---|---|---|
| `integ.xeca.invalid_values` | `Không có\|Không\|0\|N/A\|-\|.` | Giống `xeca-khovan.print.invalid_values` | Không cần bật |
| `integ.xeca.block_invalid_drop` | `false` | `true` | BTCOM sửa xong dữ liệu theo hai bản kê (B5) |
| `integ.xeca.require_driver_accepted` | `false` | `true` | Lilog đã nhận sự kiện "tài xế nhận việc" của mọi đơn đang ở bước 6 (B11) |
| `integ.xeca.pickup_shortage_mode` | `off` | `approve` | Lilog đã nhận một lần báo thiếu thử (B13). **Cùng giá trị** với XECA |
| `integ.xeca.handover_packs_input` | `false` | Giữ `false` ở bản này | Gói C chưa nghiệm thu |
| `integ.xeca.block_missing_pack` | `false` | Giữ `false` ở bản này | Gói C chưa nghiệm thu |
| `integ.xeca.install_status` | (gói tự ghi) | — | Không sửa tay |

### 3.4. Quyền cần có của từng vai trò trên Lilog
Gói không thêm quyền mới so với `v1.0.0`. Quyền của gói: `integ_xeca_view` (xem), `integ_xeca_create` (tạo yêu cầu, ba nút của đơn bị từ chối),
`integ_xeca_manage` (gửi lại, xử lý lỗi tích hợp, nhận chuông khi cài đặt lỗi), `integ_xeca_lot_approve` (duyệt đề xuất đổi lô), `integ_xeca_ship`
(xuất kho, in tờ khai, nhập lại phần chênh, duyệt nhập lại).

| Vai trò | Cần có |
|---|---|
| Vận hành BTCOM (tạo yêu cầu) | `integ_xeca_view`, `integ_xeca_create`; `wh_inv_create` / `wh_inv_itf` tại kho nguồn; `wh_inv_ship` tại kho trung chuyển (giữ lô chặng 2); `tp_create_torder`, `tp_status_20`; được gán chủ hàng BTCOM |
| Thủ kho kho tổng (bước 7) | `integ_xeca_view`, `integ_xeca_ship`; được gán chủ hàng của vận đơn; `wh_inv_ship` tại **kho tổng** (được gán kho với vai trò có quyền xuất kho, hoặc quyền "Gắn tất cả các kho") |
| Quản trị tích hợp | `integ_xeca_manage` (và quản trị Lilog) |
| Tài khoản dịch vụ `svc-xeca` | Do lệnh `scripts/setup-xeca.js` của gói tạo: vai trò "XECA - tài khoản dịch vụ", gán kho nguồn, kho trung chuyển, chủ hàng. Chế độ tự nhập lại (`auto`) cần thêm gán vào mọi kho tổng (mục 4D) |
| Người nhập kho tại kho trung chuyển | `wh_inv_close_shortage` để "Chốt chênh lệch" (mục 4C, C1) |

### 3.5. Gói đọc và ghi gì trên bảng của Lilog
Gói **không ghi thẳng** (bằng câu SQL) vào bảng của Lilog lúc chạy; mọi thay đổi trên kho và vận đơn đi qua hàm của Lilog. (Riêng lệnh cài đặt
`scripts/setup-xeca.js` có ghi: tạo tài khoản dịch vụ, vai trò, nhà vận chuyển, kho trung chuyển — chạy một lần.) Số dòng là của gói tại `66fa993b`.

| Thao tác người dùng / sự kiện | Hàm Lilog gói gọi | Ở gói |
|---|---|---|
| Tạo yêu cầu XECA (chặng 1, chặng 2) | `wh.inventory.write` (phiếu chuyển kho / phiếu xuất), `wh.inventory.hold` (giữ lô chặng 2), `tp.order.write` (dòng có `wh_sources`), `tp.order.ready` | `lib/create-request.js:243, 245, 306, 311, 466` |
| "Xuất kho XECA" (bước 7) | `wh.inventory.ship` (theo từng vị trí), `product.get_base_unit` | `lib/ship-out.js:156, 158` |
| "Nhập lại phần chênh", "Duyệt nhập lại", nhập lại tự động (Gói J) | `wh.inventory.write` (phiếu nhập trả loại 12, kho nguồn "blackhole") + `wh.inventory.receive` | `lib/ship-out.js:212, 219`; `lib/shortage.js:95` |
| Nút "Huỷ" đơn bị từ chối | `tp.order.reset_status` (về Nháp), `tp.order.cancel`, `wh.inventory.release` (nhả lô), `wh.inventory.cancel` (huỷ dòng phiếu do gói tạo) | `lib/cancel-rejected.js:81, 85, 91, 97` |
| "Sửa và gửi lại" | `tp.order.reset_status` | `lib/cancel-rejected.js:116` |
| Duyệt đề xuất đổi lô | `wh.inventory.release` | `models/xeca.lot.proposal.js:49` |
| "Chốt chênh lệch" | `wh.inventory.close_shortage` (trang gọi thẳng) | `views/links.pug:85, 332` |
| Sự kiện XECA nhập kho trung chuyển (bước 12) | `wh.inventory.receive` | `lib/handlers.js:346` |
| Sự kiện XECA xuất kho trung chuyển (bước 17) | `wh.inventory.ship` | `lib/handlers.js:374` |
| Bưu điện nhận thiếu / từ chối | `wh.inventory.write` (phiếu nhập trả nháp) | `lib/handlers.js:394` |
| Sự kiện đổi trạng thái (nhận hàng, nhập kho, xuất, giao, trả, hoàn tất) | `tp.order._update_status` | `lib/handlers.js:186` |
| Mọi sự kiện, thao tác | `tp.order.history.write` (lịch sử loại `xeca`), `sys.notification.write` (chuông) | `lib/handlers.js:129`; `models/xeca.link.js:274, 289` |
| Cài đặt gói | `res.setting.write` (chỉ thêm, không ghi đè) | `index.js:66`; `lib/install.js:83` |

**Bảng Lilog gói chỉ đọc bằng SQL:** `wh_inventory`, `wh_inventory_line` (`org_line_id`, `qty_box`, `batch_id`, `loc_from`, `qty_instock`, `status`),
`wh_inventory_line_out`, `wh_inventory_buyer`, `wh_customer`, `rt_customer_ext` (của mô-đun Tuyến — thiếu thì chặng 2 lỗi), `tp_order`,
`tp_order_line`, `tp_order_wh`, `tp_carrier` (`provider = 'xeca'`), `product` (`items_per_box`), `product_units`, `res_address`, `wh_warehouse`
(`type = 'blackhole'`), `wh_warehouse_user`, `wh_storer_user`, `account`, `account_role`, `role`, `res_setting`, `sys_service_provider`.

---

## 4. ĐỘI KỸ THUẬT CẦN LÀM GÌ

Mỗi việc có số; cột "Tra" chỉ tệp và mục có câu lệnh, truy vấn đầy đủ. "Ghi chú đợt 1" là [GHI-CHU-PHAT-HANH-ycbs03-dot-1.md](GHI-CHU-PHAT-HANH-ycbs03-dot-1.md),
"Ghi chú đợt 2" là [GHI-CHU-PHAT-HANH-ycbs03-dot-2.md](GHI-CHU-PHAT-HANH-ycbs03-dot-2.md), cùng thư mục với báo cáo này.

### 4A. Triển khai XECA Kho vận

Đánh số theo đúng thứ tự thực hiện.

**Trước phát hành**

| Số | Làm gì | Khi nào | Đạt khi | Lệnh / tra |
|---|---|---|---|---|
| A1 | Ba truy vấn chỉ đọc của Gói B trên cơ sở dữ liệu XECA chính thức: lượt phí kỳ 2026-11, múi giờ máy chủ, bảng giá 1.508 / 1.400 | Trước phát hành | Kết quả gửi Ban sản phẩm, Đối soát | [Đặc tả Gói B](SPEC-ycbs03-goi-B-bang-ke-thang.md) mục 7 |
| A2 | Gán kho trung chuyển cho mọi tài khoản "XECA - Đối tác xem", "XECA - Vận hành đối tác"; gán chủ hàng cho mọi tài khoản "XECA - BTCOM xem" (chưa gán thì sau phát hành thấy màn bảng kê trống) | Trước phát hành | Hai truy vấn kiểm trả **không dòng nào** | Ghi chú đợt 1 mục B.3 |
| A3 | Truy vấn bảng kê trùng | Trước phát hành | Không dòng; có thì báo Đối soát | Ghi chú đợt 1 mục B.3 |
| A4 | Truy vấn quyền Q1, Q2, Q3 (một khối `BEGIN READ ONLY … ROLLBACK`), lưu kết quả | Trước phát hành | Quản trị / Hỗ trợ không có quyền bước (`kv_bNN_…`); Q3 không có dòng. Có quyền bước: **dừng**, báo anh Toàn. Tài khoản Quản trị / Hỗ trợ đang gán kho trung chuyển: báo Đối soát | Ghi chú đợt 1 mục Q.3 |
| A5 | Kiểm mẫu in đang dùng (truy vấn chỉ đọc) | Trước phát hành | Biết có phải tải tay mẫu mới không (A20) | Ghi chú đợt 1 mục A.3 bước 2 |
| A6 | Ghép nhóm Telegram: nhóm vận hành XECA, nhóm từng kho trung chuyển, nhóm BTCOM; khai người nhận, số điện thoại của từng kho trung chuyển cho tờ khai | Trước phát hành | Gửi được tin thử | Ghi chú đợt 1 mục H.10; [Bản chốt đợt 1](CHOT-DOT-1-ycbs03.md) mục 4 |
| A7 | Báo Đối soát **không chốt kỳ 11/2026** tới khi xong A14 | Trước phát hành | Đối soát xác nhận | Ghi chú đợt 1 mục B.2 bước 1 |
| A8 | Ban sản phẩm báo trước đối tác và BTCOM: **tiền kỳ 11/2026 sẽ đổi** sau lệnh chuyển đổi | Trước phát hành | Đã báo | Ghi chú đợt 1 mục B.1 |

**Phát hành**

| Số | Làm gì | Khi nào | Đạt khi | Lệnh / tra |
|---|---|---|---|---|
| A9 | Phát hành **ngoài giờ (trước 07:00 hoặc sau 19:00)** từ nhãn `ycbs03-rc.2` (đã phát hành `ycbs03-rc.1` thì làm mục 0) bằng `deploy/gcp/deploy.sh`: dựng ảnh → chạy thử đồng bộ bảng → so kết quả → trả lời `y` → cập nhật ứng dụng | Sau A1–A8 | Kết quả chạy thử **đúng các dòng** ở Ghi chú đợt 1 mục B.4 cộng Ghi chú đợt 2 mục C.4 (thêm `kv_charge.voids`, `kv_request_line.qty_box`, `box_group`; tạo lại `kv_mv_charge_month`; chỉ mục) và "Không có lệnh nào làm mất dữ liệu". Có `DROP COLUMN` hay lệnh lạ: **dừng** | [deploy/gcp/README.md](../../../deploy/gcp/README.md) |
| A10 | Đọc nhật ký vùng chứa mới: sáu dòng "xeca-khovan cài đặt: xong bước", "hoàn tất", rồi mới "server listening"; mỗi vai trò có quyền thừa ở Q1 có đúng một dòng cảnh báo "gỡ quyền thừa…" | Ngay sau A9 | Đủ | Ghi chú đợt 2 mục K.5; Ghi chú đợt 1 mục Q.6 |
| A11 | Trong vùng chứa: `fc-list Tinos` | Sau A9 | Đủ Regular, Bold, Italic, Bold Italic | Ghi chú đợt 1 mục A.3 bước 1 |
| A12 | (Bằng `ycbs03-rc.2` — mục 0, R3–R4) **Chạy thử** lệnh chuyển đổi: `deploy/gcp/setup-job.sh 'node modules/xeca-khovan/scripts/ycbs03-convert-charges.js'`. **Gửi anh Toàn (phụ trách sản phẩm XECA) tổng tiền kỳ 11 trước và sau theo từng bên** (toàn văn kết quả) | Ngay sau A9 | In "CHẠY THỬ — KHÔNG GHI", có bảng trước / sau | Ghi chú đợt 1 mục B.2 bước 5 |
| A13 | **Chỉ khi anh Toàn (phụ trách sản phẩm XECA) đồng ý bằng văn bản:** `deploy/gcp/setup-job.sh 'node modules/xeca-khovan/scripts/ycbs03-convert-charges.js --apply --yes'` | Sau khi có đồng ý | In "ĐÃ GHI", số lượt bằng bản chạy thử | Ghi chú đợt 1 mục B.2 bước 6 |
| A14 | Kiểm tổng tiền kỳ 11 của từng bên trên màn hình và cơ sở dữ liệu; báo Đối soát được chốt kỳ 11 | Sau A13 | Bằng cột "Sau" của A13 | Ghi chú đợt 1 mục B.5 |
| A15 | Chạy lại Q1–Q3 | Sau A9 | Quản trị, Hỗ trợ không còn quyền thừa; Q3 có một dòng | Ghi chú đợt 1 mục Q.6 |
| A16 | **Buộc đăng nhập lại:** xoá phiên web của các tài khoản ở Q2 (xem trước rồi xoá; lệnh chạy trên `redis-0`) | Sau khi **cả hai** bản sao máy chủ chạy bản mới | Người dùng phải đăng nhập lại | Ghi chú đợt 1 mục Q.5 |
| A17 | Khởi động lại lần hai (`kubectl … rollout restart deploy/xeca-khovan`), chạy lại Q1 | Sau A16 | Quyền, thời điểm sửa vai trò giữ nguyên; nhật ký không có dòng chuyển quyền, gỡ quyền thừa | Ghi chú đợt 1 mục Q.6 mục 3 |
| A18 | Rà vai trò tự tạo có `kv_manage` (nếu Q1 có): gỡ tay quyền không cần, buộc đăng nhập lại | Sau A17 | Mọi vai trò tự tạo đã rà | Ghi chú đợt 1 mục Q.4 |
| A19 | Kiểm thiết lập mới tự tạo đúng mặc định (bảng mục 2.9) | Sau A9 | Đúng | — |
| A20 | Nếu A5 cho thấy mẫu in đã bị thay: tải lên `phieu-xuat-kho.xlsx`, `to-khai-gui-hang.xlsx` của bản này (*Cài đặt hệ thống → Mẫu In*) | Sau A9 | Mẫu mới có hiệu lực | Ghi chú đợt 1 mục A.3 bước 2 |

**Bật thiết lập** (xen kẽ với phía Lilog — thứ tự chung ở mục 5)

| Số | Làm gì | Khi nào | Đạt khi | Lệnh / tra |
|---|---|---|---|---|
| A21 | Đặt `xeca-khovan.lilog.driver_events = true`; lệnh gửi bù: chạy thử `deploy/gcp/setup-job.sh 'node modules/xeca-khovan/scripts/ycbs03-send-driver-accepted.js'`, rồi thêm `--apply --yes` | Sau B9 (gói đã cài, migration Gói H đã chạy) | Báo số đơn gửi bù; sau 2–3 phút `SELECT event_type, status, count(*) FROM kv_outbox WHERE status = 'dead' GROUP BY 1, 2;` không có dòng mới loại `transport_request.driver_accepted` | Ghi chú đợt 1 mục H.3 bước 3 |
| A22 | Cùng phía Lilog kiểm Lilog đã nhận: mọi đơn chặng 1 ở bước 6 có "Tài xế XECA nhận việc" trên Lilog | Sau A21 | Đủ; thiếu thì chạy lại lệnh gửi bù, **chưa làm B11** | Ghi chú đợt 1 mục H.3 bước 4, H.4 |
| A23 | Đặt `xeca-khovan.lilog.pickup_shortage_events = approve` | Sau B11 | Báo thiếu đi sang Lilog | Ghi chú đợt 1 mục J.3 bước 3 |
| A24 | Cùng phía Lilog kiểm một lần báo thiếu thử | Sau A23 | Lịch sử Lilog có "XECA: tài xế báo thiếu khi nhận hàng"; XECA không có `dead` loại `transport_request.pickup_shortage` | Ghi chú đợt 1 mục J.3 bước 4 |

Ba thiết lập Gói C (`xeca-khovan.packs.enabled`, `integ.xeca.handover_packs_input`, `integ.xeca.block_missing_pack`) **giữ tắt** ở bản này.

**Kiểm sau phát hành**

| Số | Làm gì | Đạt khi | Tra |
|---|---|---|---|
| A25 | In lại phiếu OUT.2611.3944 (đúng 2 lỗi khi điểm giao chưa sửa; in được sau khi sửa); ô tiền có dấu chấm phân cách nghìn; `pdffonts` chỉ có Tinos, đã nhúng; phiếu từ 16 dòng giữ khối chữ ký cùng trang | Đúng | Ghi chú đợt 1 mục A.4 |
| A26 | Gói B: Vận hành đối tác có quyền xác nhận bảng kê đối tác, Quản trị / Hỗ trợ không có; mỗi tài khoản đúng phạm vi; kỳ 12/2026 Tạm tính trong 5 phút; nhập kho mới có lượt phí trong 5 phút; xuất Excel được | Đúng | Ghi chú đợt 1 mục B.5 |
| A27 | Gói H: đơn chặng 1 mới không có nút xuất kho trước bước 6; có ngay sau khi tài xế nhận việc; không có sự kiện `dead` mới | Đúng | Ghi chú đợt 1 mục H.5 |
| A28 | Tin Telegram mọi loại (lần đầu gửi thật); đăng nhập lại một tài khoản Hỗ trợ: danh sách bảng kê đối tác rỗng, không xem được đơn giá XECA → đối tác | Đúng | Ghi chú đợt 1 mục H.10, Q.6 mục 4 |

**Quay lui và khi bản mới không khởi động**

| Số | Làm gì | Tra |
|---|---|---|
| A29 | **Quay lui:** tắt thiết lập Lilog trước, thiết lập XECA sau; quay lui gói trước, XECA Kho vận sau. `deploy/gcp/deploy.sh --rollback` chỉ đổi ảnh, **không chạy đồng bộ bảng bằng ảnh cũ**. Ngay sau đó: gỡ `kv_statement_partner` khỏi "XECA - Vận hành đối tác" (mã cũ không lọc bảng kê theo đối tác — nếu không gỡ, mọi đối tác thấy đơn giá của nhau); `DELETE FROM kv_statement WHERE status = 'provisional';`; Ban sản phẩm chọn giữ hay gỡ lượt phí cách mới; xoá `xeca-khovan.roles.manage_migrated`; buộc đăng nhập lại | Ghi chú đợt 1 mục B.7, A.5, H.6, J.5, Q.7; Ghi chú đợt 2 mục C.6 |
| A30 | **Bản mới không khởi động được:** vùng chứa mới thoát mã 1, `CrashLoopBackOff`, không bao giờ sẵn sàng; bản cũ vẫn phục vụ (kiểm tra sẵn sàng `/health`, `maxUnavailable: 0`); `deploy.sh` báo "Rollout chưa xong" sau 10 phút. Tìm bước lỗi: `kubectl -n xeca-khovan get pods -l app=xeca-khovan`; `kubectl -n xeca-khovan logs <vùng chứa mới> --previous \| grep 'xeca-khovan'` → dòng `install failed ở bước "…"` (trường `step`, `err`, `code`). Quay lại bằng `deploy/gcp/deploy.sh --rollback`, gửi dòng nhật ký cho anh Toàn | Ghi chú đợt 2 mục K.2 |

### 4B. Triển khai gói integ-XECA lên Lilog

**4B.1. Trước phát hành — trên Lilog thử**

| Số | Làm gì | Đạt khi |
|---|---|---|
| B1 | Cài gói theo [README của gói](https://github.com/toanduc1993-cmd/integ-XECA/blob/v2.1.0-rc.1/README.md): chép mã nguồn đúng nhãn **`v2.1.0-rc.1`** vào `packages/integ-xeca/` (tệp `SOURCE` ghi nhãn và commit `66fa993b`); `config.modules` có `'@liberico-ai/integ-xeca'` sau `transport` | Lilog khởi động; `GET /version` có `modules["integ-xeca"]` |
| B2 | Lệnh cập nhật của Lilog chép ba migration của gói sang `migrations/` của Lilog; chạy `npm run migrate`; chạy lại lần hai | Có đủ cột ở mục 3.2; lần hai không còn migration nào |
| B3 | Kiểm 27 việc ở bảng dưới | Đạt hết; việc nào không đạt: báo anh Toàn, **chưa phát hành** |
| B4 | Xác nhận C7, C8 (các hàm Lilog gói gọi — cột cuối bảng C7 chỉ việc kiểm tương ứng); đạt hết thì **báo anh Toàn** để phía XECA gắn nhãn `v2.1.0` | Đủ, hoặc đã bổ sung |

| # | Kiểm trên Lilog thử | Đạt khi |
|---|---|---|
| 1 | Migration (Gói H, J, C) | `xeca_link` có `accepted_at`, `rejected_at`, `reject_reason`, `driver_accepted_at`, `ship_report_error`, `shortage`, `handover_packs`, chỉ mục `xeca_link_xeca_status_index`; chạy lại không lỗi |
| 2 | Thiết lập tự tạo | Đúng bảng mục 3.3 (sáu thiết lập, mặc định tắt) và `integ.xeca.install_status = {"ok":true,…}` |
| 3 | Quyền theo vai trò | Có `integ_xeca_view` mở được trang; thiếu `integ_xeca_ship`: không có nút xuất kho / in tờ khai, có ghi chú; thiếu `integ_xeca_manage`: không có "Gửi lại"; thiếu `integ_xeca_create`: không có ba nút của đơn bị từ chối |
| 4 | Thủ kho kho tổng được gán kho tổng, vai trò có `wh_inv_ship` | "Xuất kho XECA" được; thiếu thì câu báo nêu đúng kho, tồn không đổi |
| 5 | "Huỷ" đơn bị từ chối (hàm Lilog: về Nháp, huỷ vận đơn, nhả lô, huỷ phiếu) | Phiếu do màn Tạo yêu cầu XECA tạo: lô nhả, phiếu huỷ. Phiếu xuất kho có sẵn: lô nhả, phiếu giữ nguyên |
| 6 | "Sửa và gửi lại", "Gửi lại không sửa" | Vận đơn về Nháp giữ lô / gửi lại kèm lý do; XECA đưa đơn về "Chờ đối tác xác nhận" |
| 7 | Cổng nhận sự kiện với mã vận đơn không có (`source_id` = `VD-THU`, token của provider) | Trả 404 `UNKNOWN_ORDER`; `xeca_event_inbox` không thêm dòng |
| 8 | Phương án A trên một đơn chặng 1 thử | Trước bước 6: "Chờ tài xế XECA nhận việc", máy chủ từ chối, tồn không đổi; sau bước 6: xuất kho, XECA nhận báo, in tờ khai |
| 9 | Lệch kho: tắt `require_driver_accepted`, xuất kho trước bước 6 | Cảnh báo "Đã xuất kho trên Lilog, XECA chưa nhận báo xuất kho"; tài xế nhận việc thì tự gửi lại, cảnh báo mất |
| 10 | Chi tiết đơn hàng chặng 1, chặng 2 | Đủ hàng hoá, khối lượng, tổng, lô / hạn dùng, điểm đến, người nhận; **không có cột "Số kiện"** khi `handover_packs_input` tắt |
| 11 | Nhập đè người nhận chặng 2 với khách hàng thiếu số điện thoại, `block_invalid_drop = true` | Khối người nhận tô đỏ; nhập đè xong tạo được lệnh; danh mục khách hàng không đổi |
| 12 | Lệnh xuất hai bản kê trên Lilog thử | Hai tệp CSV mở được bằng Excel; số điện thoại giữ số 0 đầu |
| 13 | Câu hỏi D1 (mục 4D) | Có câu trả lời |
| 14 | Gói J – thiết lập tự tạo | `integ.xeca.pickup_shortage_mode = off` |
| 15 | Gói J – chế độ `off`: tài xế báo thiếu | Lịch sử "XECA: tài xế báo thiếu khi nhận hàng"; chuông thủ kho; nhãn "nhập lại tay"; không có nút duyệt |
| 16 | Gói J – chế độ `approve`: "Duyệt nhập lại" | Số "N chờ duyệt nhập lại"; tồn kho tổng tăng **đúng lô, hạn dùng, vị trí**; có phiếu nhập trả `XECA-NL-…`; XECA nhận báo xuất kho lần mới |
| 17 | Gói J – "Không đồng ý" | Thiếu lý do bị từ chối; có lý do: tồn không đổi, XECA mở khoá nhận hàng |
| 18 | Gói J – quyền bấm duyệt | Thủ kho chưa gán kho tổng (và không có "Gắn tất cả các kho") bị từ chối, câu báo nêu đúng kho |
| 19 | Gói J – gửi lại cùng sự kiện báo thiếu | Tồn không tăng lần hai; vẫn một phiếu nhập trả |
| 20 | Gói J – mọi dòng bằng 0 → duyệt → huỷ vận đơn | Nhập lại toàn bộ; không báo xuất kho mới; XECA huỷ đơn |
| 21 | Gói J – "Chốt chênh lệch": trên phiếu chuyển kho của một đơn đã "Duyệt nhập lại" (việc 16), người có quyền `wh_inv_close_shortage` bấm "Chốt chênh lệch", lý do "Đã nhập lại kho tổng — phiếu NK…" | Chạy được; dòng còn "Đã xuất kho" chuyển "Hủy", phiếu lên "Hoàn thành"; lịch sử ghi "Chốt chênh lệch (hao hụt)" (đúng hiện trạng, xem C1) |
| 22 | Gói J – "Gửi lại" của đơn chặng 1 đã xuất kho mà vận đơn đã huỷ | Gửi lại lệnh huỷ, XECA nhận |
| 23 | Cài đặt lỗi: tạm đổi tên cột `xeca_link.handover_packs` (hoặc chạy trên bản Lilog thử chưa chạy migration Gói C), khởi động lại | Lilog **vẫn chạy**; bốn màn Vận chuyển → XECA có khung đỏ nêu bước "kiểm tra cột do migration của gói thêm"; tài khoản quản trị nhận chuông |
| 24 | Cài đặt lỗi – sửa xong, khởi động lại | `integ.xeca.install_status` có `"ok":true`; khung đỏ mất |
| 25 | Mở form một vận đơn XECA trên màn Vận đơn của Lilog; ô đơn vị vận chuyển | Form mở được, không lỗi; chọn được "XECA Kho vận" |
| 26 | "Huỷ" một đơn chặng 2 bị từ chối lập từ phiếu xuất có sẵn (việc 5), rồi "Tạo yêu cầu XECA" lại từ chính phiếu đó | Tạo được; không có câu "đã được thêm vào vận đơn khác" |
| 27 | Đi trọn một đơn chặng 1 tới nhập kho trung chuyển (bước 12) và một đơn chặng 2 tới giao bưu điện (bước 18) | Trạng thái vận đơn Lilog đổi theo từng sự kiện; tồn kho tổng, kho trung chuyển đúng số; `xeca_event_inbox` không có dòng `failed` |

**4B.2. Hai bản kê trên Lilog chính thức (chỉ đọc)**

| Số | Làm gì | Đạt khi |
|---|---|---|
| B5 | Từ thư mục gốc Lilog: `node node_modules/@liberico-ai/integ-xeca/scripts/xuat-ban-ke.js --out /tmp/ban-ke` (thêm `--from YYYY-MM-DD --to YYYY-MM-DD --all` nếu cần). Lệnh chỉ có câu `SELECT`, chạy trong `BEGIN READ ONLY`. Gửi BTCOM hai tệp `ban-ke-diem-giao-sai-<ngày>.csv`, `ban-ke-thieu-quy-cach-<ngày>.csv` | BTCOM nhận hai tệp |
| B6 | **Mở tệp CSV:** UTF-8 có BOM, dấu phẩy: nhấp đúp mở bằng Excel. Dòng 1 tên bản kê, dòng 2 điều kiện lọc, dòng 4 tiêu đề cột. Số điện thoại ghi dạng `="0912345678"` để giữ số 0. Excel dồn mọi cột vào một cột: **Dữ liệu → Từ văn bản/CSV** → mã hoá 65001 (UTF-8), dấu phân cách dấu phẩy → Tải | Đọc đúng |

**4B.3. Phát hành chính thức**

| Số | Làm gì | Khi nào | Đạt khi |
|---|---|---|---|
| B7 | Cài nhãn **`v2.1.0`** — Lilog chính thức **chỉ cài nhãn này**. Nhãn do phía XECA gắn trên cùng commit `66fa993b` với `v2.1.0-rc.1`, sau khi đội báo anh Toàn 27 việc kiểm 4B.1 đạt và C7, C8 xong (mục 5, giai đoạn 3) | **Sau khi XECA Kho vận đã lên (A9–A10)** và đã có nhãn `v2.1.0` | Lilog khởi động; tệp `SOURCE` ghi `v2.1.0` và `66fa993b` |
| B8 | Chép ba migration, `npm run migrate`, chạy lại | Cùng B7 | Đủ cột mục 3.2 |
| B9 | Kiểm thiết lập mặc định (mục 3.3); nhật ký Lilog có "integ-xeca cài đặt: kết thúc" với `"failed":[]`; bốn màn Vận chuyển → XECA **không có khung đỏ** | Sau B7 | Đúng |
| B10 | Truy vấn lệch kho có sẵn (chỉ đọc): `SELECT tp_order, xeca_code, ship_report_error FROM xeca_link WHERE ship_report_error IS NOT NULL;` | Sau B8 | Mỗi dòng là một đơn đã xuất kho mà XECA chưa nhận báo; màn hình hiện cảnh báo đúng các đơn này |

**4B.4. Đặt thiết lập phía Lilog theo thứ tự**

| Số | Làm gì | Khi nào | Đạt khi |
|---|---|---|---|
| B11 | `integ.xeca.require_driver_accepted = true` | Sau A22 | Đơn chặng 1 chưa tới bước 6 hiện "Chờ tài xế XECA nhận việc" thay cho nút |
| B12 | (cùng A24) kiểm một lần báo thiếu thử | Sau A23 | Như A24 |
| B13 | `integ.xeca.pickup_shortage_mode = approve` — **cùng giá trị với XECA** | Sau B12 | Báo thiếu mới hiện "N chờ duyệt nhập lại" |
| B14 | **Chỉ khi BTCOM đã sửa xong dữ liệu theo hai bản kê:** `integ.xeca.block_invalid_drop = true` | Sau B5 và BTCOM sửa xong | Chạy lại lệnh xuất bản kê không còn dòng điểm giao sai |

**Hai cặp thiết lập phải cùng giá trị hai bên:**
- `xeca-khovan.lilog.pickup_shortage_events` (XECA) và `integ.xeca.pickup_shortage_mode` (Lilog). Lệch nhau: cảnh báo sai mốc (15 phút / 5 phút)
  hoặc sai lời; riêng trường hợp XECA bật mà Lilog tắt: đơn bị khoá nhận hàng tới khi thủ kho nhập lại tay trên Lilog (đã gặp khi bấm thử).
- `xeca-khovan.print.invalid_values` (XECA) và `integ.xeca.invalid_values` (Lilog). Lệch nhau: Lilog cho tạo lệnh mà XECA chặn in phiếu (hoặc
  ngược lại) với cùng giá trị giữ chỗ.

**4B.5. Kiểm sau phát hành trên đơn thật**

| Số | Làm gì | Đạt khi |
|---|---|---|
| B15 | Gói A phía Lilog: tạo một lệnh chặng 2 có người nhận đầy đủ; nhập đè với khách hàng thiếu số điện thoại | XECA nhận đủ họ tên, số điện thoại |
| B16 | Chi tiết đơn hàng chặng 1 và chặng 2 | Đủ thông tin, không có cột số kiện |
| B17 | Một đơn chặng 1 thật đi trọn phương án A và Gói J: tài xế báo thiếu một mặt hàng → thủ kho duyệt → tồn kho tổng tăng đúng lô, hạn dùng → in tờ khai mới → tài xế nhận theo số mới | Đúng |

**4B.6. Quay lui phía Lilog**

| Số | Làm gì |
|---|---|
| B18 | Tắt thiết lập Lilog trước (`pickup_shortage_mode = off`, `require_driver_accepted = false`, `block_invalid_drop = false`), rồi thiết lập XECA. Quay lui gói về `v1.0.0` **trước** khi quay lui XECA Kho vận; trước đó chờ hết sự kiện `pending` loại `transport_request.driver_accepted` / `driver_released` trên XECA (gói 1.0.0 trả 400 cho hai loại này). Các cột mới của `xeca_link` để lại, không ảnh hưởng gói cũ (Ghi chú đợt 1 mục A.5, H.6, J.5; Ghi chú đợt 2 mục C.6) |

### 4C. VIỆC PHẢI LẬP TRÌNH TRONG LILOG (ngoài gói)
Đây là danh sách đầu việc giao cho đội. Phía XECA **không sửa mã Lilog** và không đề xuất cách viết mã; chỉ nêu hiện tượng, kết quả mong muốn và
tiêu chí nghiệm thu. Vị trí trong mã lấy từ **bản sao mã Lilog trong kho `xecakhovan`** (commit `af7a60b7`, đường dẫn tính từ gốc kho) — đội cần đối chiếu với
Lilog thật. Đường dẫn của gói tính từ gốc kho `integ-XECA` (nhãn `v2.1.0-rc.1`). Cách mở trên GitHub: phụ lục.
Ví dụ lấy từ bộ giả lập (cơ sở dữ liệu `lilog_sim_test`, kiểm lại ngày 02/12/2026).

**Đánh giá chặn phát hành:** chỉ **C7** (bảng 1 — các hàm gói gọi trực tiếp) và phần xác nhận **C8** chặn bản này, vì gói gọi thẳng các hàm đó; thiếu hàm nào thì thao tác tương ứng lỗi
trên Lilog thật. C1–C6 **không chặn**: Gói C đang tắt (C2–C4 chỉ ảnh hưởng số kiện), C1 có cách xử lý tay (cần hàm "Chốt chênh lệch" của C7), C5
phục vụ đợt sau, C6 là tuỳ chọn.

#### C1. Đóng phần "đang đi đường" còn treo sau khi đã nhập lại phần thiếu, không ghi là hao hụt
- **Mức ưu tiên:** KHÔNG CHẶN, cần làm sớm (gặp mỗi lần tài xế báo thiếu ở bước 7 — Gói J — và cả khi nhập lại tay như hiện nay).
- **Hiện tượng:** thủ kho nhập lại phần thiếu về kho tổng bằng phiếu nhập trả; phiếu chuyển kho vẫn ghi toàn bộ số đã xuất là "Đã xuất kho" (đang đi
  đường). Sau khi kho trung chuyển nhập kho, phần đã nhập lại còn treo trên phiếu chuyển kho; tổng tồn tính dư. Cách đóng duy nhất hiện có là "Chốt
  chênh lệch", và hàm này **luôn ghi lịch sử "Chốt chênh lệch (hao hụt)"** dù hàng đã về kho tổng.
- **Ví dụ:** vận đơn VD67, phiếu chuyển kho CK32: dòng GAO25 đã xuất 2 bao, thủ kho nhập lại phần thiếu bằng phiếu NK18 (`XECA-NL-66-2`, hoàn thành);
  CK32 vẫn ghi 2 bao ở trạng thái "Đã xuất kho", số đã nhập tại đích 0.
- **Vị trí (bản sao):** `modules/warehouse/models/wh.inventory.js:1683-1728` (`close_shortage`); ghi `action: 'Chốt chênh lệch (hao hụt)'` ở dòng
  1714–1715; lý do người dùng nhập chỉ lưu trong `info.reason`.
- **Kết quả mong muốn:** có cách đóng phần đã nhập lại trên phiếu chuyển kho, gắn với phiếu nhập trả tương ứng, lịch sử ghi đúng "đã nhập lại kho tổng
  — phiếu NK…", không ghi hao hụt; tổng tồn đúng.
- **Tiêu chí nghiệm thu:** làm lại ví dụ VD67 → sau khi đóng, phiếu chuyển kho không còn số đang đi đường cho phần đã nhập lại; tồn kho tổng và kho
  trung chuyển đúng; báo cáo hao hụt không có dòng này; lịch sử phiếu nêu phiếu nhập trả.
- **Trong lúc chưa sửa:** người có quyền nhập kho tại kho trung chuyển bấm "Chốt chênh lệch" trên phiếu chuyển kho, lý do "Đã nhập lại kho tổng —
  phiếu NK…" (hướng dẫn sử dụng Lilog mục 5a); chấp nhận lịch sử ghi "hao hụt".
- **Phía gói cần đổi:** nút "Chốt chênh lệch" và lời nhắc sau sự kiện nhập kho (`views/links.pug:85, 332`; `lib/handlers.js:351-353`) chuyển sang
  gọi chức năng mới — gói làm khi Lilog có tên hàm.

#### C2. Tổng số kiện lệch 0,01 sau khi Lilog tách dòng theo lô
- **Mức ưu tiên:** làm sau (chỉ ảnh hưởng khi bật Gói C).
- **Hiện tượng:** "Xuất kho XECA" lấy một dòng từ nhiều lô thì hàm xuất kho tách dòng, mỗi dòng con tính lại số kiện bằng làm tròn hai chữ số, không
  đối chiếu số gốc.
- **Ví dụ:** vận đơn VD84, phiếu CK46: dòng NUOC500 25 chai = 2,08 kiện → sau xuất kho thành 20 chai **1,67** + 5 chai **0,42** = **2,09**.
- **Vị trí (bản sao):** `modules/warehouse/models/wh.inventory.js:865` (`line_update.qty_box = round(line_update.qty_base / product.items_per_box, 2)`), `:879` (dòng tách).
  Mã có sẵn của Lilog, không sửa cho XECA. Mặt hàng không có quy cách: phép chia không xác định, `modules/warehouse/models/wh.inventory.line.js:108` chỉ bỏ giá trị `NaN`.
- **Kết quả mong muốn:** tổng số kiện các dòng tách bằng số kiện dòng gốc (ví dụ chia theo tỉ lệ, dòng cuối nhận phần còn lại); mặt hàng không có quy
  cách thì số kiện để trống.
- **Tiêu chí nghiệm thu:** làm lại ví dụ VD84 → tổng 2,08; mặt hàng không quy cách → trống, không lỗi.
- **Trong lúc chưa sửa:** không cần (Gói C tắt). Khi bật: chấp nhận lệch 0,01.
- **Phía gói cần đổi:** không (gói gửi nguyên số của Lilog).

#### C3. Lilog đổi `org_line_id` của dòng tách khi nhập kho trung chuyển
- **Mức ưu tiên:** làm sau.
- **Hiện tượng:** dòng tách lúc xuất kho trỏ `org_line_id` về dòng gốc; khi nhập kho, hàm nhập kho ghi `org_line_id` của dòng về chính nó, mất mối nối.
- **Ví dụ:** vận đơn VD85, phiếu CK47: trước nhập kho dòng 131 trỏ 130; sau bước 12 dòng 131 trỏ 131 (kiểm lại 02/12: 130 → 130, 131 → 131).
- **Vị trí (bản sao):** `modules/warehouse/models/wh.inventory.js:1231` (`org_line_id: line.id` khi nhập đủ), `:1266` (nhập một phần). Mã có sẵn, không sửa cho XECA.
- **Kết quả mong muốn:** giữ được mối nối dòng tách → dòng gốc sau khi nhập kho (giữ `org_line_id`, hoặc một trường khác giữ dòng gốc).
- **Tiêu chí nghiệm thu:** làm lại ví dụ VD85 → sau nhập kho vẫn lần ra dòng 131 thuộc dòng 130.
- **Trong lúc chưa sửa:** không cần. Gói đang tự cộng số kiện theo mặt hàng khi mặt hàng chỉ có một dòng trên vận đơn.
- **Phía gói cần đổi:** có thể bỏ cách cộng theo mặt hàng, dùng lại mối nối (`lib/order-detail.js`) — không bắt buộc.

#### C4. Phiếu lập trước khi khai quy cách không có số kiện; lô đã nhập lại một phần không có số kiện
- **Mức ưu tiên:** làm sau (Gói C).
- **Hiện tượng:** (1) Lilog tính số kiện khi lập phiếu; khai quy cách đóng gói sau đó thì phiếu cũ vẫn trống, không có cách tính lại. (2) Sau "Duyệt
  nhập lại" (Gói J), phiếu nhập trả có số kiện riêng nhưng dòng trên phiếu chuyển kho giữ số cũ; không có số kiện cho phần còn lại.
- **Ví dụ:** mặt hàng GAO25 (nay quy cách 1): các phiếu CK1, XK2, XK3, XK4, NK1, NK2 lập trước khi khai quy cách có dòng GAO25 số kiện trống.
- **Kết quả mong muốn:** (1) có lệnh hoặc thao tác tính lại số kiện cho phiếu đang mở sau khi khai quy cách; (2) có số kiện cho phần còn lại của lô
  đã nhập lại một phần (hoặc Lilog xác nhận để trống).
- **Tiêu chí nghiệm thu:** (1) khai quy cách GAO25 rồi tính lại → CK1… có số kiện; (2) lô nhập lại một phần có số kiện = số dòng đã xuất − số phiếu
  nhập trả.
- **Trong lúc chưa sửa:** không cần (Gói C tắt). Khi bật: XECA hiện "Lilog chưa có số kiện"; BTCOM có thể lập lại phiếu.
- **Phía gói cần đổi:** (2) gói đang gửi số kiện trống cho lô đã nhập lại một phần (`lib/ship-out.js` của gói); khi Lilog có số, gói gửi số đó.

#### C5. Sửa họ tên, số điện thoại, ghi chú người nhận trên vận đơn đã khoá
- **Mức ưu tiên:** làm sau, **trước đợt sau** (phần đổi người nhận sau khi khoá lệnh).
- **Hiện tượng (bản sao):** hàm ghi vận đơn, khi vận đơn không còn ở Nháp, chỉ ghi ô ghi chú; **họ tên, số điện thoại người nhận bị bỏ qua im lặng,
  không báo lỗi**, ở mọi trạng thái khác Nháp (Sẵn sàng, Đang vận chuyển, Đã giao, Giao không thành công, Hoàn thành, Hủy).
- **Vị trí (bản sao):** `modules/transport/models/tp.order.js:531-533` (chuyển sang `_write_after_draft`), `:457-461` (`_write_after_draft` chỉ ghi
  `{id, notes}`).
- **Kết quả mong muốn:** một hàm chỉ sửa đúng ba ô họ tên, số điện thoại, ghi chú người nhận trên vận đơn đã khoá, có quyền riêng và ghi lịch sử;
  không đổi trạng thái, không đụng dòng hàng, phiếu kho. Ghi vận đơn với ô không được sửa thì báo lỗi rõ thay vì bỏ qua im lặng.
- **Tiêu chí nghiệm thu:** vận đơn ở "Sẵn sàng" và "Đang vận chuyển": sửa ba ô được, lịch sử ghi người sửa và giá trị cũ / mới; sửa ô khác bị từ chối
  có câu báo.
- **Trong lúc chưa sửa:** đổi người nhận phải đưa vận đơn về Nháp (chỉ được trước khi đối tác nhận hàng).
- **Phía gói cần đổi:** đợt sau gói gọi hàm mới và gửi sự kiện cập nhật người nhận sang XECA.

#### C6. Danh sách vận đơn chung hiện "Sẵn sàng" với vận đơn XECA chưa được đối tác xác nhận (tuỳ chọn)
- **Mức ưu tiên:** làm sau, tuỳ chọn.
- **Hiện tượng:** danh sách vận đơn của mô-đun Vận chuyển chỉ có các trạng thái Mới, Sẵn sàng, Đang vận chuyển, Đã giao, Giao không thành công,
  Hoàn thành, Hủy (bản sao `modules/transport/models/tp.order.js:38-46`). Đơn XECA chờ đối tác xác nhận hiện "Sẵn sàng"; tên "Chờ đối tác xác nhận" chỉ có trên màn của gói.
- **Kết quả mong muốn (nếu làm):** danh sách chung phân biệt được đơn XECA chưa xác nhận (cột hoặc nhãn), không thêm trạng thái mới.
- **Tiêu chí nghiệm thu:** đơn XECA chờ xác nhận nhìn khác đơn "Sẵn sàng" thường trên danh sách chung.
- **Trong lúc chưa sửa:** xem trên màn "Vận đơn gửi XECA" (thẻ "Chờ đối tác xác nhận").
- **Phía gói cần đổi:** không.

#### C7. Xác nhận trên Lilog thật mọi hàm Lilog mà gói gọi trực tiếp; bổ sung hàm thiếu — **CHẶN**
- **Mức ưu tiên:** **CHẶN bản phát hành này** (làm trước và trong 4B.1).
- **Hiện tượng:** bộ giả lập có sẵn một số phần Lilog đã sửa cho XECA (commit `1c5bb14c` ngày 26/11/2026 — lời commit ghi "đưa sang tối thiểu từ
  Lilog 3b387dd0, 86b9865f", hai commit này không có trong kho `xecakhovan` nên không kiểm được; và `c3f679b8` cho lõi nạp mô-đun từ gói). Chưa chắc
  các phần này có trên Lilog thật.
- **Việc của đội:** với từng dòng của bảng "chặn phát hành", **xác nhận bằng cách chạy việc kiểm ghi ở cột cuối** (bảng 4B.1) trên Lilog thử; việc
  kiểm đạt là hàm có và chạy đúng. Dòng nào không đạt: bổ sung hàm trên Lilog, chạy lại việc kiểm.
- **Tiêu chí nghiệm thu:** mọi việc kiểm ở cột cuối đạt.

**Bảng 1 — chặn phát hành: hàm gói gọi trực tiếp**

| # | Hàm / phần Lilog | Gói gọi ở (`integ-XECA`) | Bản sao (`xecakhovan`) | Thiếu thì người dùng gặp | Việc kiểm ở 4B.1 chứng minh |
|---|---|---|---|---|---|
| 1 | `wh.inventory.close_shortage(id, line_ids, reason)` + quyền `wh_inv_close_shortage` — "Chốt chênh lệch" | `views/links.pug:85, 332`; `scripts/setup-xeca.js:52` | `modules/warehouse/models/wh.inventory.js:1683-1728`; `modules/warehouse/auth.js:26` (sửa cho XECA, `1c5bb14c`) | Nút "Chốt chênh lệch" lỗi "phương thức không tồn tại" hoặc "Access denied"; phiếu chuyển kho kẹt "Nhập một phần" | 21 |
| 2 | Nhà vận chuyển XECA: `modules/transport/providers/xeca.js`, mục `xeca` trong `modules/transport/providers/index.js` | Nhận vận đơn XECA theo `tp_carrier.provider = 'xeca'` (`worker.js:38-39`; `lib/create-request.js:59, 349, 500-502`) | `modules/transport/providers/xeca.js` (`1c5bb14c`) | Mở form vận đơn XECA lỗi "Cannot find module './xeca'"; không chọn được đơn vị vận chuyển XECA | 25, 8 |
| 3 | Đếm vận đơn chưa huỷ khi gắn dòng phiếu (`tp.order._count_active_wh_links`) | "Tạo yêu cầu XECA" từ phiếu xuất có sẵn sau khi đã "Huỷ" lệnh cũ (`lib/create-request.js:466`) | `modules/transport/models/tp.order.js:438-444`, dùng ở `:612` (`1c5bb14c`) | Tạo lại bị từ chối "Dòng … đã được thêm vào vận đơn khác" | 26 |
| 4 | Lõi: danh bạ mô-đun (`core.modules.get`), nạp mô-đun từ gói npm | `index.js:139-141, 191-193`; `lib/create-request.js:35` | `core/lib/module-registry.js`, `core/lib/module-path.js` (`c3f679b8`) | Gói không nạp được; hoặc khung đỏ bước "menu Vận chuyển → XECA" | 1, 2 |
| 5 | `tp.order.reset_status` (về Nháp, từ Sẵn sàng / Đang vận chuyển) | Nút "Huỷ", "Sửa và gửi lại" (`lib/cancel-rejected.js:81, 116`) | `modules/transport/models/tp.order.js:445` (có sẵn) | Hai nút lỗi | 5, 6 |
| 6 | `tp.order.cancel` (từ Nháp; không gỡ `tp_order_wh`) | Nút "Huỷ" (`lib/cancel-rejected.js:85`); sau đó gửi lệnh huỷ sang XECA | `modules/transport/models/tp.order.js:428` (có sẵn) | Không huỷ được đơn bị từ chối | 5 |
| 7 | `tp.order.ready`; `tp.order.write` với dòng `wh_sources`; `tp.order.history.write` | Tạo yêu cầu, "Thử lại"; lịch sử loại `xeca` | `modules/transport/models/tp.order.js:391` (có sẵn) | Không tạo được yêu cầu | 8, 11 |
| 8 | `tp.order._update_status(id, trước, đích, info)` (hàm nội bộ) | Nhận sự kiện nhận hàng, nhập kho, xuất, giao, trả, hoàn tất (`lib/handlers.js:186`) | `modules/transport/models/tp.order.js:278` (có sẵn) | Sự kiện XECA lỗi, đơn kẹt | 27 |
| 9 | `wh.inventory.release` (nhả lô, cần `wh_inv_ship` tại kho nguồn) | "Huỷ" (`lib/cancel-rejected.js:91`); duyệt đề xuất đổi lô (`models/xeca.lot.proposal.js:49`) | `modules/warehouse/models/wh.inventory.js:495` (có sẵn) | Lô bị giữ mãi | 5 |
| 10 | `wh.inventory.cancel(id, lines)` (huỷ dòng, cần `wh_del`) | "Huỷ" phiếu do gói tạo (`lib/cancel-rejected.js:97`) | `modules/warehouse/models/wh.inventory.js:1393` (có sẵn) | "Bạn không có quyền thực hiện" | 5 |
| 11 | `wh.inventory.hold` với `_approved`, `loc_from`, `_allocated` | Tạo lệnh chặng 2 (`lib/create-request.js:243`) | `modules/warehouse/models/wh.inventory.js:559` (có sẵn) | Không giữ được lô chặng 2 | 11, 27 |
| 12 | `wh.inventory.ship` (phiếu chuyển kho nội bộ xuất thẳng từ dòng "Mới") | "Xuất kho XECA" (`lib/ship-out.js:158`); sự kiện xuất kho bước 17 (`lib/handlers.js:374`) | `modules/warehouse/models/wh.inventory.js:670` (có sẵn) | Không xuất kho được | 8, 27 |
| 13 | `wh.inventory.receive` (giữ `batch_id` gói truyền) | Sự kiện nhập kho bước 12 (`lib/handlers.js:346`); nhập lại phần chênh (`lib/ship-out.js:219`) | `modules/warehouse/models/wh.inventory.js:1127` (có sẵn) | Nhập sai lô hoặc lỗi | 16, 27 |
| 14 | `wh.inventory.write` phiếu nhập trả loại 12, kho nguồn "blackhole", không cần nhà cung cấp | "Duyệt nhập lại", "Nhập lại phần chênh" (`lib/ship-out.js:212`), bưu điện nhận thiếu (`lib/handlers.js:394`) | `modules/warehouse/models/wh.inventory.js:1921` (có sẵn) | Không nhập lại được | 16 |
| 15 | Hàm hỗ trợ: `wh.storer.user.has_access` / `mine`; `wh.warehouse.user.mine` / `users(kho, chủ hàng)`; `product.get_base_unit`; `user.first`; `res.setting.write(…, {write_only: true})`; `sys.notification.write`; `sys.service.provider.get_provider`, `register_file` | Nhiều chỗ | Có sẵn | Tuỳ hàm | 2, 3, 4, 15, 18, 24 |
| 16 | Lõi: sự kiện `tp.order:update` (qua Redis, có `meta.changed`, `event_id`, chỉ phát sau commit); hàng đợi (`db.queue`, `db.addJob`); trang `common-model-execute`, `tp-orders-form`, bố cục `/layout` | `worker.js:35-41` | Có sẵn | Không gửi vận đơn sang XECA | 8, 22 |
| 17 | Bảng `rt_customer_ext` của mô-đun Tuyến (đọc khi tạo lệnh chặng 2) | `lib/create-request.js` | Có sẵn | Chặng 2 lỗi "relation does not exist" | 11 |

**Bảng 2 — cần biết, không chặn** (gói không gọi trực tiếp)

| # | Hàm / phần Lilog | Liên quan tới gói | Bản sao (`xecakhovan`) | Thiếu thì người dùng gặp |
|---|---|---|---|---|
| 1 | `tp.order.wh.permissions()` trả về quyền (bảng nối) | Gián tiếp: "Sửa và gửi lại" mở form vận đơn của Lilog | `modules/transport/models/tp.order.wh.js` (`1c5bb14c`) | Hộp thoại "Thêm từ phiếu xuất / nhập" lỗi "Cannot read properties of undefined (reading 'read')" — chưa chắc Lilog thật có cùng lỗi |
| 2 | Sửa `wh.inventory.o_cancel` (biến dùng trước khai báo) | Gói không gọi; API BTCOM phiên bản 3 gọi khi huỷ yêu cầu xuất kho | `modules/warehouse/models/wh.inventory.js:1730` (`1c5bb14c`) | "Cannot access 'Line' before initialization" — chưa chắc ảnh hưởng luồng XECA |

#### C8. Phần XECA trong `tp.dispatch` — xác nhận cùng C7
- **Mức ưu tiên:** xác nhận trước phát hành cùng C7.
- **Hiện tượng:** README của gói (mục "Ngoài gói (thuộc Lilog)") ghi có "phần XECA trong `tp.dispatch`/`tp.order`". Bản sao trong `xecakhovan` không
  có `tp.dispatch`, nên **không kiểm được** phần này dùng vào đâu.
- **Việc của đội:** xác nhận Lilog thật có phần này không và nó làm gì; nếu là phần gói cần thì ghi vào bảng C7.

### 4D. Điều cần đội xác nhận hoặc cấu hình (không phải lập trình)

| Số | Điều cần xác nhận / cấu hình | Ảnh hưởng nếu chưa trả lời |
|---|---|---|
| D1 | Trên Lilog chính thức, vận đơn có **bắt buộc số điện thoại người nhận** không? (Bộ giả lập bắt buộc; tài liệu yêu cầu ghi "để trống vẫn tạo được lệnh") | Chưa rõ ai báo lỗi thiếu số điện thoại; "0000000000" trong dữ liệu cũ có phải do người dùng gõ để vượt qua không — nếu đúng, cần nhắc BTCOM, và dữ liệu đó sẽ bị chặn khi bật `block_invalid_drop` |
| D2 | **Thủ kho kho tổng** đã được gán vào kho tổng (vai trò có `wh_inv_ship`) chưa, hay dùng quyền "Gắn tất cả các kho"? | Thiếu thì thủ kho không "Xuất kho XECA" và không "Duyệt nhập lại" được |
| D3 | Có đồng ý **gán tài khoản dịch vụ `svc-xeca` vào mọi kho tổng** (quyền tạo phiếu, nhập kho) để chuyển Gói J sang chế độ **tự nhập lại** (`auto`) không? Việc này **cần BTCOM đồng ý** | Bản này chạy chế độ chờ duyệt (`approve`): thủ kho bấm duyệt từng lần |
| D4 | Môi trường thử Lilog (LAB, `btnet-core.lab.liberico.com.vn`) dùng để kiểm bảng 4B.1; người chịu trách nhiệm (Maintainer Lilog) đưa nhãn lên LAB rồi lên chính thức ([README của gói](https://github.com/toanduc1993-cmd/integ-XECA/blob/v2.1.0-rc.1/README.md)) | Không có nơi kiểm 4B.1 trước phát hành |
| D5 | Service Provider hai chiều đã có trên môi trường chính thức (Lilog: `xeca-khovan` / class `xeca-khovan`; XECA: `xeca-lilog-btcom` chế độ `http`, `xeca-fcm`, `telegram`) — bản này không đổi cấu hình | Không gửi được sự kiện |

---

## 5. Thứ tự chung

| Giai đoạn | Triển khai XECA (4A) | Triển khai gói (4B) | Lập trình Lilog (4C) | Phía XECA | Phải chờ |
|---|---|---|---|---|---|
| 1. Chuẩn bị | A1–A8 | Cài nhãn **`v2.1.0-rc.1`** lên Lilog thử (B1–B2) | **C7, C8** (xác nhận, bổ sung hàm thiếu) | — | — |
| 2. Kiểm Lilog thử | — | 27 việc bảng 4B.1 (B3–B4); đạt hết và C7, C8 xong thì **báo anh Toàn** | — | — | C7 xong |
| 3. Gắn nhãn chính thức của gói | — | — | — | **Gắn nhãn `v2.1.0` trên cùng commit `66fa993b`** của `integ-XECA`, đẩy lên GitHub, báo đội | Đội báo giai đoạn 2 đạt |
| 4. Hai bản kê | — | B5–B6 trên Lilog chính thức (chỉ đọc), gửi BTCOM | — | — | Có thể làm sớm, song song |
| 5. Phát hành XECA (ngoài giờ) | A9–A11 → A12 (chạy thử, gửi anh Toàn tổng tiền kỳ 11) → **chờ đồng ý** → A13–A14 → A15–A20 | — | — | Anh Toàn đồng ý A13 | Giai đoạn 1, 2 đạt |
| 6. Phát hành gói | — | B7–B10 (**chỉ cài `v2.1.0`**) | — | — | **A9–A10 xong** (XECA lên trước); giai đoạn 3 xong |
| 7. Bật thiết lập | A21 → A22 → (chờ B11) → A23 → A24 | (chờ A22) B11 → (chờ A24) B12 → B13; B14 khi BTCOM sửa xong dữ liệu | — | — | Đúng thứ tự trong cột; không đảo A21 với B9, A23 với B11 |
| 8. Kiểm sau phát hành | A25–A28 | B15–B17 | — | — | Giai đoạn 7 |
| Song song, không chặn | — | — | C1 (làm sớm); C2, C3, C4 (trước khi bật Gói C); C5 (trước đợt sau); C6 (tuỳ chọn) | — | — |

Nguyên tắc quay lui (A29, B18): tắt thiết lập Lilog trước, XECA sau; quay lui gói trước, XECA Kho vận sau.

---

## 6. Mức độ kiểm thử

| Phần | Người bấm thử và nghiệm thu | Kiểm thử tự động | Ghi chú trung thực |
|---|---|---|---|
| Gói B – bảng kê tháng | Có, 01/12/2026 (khoảng 11:44–12:18, bộ giả lập) | Có | **Lượt duyệt màn hình ngày 01/12 không còn nhật ký cài đặt để đối chiếu** (nhật ký của bản thử lúc đó đã mất). Đã dựng dữ liệu để xem lại ngày 02/12: **chưa xem lại** |
| Gói A – phiếu xuất kho, tờ khai | Có: duyệt tệp PDF (phông, bố cục, ngắt trang) 01/12; phần nhập đè người nhận nhận cùng Gói H | Có (gồm so từng ô bộ in) | Tệp PDF duyệt được tạo trực tiếp từ mã mẫu in, không qua máy chủ thử |
| Gói H, phương án A, Gói I mục 4 | Có, 01/12/2026 (hai lượt 27 và 30 bước) | Có | Trên bộ giả lập |
| Gói J | Có, 01/12/2026 | Có | Trên bộ giả lập |
| Sửa lỗi phân quyền | Kiểm bằng truy vấn và nhật ký, khởi động lại hai lần | Có | — |
| Dừng khởi động khi cài đặt lỗi (XECA), khung đỏ (gói) | Chưa bấm thử | Có; thử cố ý làm hỏng trên vùng chứa Linux và bản chép cơ sở dữ liệu 02/12 | — |
| Gói C – số kiện | **Chưa nghiệm thu**, đang tắt | Có (cả hai trạng thái bật / tắt) | Khi tắt: so từng ô phiếu xuất kho, tờ khai với bản đợt 1 (trùng 261/261, 176/176 ô) và bản đang chạy (ô số kiện trùng) |
| Đường nâng cấp từ bản đang chạy | — | Đã thử ngày 02/12/2026 | `main` cũ (`299e8e6e`) + gói `v1.0.0` có dữ liệu → bản này, đúng thứ tự phát hành: **đạt, không lỗi** (Ghi chú đợt 2 mục L) |
| Mọi phần phía Lilog | — | — | **Mới chạy trên bộ giả lập** (bản sao mã Lilog có sẵn phần Lilog đã sửa cho XECA), **chưa chạy trên Lilog thật** — bảng 4B.1 |
| Telegram | — | Có (giả lập) | **Chưa gửi thật lần nào** |
| Ứng dụng tài xế 1.2.0 | — | 74/74 (tự động) | Không nằm trong bản này; **chưa thử trên điện thoại** |

**Kết quả kiểm thử cuối cùng (02/12/2026, trên đúng commit phát hành, Node 22, vùng chứa Linux):**

| Bộ kiểm thử | Kết quả |
|---|---|
| Kiểm thử đơn vị XECA Kho vận (`af7a60b7`) | 357 đạt, 1 bỏ qua (so tệp mẫu với mã ứng dụng — chạy trên máy Mac: 18/18 đạt) |
| Kiểm thử tích hợp XECA Kho vận, trên cơ sở dữ liệu riêng `xeca_it_test` | **68/68 đạt** |
| Kiểm thử gói integ-XECA (`66fa993b`), giờ Việt Nam và giờ quốc tế | 266 đạt, 1 bỏ qua mỗi lần; chạy cạnh mã XECA: **267/267 đạt** |
| Kiểm tra quy ước mã (lint) | Không lỗi |
| Nạp vào hai bản thử, ba thiết lập Gói C tắt, khởi động lại hai lần | Dòng "TỔNG KẾT KHỞI ĐỘNG": XECA 6/6 bước đạt, Lilog 11/11 bước đạt, cả hai lần; không có khung đỏ |

---

## 7. Lỗi đang có trên môi trường chính thức mà bản này sửa

| Lỗi | Ảnh hưởng | Sửa ở |
|---|---|---|
| **Phiếu xuất kho in sai Giá, Tiền, Tổng tiền** (45 thay cho 45.000; 512,5 thay cho 512.500) | Số tiền và số tiền bằng chữ không khớp | XECA, Gói A (`265fe779`) |
| **Lệch tồn khi thủ kho xuất kho trước khi tài xế XECA nhận việc** | Lilog đã trừ tồn mà XECA từ chối báo xuất kho | Gói H phương án A (cả hai bên), khi bật thiết lập |
| **Màn hình bảng kê trống với Vận hành đối tác** | Đối tác không xem, không xác nhận được bảng kê | XECA, Gói B (thêm quyền xác nhận bảng kê đối tác, phạm vi theo kho trung chuyển) |
| **Quyền thừa của vai trò Hỗ trợ** (xem giá đối tác), bị thêm lại ở mỗi lần khởi động | Hỗ trợ xem đơn giá đối tác | XECA, sửa lỗi phân quyền (`6e711a50`) |
| **Nút "Gửi lại" làm mất tài xế:** hiện cả khi không lỗi; bấm ở đơn đã xác nhận làm XECA gỡ tài xế | Mất phân công tài xế | Gói (`8a51ae3`) |
| Cổng sự kiện của gói trả 500 cho mã vận đơn không phải số | XECA gửi lại mãi | Gói (`8a51ae3`) và XECA (`4aafb92f`) |

---

## 8. Hạn chế đã biết và phần chưa làm

**Hạn chế đã biết**
1. **Mặt hàng chưa khai quy cách đóng gói thì không in được phiếu xuất kho** ("Dòng …: thiếu quy cách đóng gói") — lỗi có sẵn ở bản đang chạy.
   **Xử lý tay** (đã thử 02/12): (1) BTCOM khai quy cách (số đơn vị một thùng) trên danh mục sản phẩm Lilog; (2) trên Lilog đưa vận đơn chặng 2 về
   Nháp rồi chuyển lại Sẵn sàng — Lilog gửi lại dòng hàng kèm quy cách (chỉ được trước bước 17), đơn trên XECA về "Chờ đối tác xác nhận";
   (3) Vận hành đối tác xác nhận lại, gắn lại chuyến, in phiếu.
2. **Chưa có nút "chạy lại cài đặt" trên màn hình** của gói: sửa xong lỗi phải khởi động lại Lilog; khung đỏ chỉ mất sau lần khởi động đó.
3. Thiết lập đã có trong cơ sở dữ liệu không được cập nhật mô tả khi cài đặt.
4. Phần "đang đi đường" còn treo sau khi nhập lại phần thiếu: chốt tay, lịch sử ghi "hao hụt" (mục 4C, C1).
5. Gói J chạy chế độ chờ duyệt; hai thiết lập báo thiếu phải đặt tay cùng giá trị; tài xế không báo được "nhiều hơn số đã xuất".
6. Sự kiện XECA bị dừng (`dead`) chỉ gửi lại được bằng câu lệnh trên cơ sở dữ liệu; quyền lưu trong phiên đăng nhập (đổi vai trò phải đăng nhập lại).
7. Gói B: lượt phí lưu **tên** đối tác (đổi tên đối tác trên Lilog sẽ tách thành hai bên); chốt bảng kê chỉ có tin Telegram, không có chuông web.
8. Gói H: danh sách "Vận đơn gửi XECA" chưa lọc theo chủ hàng; màn "Hàng đang đi đường" chưa có.

Danh sách đầy đủ: [Bản chốt đợt 1](CHOT-DOT-1-ycbs03.md) mục 8; [Ghi chú đợt 2](GHI-CHU-PHAT-HANH-ycbs03-dot-2.md) mục K.7.

**Phần chưa làm:** Gói D (người nhận trên ứng dụng), phần còn lại của Gói I, Gói E, Gói F; ứng dụng tài xế 1.2.0 (có trên nhánh `dot-2/ycbs03` của
`App-drive` để sao lưu); nghiệm thu Gói C.

---

## 9. Phụ lục

**Nhánh, nhãn, commit**

| Kho | Nhánh phát hành | Nhãn | Commit của nhãn | Nhánh tích hợp | `main` trước YCBS-03 |
|---|---|---|---|---|---|
| `xecakhovan` | `phat-hanh/ycbs03-2026-12` | `ycbs03-rc.2` (trước đó `ycbs03-rc.1` = `af7a60b7`) | `e63a46a1` | `dot-2/ycbs03` = `af7a60b7` (chứa `dot-1/ycbs03` = `df7756cc`) | `299e8e6e` |
| `integ-XECA` | `phat-hanh/ycbs03-2026-12` | `v2.1.0-rc.1`; `v2.1.0` sẽ gắn trên cùng commit (mục 5, giai đoạn 3) | `66fa993b` | `dot-2/ycbs03` = `66fa993b` (chứa `dot-1/ycbs03` = `e446010`) | `6f707b2` (= `v1.0.0` + tài liệu) |
| `App-drive` | — (không phát hành) | — | — | `dot-2/ycbs03` = `249d09e` (sao lưu) | không đổi |

**Nhãn và commit tài liệu sau nhãn:** nhánh `phat-hanh/ycbs03-2026-12` của `xecakhovan` có thêm **một commit chỉ tài liệu** sau nhãn (đưa báo cáo này
và bản chốt đợt 1 vào `docs/xeca/spec/`; mã commit xem bằng `git log -1 phat-hanh/ycbs03-2026-12`). Commit này không đổi mã, nên **nhãn
`ycbs03-rc.1` giữ nguyên ở `af7a60b7`**: triển khai từ nhãn hay từ đầu nhánh cho cùng một ảnh máy chủ. Ngày 03/12/2026 thêm commit sửa lệnh chuyển
đổi lượt phí (mục 0), gắn nhãn **`ycbs03-rc.2`** trên commit đó (`e63a46a1`); từ đây triển khai từ `ycbs03-rc.2`. Sau nhãn có thêm một commit chỉ tài liệu (sửa
hiện trạng nhánh `main`); nhãn giữ nguyên ở `e63a46a1`.

**`main` của `xecakhovan` hiện nay:** `5149a7a4` (đội kỹ thuật gộp khi triển khai; trước đó `299e8e6e`). Không chứa `ycbs03-rc.2`.

**Các lần gộp vào nhánh phát hành `xecakhovan`** (`git log --first-parent 299e8e6e..ycbs03-rc.1`): Gói B `04d9471a`; Gói A `ada28fa5`, `8803bdb8`;
Gói H, phương án A, Gói I mục 4 `8966a059`, `41bdacff`; Gói J `5ff6d63e`; sửa lỗi phân quyền `6b10b927`; Gói C `0664c6c7`, `2a033a0b`, `e9c2e32b`,
`6146f5cb`; bảo vệ bước cài đặt `3c4fc61f`; Gói C khi tắt `07c0945e`; tài liệu `df7756cc`, `4d2c7c5e`, `b3ae0885`, `0a3e7a8b`, `af7a60b7`.

**Các lần gộp vào nhánh phát hành `integ-XECA`** (`git log --first-parent v1.0.0..v2.1.0-rc.1`): Gói A `5dbaf1e`; Gói G việc 5 `db3f888`; Gói H,
phương án A, Gói I mục 4 `662ab41`; Gói J `e446010`; Gói C `f796a85`, `e1544e0`, `8bf26ef`; bảo vệ bước cài đặt `745b376`; chi tiết đơn hàng khi tắt
Gói C `66fa993`.

**Tệp chi tiết** (bấm được trên GitHub):
- Ghi chú phát hành: [Ghi chú đợt 1](GHI-CHU-PHAT-HANH-ycbs03-dot-1.md), [Ghi chú đợt 2](GHI-CHU-PHAT-HANH-ycbs03-dot-2.md).
- [Bản chốt đợt 1](CHOT-DOT-1-ycbs03.md).
- Đặc tả: [Gói A](SPEC-ycbs03-goi-A-phieu-in-nguoi-nhan.md), [Gói B](SPEC-ycbs03-goi-B-bang-ke-thang.md),
  [Gói H](SPEC-ycbs03-goi-H-van-don-cho-xac-nhan.md), [Gói J](SPEC-ycbs03-goi-J-bao-thieu-buoc-7.md), [Gói C](SPEC-ycbs03-goi-C-so-kien.md).
- Hướng dẫn sử dụng: [quản trị XECA (bản 1.2)](../HDSD_Admin_XECA_KhoVan.md), [Lilog (bản 1.8)](../HDSD_Lilog_BTCOM_Module_XECA.md),
  [XECA 20 bước](../HDSD_XECA_KhoVan_20Buoc.md).
- Tài liệu yêu cầu quy trình 20 bước: [XECA_URD_QuyTrinh_PhoiHop_BTCOM_SaoNghe_XECA_20Buoc.docx](../XECA_URD_QuyTrinh_PhoiHop_BTCOM_SaoNghe_XECA_20Buoc.docx).
- Triển khai: [deploy/gcp/README.md](../../../deploy/gcp/README.md), [deploy/gcp/deploy.sh](../../../deploy/gcp/deploy.sh),
  [deploy/gcp/setup-job.sh](../../../deploy/gcp/setup-job.sh).
- Gói: [README](https://github.com/toanduc1993-cmd/integ-XECA/blob/v2.1.0-rc.1/README.md) (cài đặt, phát hành),
  [CHANGELOG](https://github.com/toanduc1993-cmd/integ-XECA/blob/v2.1.0-rc.1/CHANGELOG.md) (2.0.0, 2.1.0).

**Mở mã nguồn trên GitHub.** Đường dẫn dạng `tệp:dòng` trong báo cáo (mục 3.5, 4C) mở bằng cách ghép:
- mã của gói (đường dẫn như `lib/…`, `views/…`, `models/…`, `worker.js`, `index.js`, `scripts/…`):
  `https://github.com/toanduc1993-cmd/integ-XECA/blob/v2.1.0-rc.1/<tệp>#L<dòng>`;
- bản sao mã Lilog và mã XECA (đường dẫn bắt đầu bằng `modules/`, `core/`):
  `https://github.com/toanduc1993-cmd/xecakhovan/blob/ycbs03-rc.2/<tệp>#L<dòng>`.
Mọi tệp mã nêu trong báo cáo đã kiểm có ở đúng đường dẫn tại hai nhãn trên.

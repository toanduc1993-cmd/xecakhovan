# Đặc tả YCBS-03 – Gói J: Tài xế báo thiếu hàng ở bước 7 thì tự cập nhật Lilog (YC3-10)

> **Cập nhật 22/12/2026 — bản "luồng đúng tròn":** sau khi nhập lại, XECA tự huỷ tờ khai cũ và tự cấp tờ khai điện tử mới; thủ kho không bắt buộc in. Xem [SPEC-ycbs03-luong-tron-chang-1.md](SPEC-ycbs03-luong-tron-chang-1.md); chỗ nào khác thì theo tài liệu đó.

| Mục | Nội dung |
|---|---|
| Căn cứ | XECA-KV-YCBS-03-XK01 phiên bản 1.2, mục 8 (và mục 12 dòng 7, mục 13.3); chỉ đạo 01/12/2026 tối |
| Kho mã | `xecakhovan`, `integ-XECA` — nhánh `feature/ycbs03-goi-j-bao-thieu` tách từ `dot-1/ycbs03`. **`App-drive` để đợt 2, không làm bây giờ** |
| Phát hành | Đợt 1, cùng gói `integ-xeca` 2.0.0 (chưa phát hành). XECA Kho vận lên trước gói |
| Trạng thái | **Đã duyệt 01/12/2026** (mục 13). Đã làm mã, kiểm thử, thử hai chiều trên bộ giả lập; chưa commit |

Mục tiêu (tài liệu mục 8.1): ở bước 7, tài xế XECA nhập số thực nhận từng mặt hàng; mặt hàng không có hoặc thiếu thì hệ thống tự đẩy
sang Lilog để Lilog cập nhật, không phải chờ thủ kho kho tổng nhập tay "Nhập lại phần chênh".

---

## 1. Kiểm chứng hiện trạng (đọc mã ngày 01/12/2026, nhánh `dot-1/ycbs03`)

| Chỗ | Hiện trạng | Kết luận |
|---|---|---|
| XECA `lib/state-machine.js` `report_pickup_diff` (bước 7) | Chỉ ở trạng thái "Tài xế XECA đã nhận việc"; cần Lilog đã báo xuất kho; bắt buộc có ít nhất một dòng lệch và có ảnh; **không đổi trạng thái, không gửi sự kiện** (`event: null`) | Đúng như tài liệu mục 8.2 |
| XECA `pick_up` | Chỉ cho xác nhận khi số thực nhận **bằng** số đã xuất ở mọi dòng, đã có tờ khai còn hiệu lực, có ảnh hàng và ảnh tờ khai đã ký | Sau khi Lilog báo xuất kho lần mới (số đã trừ phần thiếu), tài xế xác nhận được theo số mới |
| XECA `lib/ingest.js` `handleStockShipped` | Chỉ nhận khi đơn ở bước 6; lần báo n+1: **thay dòng theo số mới, bỏ dòng số 0**, **huỷ tờ khai đang mở**; báo "Kho tổng điều chỉnh xuất kho — in lại tờ khai, thu hồi 02 liên cũ" (Telegram XECA, kho trung chuyển, BTCOM). Báo xuất kho **không có dòng nào > 0 thì từ chối** ("Báo xuất kho không có dòng nào") | Phần XECA của tài liệu mục 8.3 số 5 (ẩn dòng 0) đã có sẵn; trường hợp tất cả bằng 0 phải đi luồng khác (mục 4.3) |
| XECA thông báo khi tài xế báo chênh lệch | Telegram nhóm XECA, kho trung chuyển, BTCOM: "Tài xế XECA báo chênh lệch tại kho tổng — thủ kho điều chỉnh trên Lilog" | Giữ; sửa lời khi đã tự gửi Lilog |
| Gói `lib/ship-out.js` `returnDiff` ("Nhập lại phần chênh") | Nhận `[{dòng gốc, lô, số nhập lại}]`; kiểm số nhập lại ≤ số của **lần báo mới nhất**; tạo phiếu nhập trả (loại 12, tham chiếu `XECA-NL-<vận đơn>-<lần báo>`) vào kho tổng đúng vị trí xuất, giữ lô và hạn dùng, **nhập kho ngay**; cộng dồn `xeca_link.returned`; báo xuất kho lần n+1 | Dùng lại được, không viết nghiệp vụ nhập kho mới. **Bản thân hàm không chống nhập trùng** (mục 2) |
| Gói `lib/handlers.js` | Chống trùng theo mã sự kiện (hộp thư `xeca_event_inbox`, sự kiện đã "done" thì bỏ qua) và theo `seq`. Sự kiện xử lý dở ("processing" / "failed") thì lần gửi lại chạy lại từ đầu | Chống trùng theo mã sự kiện **chưa đủ** cho bước có tự commit giữa chừng (mục 2) |
| Gói `handlers.stocked_in` (bước 12) | Nhập kho trung chuyển theo số XECA báo, phần còn lại của dòng phiếu chuyển kho **vẫn ở trạng thái đã xuất (đang đi đường)** | **Lỗi có sẵn** ảnh hưởng cả cách làm tay hiện nay (mục 2, kiểm 3) |

## 2. Kiểm trên bộ giả lập trước khi viết mã (01/12/2026)

Kịch bản `j-check.js` chạy trong vùng chứa Linux với đúng mã của gói, **dưới tài khoản dịch vụ `svc-xeca`** (cách bộ xử lý sự kiện chạy),
trên vận đơn VD49 (phiếu chuyển kho CK14, 2 bao gạo, lô 1, đã báo xuất kho lần 1). Không gửi gì sang XECA.

**Kiểm 1 — tài khoản dịch vụ có đủ quyền gọi "Nhập lại phần chênh" không: CÓ (trên bộ giả lập).**
- `svc-xeca` được gán kho HN (kho tổng) và SN với vai trò "XECA - tài khoản dịch vụ" có `wh_inv_create`, `wh_inv_receive`, `wh_inv_ship`.
- Lilog kiểm `wh_inv_create` tại kho đích khi tạo phiếu nhập trả và `wh_inv_receive` khi nhập kho. Hai lần gọi đều tạo được phiếu nhập trả
  (NK8, NK9) và nhập kho ngay.
- **Trên Lilog thật chưa biết** `svc-xeca` đã được gán **từng kho tổng** với hai quyền này chưa (câu hỏi 6). Thiếu thì Lilog báo
  "Bạn không có quyền thực hiện" **trước khi tạo phiếu**, tồn không đổi (lần chạy đầu của kịch bản, khi chưa nạp bảng quyền, cho đúng kết quả này).

**Kiểm 2 — gửi lại cùng một sự kiện có bị nhập lại hai lần không: CÓ, nếu bộ xử lý chỉ gọi lại `returnDiff`.**
- Gọi hai lần cùng "nhập lại 1": tồn kho tổng lô 1 tăng **47 → 48 → 49**, hai phiếu nhập trả, báo xuất kho lần 2 rồi lần 3 (số 0).
- Lý do: `returnDiff` chỉ kiểm số nhập lại ≤ số của lần báo mới nhất (sau lần 1 còn 1, lần 2 vẫn hợp lệ).
- Chống trùng theo mã sự kiện chỉ chặn được khi lần trước đã xong hẳn. Lilog tự commit từng bước (tạo phiếu, nhập kho), nên nếu lỗi sau khi
  nhập kho mà trước khi ghi `xeca_link` (vd mất kết nối), lần gửi lại sẽ nhập thêm lần nữa.
- **Thiết kế phải chống trùng theo ba lớp** (mục 5.3): lần báo xuất kho mà sự kiện dựa vào; số đã nhập lại tích luỹ theo dòng và lô; phiếu
  nhập trả đã có cùng tham chiếu.

**Kiểm 3 — tồn "đang đi đường" sau khi nhập lại (phát hiện thêm).**
- Sau khi nhập lại, dòng phiếu chuyển kho CK14 **vẫn 2 bao ở trạng thái đã xuất (đang đi đường)**, trong khi phần nhập lại đã về kho tổng.
  Bước 12 chỉ nhập kho trung chuyển số thực nhận; phần còn lại treo trên phiếu chuyển kho tới khi thủ kho bấm "Chốt chênh lệch" (hàm
  `wh.inventory.close_shortage` — phần Lilog đã sửa cho XECA, ghi là hao hụt).
- Hệ quả: tổng "kho tổng + đang đi đường + kho trung chuyển" bị tính dư đúng bằng số đã nhập lại, và nếu chốt thì ghi sai bản chất
  "hao hụt". Lỗi có sẵn, xảy ra cả với cách làm tay hiện nay. Cách xử lý: câu hỏi 5.

Dữ liệu bộ giả lập bị đổi bởi kiểm: VD49 đã nhập lại 2 bao (phiếu NK8, NK9), báo xuất kho lần 3 chưa gửi XECA. Dữ liệu thử XECA đã bị kiểm
thử tích hợp xoá trước đó; sẽ dựng lại dữ liệu khi thử Gói J.

## 3. Phạm vi

**Làm:** `xecakhovan` (sự kiện báo thiếu, khoá nhận hàng khi chờ, cảnh báo quá 5 phút, lời thông báo); `integ-XECA` (nhận sự kiện, nhập lại
theo phương án anh chọn, chống trùng, thiết lập, nhãn và nút trên màn "Vận đơn gửi XECA", lịch sử, thông báo); tài liệu, kiểm thử.

**Không làm bây giờ:** `App-drive` (lời nhắc mới, nút "Báo thiếu hàng" — tài liệu mục 8.3 phần ứng dụng) → đợt 2. Ứng dụng hiện tại dùng
được luôn: tài xế vẫn bấm "Báo chênh lệch" như cũ; máy chủ quyết định gửi gì.

**Chỉ tự xử lý khi số thực nhận nhỏ hơn số đã xuất** (kể cả 0). Dòng nhiều hơn: giữ cách làm tay. Tất cả các dòng bằng 0: luồng huỷ đơn.

## 4. Thiết kế phía `xecakhovan`

### 4.1. Sự kiện `transport_request.pickup_shortage`

- Gửi từ `report_pickup_diff` (vẫn không đổi trạng thái) khi **bật** thiết lập `xeca-khovan.lilog.pickup_shortage_events` (mặc định
  **tắt**) và có ít nhất một dòng số thực nhận **nhỏ hơn** số đã xuất, **không phải** mọi dòng đều bằng 0.
- Tắt thiết lập: như hiện nay (không gửi gì).
- Dữ liệu (envelope chuẩn, có `seq`):

  | Trường | Nội dung |
  |---|---|
  | `report_no` | Lần báo xuất kho của Lilog mà tài xế đang đối chiếu (`kv_request.shipped_report_no`) — dùng để chống trùng |
  | `lines[]` | Chỉ dòng **thiếu**: `source_line_id` (dòng gốc Lilog), `lot`, `expired_date`, `shipped` (số đã xuất), `received` (số thực nhận), `reason` |
  | `over_lines[]` | Dòng **nhiều hơn** (nếu có), để Lilog ghi lịch sử và báo thủ kho; không tự xử lý |
  | `photos[]`, `actor` (tài xế), `occurred_at`, `request_code` | Như các sự kiện khác |

- Không thêm trạng thái mới. Ghi `kv_request.meta.shortage = {report_no, at, lines}` để biết đang chờ Lilog.

### 4.2. Trong lúc chờ Lilog

- Đơn hiện nhãn **"Đang chờ Lilog cập nhật số xuất kho"** trên web XECA và trong dữ liệu ứng dụng (ứng dụng hiện tại hiện được dòng trạng
  thái chữ từ máy chủ; không sửa ứng dụng).
- **Khoá `pick_up`** khi `meta.shortage.report_no` = `shipped_report_no` (Lilog chưa báo lần mới): "Đang chờ Lilog cập nhật số xuất kho
  sau khi báo thiếu".
- Tài xế **báo thiếu lại** được (vd đếm lại) — sự kiện mới, cùng `report_no`; Lilog chỉ nhập thêm phần chênh so với số đã nhập (mục 5.3).
- **Quá 5 phút** chưa có báo xuất kho lần mới: cảnh báo một lần nhóm Telegram XECA và BTCOM (quy tắc mới trong `lib/sla.js`, tính theo
  giờ thực, không theo giờ làm việc). Ở phương án B (mục 6), mốc này đổi thành "chờ thủ kho duyệt" — xem câu hỏi 3.
- Lilog báo xuất kho lần mới: xoá `meta.shortage`, mở khoá; dòng còn 0 không còn trong danh sách phải nhận (đã có); tờ khai cũ bị huỷ (đã
  có); thông báo đẩy cho tài xế XECA: **"Số xuất kho đã cập nhật, chờ tờ khai mới"** (thay lời "Cần làm: Nhận hàng" ở lần này).

### 4.3. Tất cả các dòng bằng 0

- Không gửi `pickup_shortage`. Báo ngay nhóm Telegram XECA và BTCOM: **"Tài xế XECA báo không có hàng nào của đơn — huỷ đơn theo luồng
  huỷ hiện có"**, kèm mã yêu cầu, mã vận đơn Lilog, ảnh.
- Luồng huỷ hiện có: BTCOM huỷ vận đơn trên Lilog → XECA nhận `cancelled` (đơn chưa nhận hàng nên huỷ được).
- **Hàng đã xuất kho trên Lilog không tự về lại kho tổng khi huỷ vận đơn** — thủ kho phải "Nhập lại phần chênh" toàn bộ, hoặc huỷ / đảo
  phiếu chuyển kho bằng chức năng có sẵn của Lilog. Câu hỏi 4.

### 4.4. Dòng nhiều hơn số đã xuất

Giữ như hiện nay: không tự xử lý; Telegram như cũ; nếu bật thiết lập thì ghi kèm `over_lines` trong sự kiện để Lilog báo thủ kho. Nếu
đơn chỉ có dòng nhiều hơn (không dòng nào thiếu): không gửi sự kiện, giữ đúng cách làm hiện nay.

## 5. Thiết kế phía `integ-XECA`

### 5.1. Nhận sự kiện

- Thêm `transport_request.pickup_shortage` vào `EVENT_TYPES` và `DISPATCH`; xử lý dưới tài khoản dịch vụ (như mọi sự kiện).
- Ghi `xeca_link.shortage` (JSONB, migration của gói): `{report_no, event_id, at, driver, lines, over_lines, photos, state}`; `state` =
  `pending` (chờ duyệt — phương án B) / `returned` (đã nhập lại) / `manual` (thiết lập tắt) / `declined` (thủ kho không đồng ý — phương án B).
- Lịch sử vận đơn: "XECA: tài xế báo thiếu khi nhận hàng" kèm dòng, số, ảnh.

### 5.2. Nhập lại — theo phương án anh chọn (mục 6)

- Thiết lập `integ.xeca.auto_return_on_pickup_shortage` (đề nghị mặc định **tắt**, câu hỏi 2).
- Tắt: chỉ ghi lịch sử, thông báo thủ kho; thủ kho làm tay như hiện nay (nút "Nhập lại phần chênh" điền sẵn số tài xế báo).
- Bật: phương án A tự nhập lại ngay; phương án B chờ thủ kho bấm "Duyệt nhập lại".
- Nhập lại luôn gọi đúng `returnDiff` có sẵn (tách nhỏ bên trong để chống trùng, mục 5.3), số nhập lại của mỗi (dòng, lô)
  = `shipped − received − đã nhập lại cho lần báo đó`, chỉ phần > 0.
- Sau khi nhập lại: báo xuất kho lần n+1 sang XECA (đã có); lịch sử "XECA: tài xế báo thiếu khi nhận hàng, đã nhập lại phần chênh" kèm ảnh,
  phiếu nhập trả; thông báo thủ kho.

### 5.3. Chống nhập lại hai lần (ba lớp)

1. **Theo lần báo:** sự kiện mang `report_no`. Lilog đã có lần báo lớn hơn `report_no` → coi như đã xử lý (trả "duplicate"), không nhập.
2. **Theo số tích luỹ:** số nhập lại = phần thiếu trừ số đã nhập lại cho đúng (dòng, lô) kể từ lần báo đó; về 0 thì không nhập.
3. **Theo phiếu nhập trả:** trước khi tạo phiếu, tìm phiếu tham chiếu `XECA-NL-<vận đơn>-<n+1>`; đã có (lần trước dừng giữa chừng) thì không
   tạo phiếu mới, chỉ làm nốt các bước sau (ghi `returned`, báo xuất kho).

Kiểm thử: gửi cùng sự kiện hai lần; gửi lại sau khi giả lập lỗi giữa "nhập kho" và "ghi xeca_link"; báo thiếu lại với số khác.

### 5.4. Màn "Vận đơn gửi XECA"

- Phương án A: nhãn **"Tài xế báo thiếu, đã tự nhập lại"** (kèm phiếu nhập trả, số từng dòng) cho tới khi in tờ khai mới.
- Phương án B: nhãn **"Tài xế báo thiếu — chờ duyệt nhập lại"**, bảng dòng (đã xuất / thực nhận / sẽ nhập lại), nút **"Duyệt nhập lại"** và
  **"Không đồng ý"** (quyền «XECA - Xuất kho, in tờ khai», được gán chủ hàng); duyệt xong đổi nhãn như phương án A.
- Thiết lập tắt: nhãn "Tài xế báo thiếu — thủ kho nhập lại tay", nút "Nhập lại phần chênh" điền sẵn số.
- Phần chi tiết đơn hàng (Gói I mục 4) hiện thêm cột "Thực nhận tài xế báo".

## 6. Hai phương án để chọn

| | **A. Tự động hoàn toàn** | **B. Thủ kho bấm "Duyệt nhập lại" một lần** |
|---|---|---|
| Khi nhận báo thiếu | Lilog nhập lại ngay dưới tài khoản dịch vụ, báo XECA lần n+1 trong vài giây | Lilog ghi "chờ duyệt", thông báo thủ kho; thủ kho xem số, ảnh, bấm "Duyệt nhập lại" → nhập lại dưới **tài khoản của thủ kho**, báo XECA lần n+1 |
| Thời gian xe chờ | Ngắn nhất (tiêu chí 8.5.1: trong 60 giây) | Phụ thuộc thủ kho; thủ kho đang đứng cạnh xe nên thường vài phút. Tiêu chí 60 giây tính từ lúc bấm duyệt |
| Quyền cần trên Lilog thật | `svc-xeca` phải được gán **mọi kho tổng** với `wh_inv_create`, `wh_inv_receive` | Không thêm quyền cho tài khoản dịch vụ; thủ kho đã có quyền nhập kho tại kho tổng |
| Người chịu trách nhiệm số nhập lại | Tài xế (số do tài xế nhập) | Thủ kho (xác nhận số tài xế báo) |
| Tài xế báo sai (đếm nhầm) | Tồn kho tổng tăng sai; sửa bằng điều chỉnh tồn có sẵn của Lilog (kiểm kê) | Thủ kho bấm "Không đồng ý" trước khi tồn đổi |
| Phù hợp tài liệu | Đúng tài liệu mục 8 | Thêm một bước người làm so với tài liệu |
| Khối lượng làm | Vừa | Vừa + màn duyệt, sự kiện báo "không đồng ý" sang XECA (câu hỏi 3) |

**Đề nghị: phương án B cho đợt 1**, chuyển A khi đã quen. Lý do: tờ khai mới vẫn phải do thủ kho in và ký nên thủ kho đằng nào cũng có mặt;
không phải mở thêm quyền nhập kho cho tài khoản dịch vụ trên mọi kho tổng; số làm thay đổi tồn có người chịu trách nhiệm. Cả hai dùng chung
mã nhận sự kiện, chống trùng, `returnDiff`; chuyển từ B sang A chỉ là đổi thiết lập (giá trị `auto` / `approve` / `off`, câu hỏi 2).

## 7. Ai được thông báo ở mỗi bước

| Bước | XECA (Telegram) | XECA (ứng dụng) | Lilog (chuông web) |
|---|---|---|---|
| Tài xế báo thiếu (có dòng thiếu) | Nhóm XECA, kho trung chuyển, BTCOM: "Tài xế XECA báo thiếu tại kho tổng — đã gửi Lilog" | — | Phương án A: thủ kho kho tổng (người được gán kho nguồn và chủ hàng): "Tài xế báo thiếu, đã tự nhập lại …". Phương án B: cùng người: "Tài xế báo thiếu — vào Vận đơn gửi XECA để duyệt nhập lại" |
| Chỉ có dòng nhiều hơn | Như hiện nay | — | Thủ kho (nếu bật gửi sự kiện) |
| Mọi dòng bằng 0 | Nhóm XECA, BTCOM: huỷ đơn theo luồng huỷ | — | Không có sự kiện |
| Quá 5 phút chưa có báo xuất kho mới | Nhóm XECA, BTCOM (một lần) | — | — |
| Lilog báo xuất kho lần n+1 | Như hiện nay ("Kho tổng điều chỉnh xuất kho — in lại tờ khai, thu hồi 02 liên cũ") | Tài xế XECA: "Số xuất kho đã cập nhật, chờ tờ khai mới" | — |
| Thủ kho "Không đồng ý" (phương án B) | Nhóm XECA, BTCOM | Tài xế XECA: "Thủ kho không đồng ý số báo thiếu — đếm lại với thủ kho" | — |
| In tờ khai mới | Như hiện nay | Như hiện nay (đến lượt nhận hàng) | — |

## 8. Tồn kho tổng thay đổi thế nào

Ví dụ: một dòng 72 lon, tài xế thực nhận 48.

| Thời điểm | Kho tổng | Đang đi đường (phiếu chuyển kho) | Kho trung chuyển |
|---|---|---|---|
| Thủ kho "Xuất kho XECA" (lần báo 1) | −72 | 72 | 0 |
| Báo thiếu, nhập lại 24 (A: ngay; B: khi duyệt) — phiếu nhập trả `XECA-NL-…`, đúng vị trí xuất, lô, hạn dùng | +24 | **72** (không đổi — lỗi có sẵn, mục 2 kiểm 3) | 0 |
| Bước 12 nhập kho trung chuyển 48 | — | 24 còn treo | +48 |
| Sau khi xử lý phần treo (câu hỏi 5) | — | 0 | — |

Tổng cuối: kho tổng −48, kho trung chuyển +48. Thiết lập tắt hoặc thủ kho chưa duyệt: kho tổng giữ −72 tới khi thủ kho nhập lại tay.

## 9. Khi thủ kho không đồng ý với số tài xế báo

- **Phương án B:** bấm "Không đồng ý" (bắt buộc lý do) → không nhập lại, `shortage.state = declined`, Lilog báo XECA (câu hỏi 3) → XECA mở
  khoá, thông báo tài xế và nhóm XECA, BTCOM. Hai bên đếm lại tại chỗ: đủ hàng thì tài xế nhận theo số đã xuất; vẫn thiếu thì tài xế báo
  thiếu lại (sự kiện mới) hoặc thủ kho nhập lại tay đúng số đếm được.
- **Phương án A:** tồn đã đổi. Thủ kho dùng chức năng điều chỉnh tồn có sẵn của Lilog, ghi lý do, báo nhóm BTCOM; không có nút hoàn tác
  trong gói (hoàn tác = xuất lại, đụng tờ khai đã huỷ). Tài xế nhận theo số mới; hàng thừa ở kho tổng xử lý như hàng tồn.
- Cả hai: thiết lập tắt thì quay về cách làm tay hoàn toàn.

## 10. Quan hệ với tờ khai đã in và với phương án A của Gói H

**Tờ khai:**
- Tờ khai cấp sau lần báo xuất kho 1; tài xế có thể báo thiếu trước hoặc sau khi thủ kho in.
- Lần báo n+1 tới XECA: XECA **huỷ tờ khai đang mở** (đã có). Lilog hiện nhãn "chờ in tờ khai mới"; thủ kho bấm "In tờ khai" → số tờ khai
  mới, hai bên ký; **thu hồi 02 liên cũ** (lời nhắc đã có trong thông báo).
- Nhãn "Tài xế báo thiếu, đã (tự) nhập lại" trên Lilog mất khi đã in tờ khai mới (XECA trả số tờ khai mới qua "In tờ khai").
- `pick_up` đã chặn khi tờ khai không còn hiệu lực — không cần sửa.

**Phương án A của Gói H** (chỉ xuất kho khi tài xế XECA đã nhận việc):
- Báo thiếu chỉ xảy ra ở bước 7, tức là sau bước 6 — đúng lúc XECA nhận báo xuất kho, nên lần báo n+1 luôn được XECA nhận.
- Nếu XECA vẫn từ chối lần báo n+1 (vd mọi dòng về 0), cảnh báo lệch kho của Gói H ("Đã xuất kho trên Lilog, XECA chưa nhận báo xuất kho")
  hiện lý do — dùng chung, không cần cơ chế mới.
- Lilog tự gửi lại báo xuất kho khi nhận `driver_accepted` (Gói H) không ảnh hưởng: báo thiếu luôn đến sau `driver_accepted` (cùng `seq`).
- Thứ tự bật thiết lập giống Gói H: phát hành XECA Kho vận → phát hành gói → bật gửi sự kiện phía XECA → kiểm Lilog nhận → bật xử lý phía Lilog.

## 11. Câu hỏi cần anh quyết định

1. **Phương án A hay B** (mục 6)? Đề nghị B cho đợt 1.
2. **Thiết lập phía Lilog:** một thiết lập ba giá trị `integ.xeca.pickup_shortage_mode` = `off` (mặc định) / `approve` (B) / `auto` (A) thay cho
   `integ.xeca.auto_return_on_pickup_shortage` (bật / tắt, tài liệu ghi mặc định **bật**)? Đề nghị ba giá trị, mặc định `off`, để thứ tự bật
   giống Gói H.
3. **Phương án B — "Không đồng ý":** Lilog có báo sang XECA để mở khoá không? Đề nghị có: lời gọi mới từ gói sang XECA (cùng đường với báo
   xuất kho), XECA mở khoá và thông báo tài xế. Không làm thì Vận hành XECA phải mở khoá tay (cần thêm thao tác trên web XECA). Và mốc 5 phút
   cảnh báo ở phương án B có giữ không, hay đổi thành 15 phút cho thủ kho kịp xem?
4. **Mọi dòng bằng 0:** ngoài báo huỷ đơn, có cần Lilog **tự nhập lại toàn bộ** (theo đúng chế độ A / B) trước khi BTCOM huỷ vận đơn không?
   Nếu không, thủ kho phải nhập lại tay toàn bộ phiếu. Đề nghị: có, cùng cơ chế (gửi `pickup_shortage` cả khi mọi dòng bằng 0; Lilog nhập lại;
   XECA không đòi báo xuất kho mới mà báo BTCOM huỷ đơn).
5. **Phần "đang đi đường" còn treo trên phiếu chuyển kho sau khi nhập lại (lỗi có sẵn, mục 2 kiểm 3):** (a) Gói J tự đóng phần đã nhập lại trên
   phiếu chuyển kho bằng hàm có sẵn của Lilog, có ghi chú "đã nhập lại kho tổng", không ghi là hao hụt — cần hỏi đội quản trị Lilog hàm nào
   dùng được và có `close_shortage` trên Lilog thật không; (b) giữ như cũ, ghi hướng dẫn thủ kho "Chốt chênh lệch" kèm lý do "đã nhập lại";
   (c) để Gói F. Đề nghị (a) nếu Lilog có hàm phù hợp, không thì (b).
6. **Hỏi đội quản trị Lilog** (đưa vào mục 13.3 của tài liệu): cho phép tự nhập lại phần thiếu; nếu chọn A, gán `svc-xeca` vào mọi kho tổng với
   `wh_inv_create`, `wh_inv_receive`; câu hỏi 5 (a).
7. **Nhãn chờ trên ứng dụng:** ứng dụng hiện tại không có chỗ hiện nhãn riêng; chấp nhận chỉ hiện ở dòng trạng thái chữ và thông báo đẩy cho tới
   đợt 2 không?

## 12. Kiểm thử và tiêu chí nghiệm thu

Tự động (`node:test`):
- XECA: chọn dòng thiếu / thừa / mọi dòng 0; thiết lập tắt không gửi; khoá `pick_up` khi chờ, mở khi có lần báo mới; cảnh báo 5 phút một lần;
  lời thông báo đẩy; `it_flow` một ca đầu cuối.
- Gói: nhận sự kiện; ba lớp chống trùng (gửi lại hai lần, lỗi giữa chừng, báo thiếu lại); chế độ off / approve / auto; duyệt và không đồng ý; quyền;
  số nhập lại quy đổi đơn vị dòng; nhiều lô một dòng.

Trên bộ giả lập (tài liệu mục 8.5, chỉnh theo phương án): 4 mặt hàng nhập 0 một mặt hàng; 72 → 48; gửi lại hai lần; nhập nhiều hơn; tắt thiết lập;
in tờ khai mới rồi nhận hàng theo số mới; thêm: thủ kho không đồng ý (B); mọi dòng 0.

Kho tổng, lô, hạn dùng kiểm bằng truy vấn chỉ đọc trên `lilog_sim_test` như Gói H.

## 13. Quyết định đã duyệt (01/12/2026) và điều chỉnh khi làm

**Quyết định:**
1. Phương án **B** cho đợt 1 (thủ kho bấm "Duyệt nhập lại" một lần). Mã chế độ tự động viết đủ, có kiểm thử; chỉ cần đổi thiết lập.
2. Thiết lập Lilog `integ.xeca.pickup_shortage_mode` = `off` / `approve` / `auto`, mặc định `off`. Thiết lập XECA
   `xeca-khovan.lilog.pickup_shortage_events` mặc định tắt — làm thành ba giá trị cùng tên (`off` / `approve` / `auto`): XECA dùng để chọn
   mốc cảnh báo và lời thông báo; **đặt giống thiết lập của Lilog**.
3. "Không đồng ý": lý do bắt buộc; Lilog gửi `transport_request.shortage_declined` sang XECA (cổng nhận yêu cầu của XECA); XECA mở khoá nhận hàng,
   báo tài xế XECA (thông báo đẩy) và nhóm Telegram XECA, BTCOM; lịch sử ở cả hai bên. Cảnh báo chờ Lilog: 15 phút (`approve`), 5 phút (`auto`).
4. Mọi dòng bằng 0: gửi báo thiếu như thường; Lilog nhập lại theo chế độ; **không** báo xuất kho mới sang XECA; XECA khoá nhận hàng, báo BTCOM huỷ đơn.
5. Phần "đang đi đường" còn treo: hàm có sẵn trên bộ giả lập là `wh.inventory.close_shortage` ("Chốt chênh lệch") — **luôn ghi lịch sử
   "Chốt chênh lệch (hao hụt)"** và đóng nguyên dòng, nên **không phù hợp** cách (a). Làm cách (b): hướng dẫn sử dụng ghi cách xử lý tay;
   ghi chú phát hành ghi câu hỏi cho đội quản trị Lilog. Đây là lỗi có sẵn, ảnh hưởng cả cách nhập lại bằng tay hiện nay.
6. Câu hỏi cho đội quản trị Lilog: ghi đủ ở ghi chú phát hành mục J.6.
7. Nhãn chờ chỉ ở dòng trạng thái chữ và thông báo đẩy cho tới đợt 2.

**Yêu cầu thêm khi duyệt (đã làm):** ba lớp chống trùng có kiểm thử riêng từng lớp, kiểm thử gửi cùng sự kiện ba lần (tồn tăng một lần,
một phiếu nhập trả); thẻ "Đã xác nhận" có số "N chờ duyệt nhập lại"; dòng vận đơn hiện bảng so sánh theo mặt hàng và lô, ảnh, hai nút;
thủ kho nhận chuông Lilog; quyền bấm: `integ_xeca_ship`, được gán chủ hàng và được gán kho nguồn (người có quyền "Gắn tất cả các kho" của Lilog
coi như được gán — đúng cách Lilog tự kiểm khi xuất kho).

**Điều chỉnh khi làm (phát hiện lúc thử hai chiều):**
- **Tài xế nhập số lớn hơn số đã xuất (quyết định 01/12/2026, hướng 1):** máy trạng thái XECA có sẵn quy tắc không cho nhập vượt số tham chiếu
  ở mọi bước, nên ở bước 7 tài xế không báo "nhiều hơn" được. Giữ nguyên quy tắc; bỏ phần gửi dòng "nhiều hơn" sang Lilog (đã làm rồi bỏ khi bấm
  thử VD66). Câu báo khi bị chặn ở bước 7 (máy chủ, ứng dụng hiện tại hiện nguyên câu): "Dòng DUONG1: 12 vượt số đã xuất 10. Chỉ nhận đúng số đã
  xuất; hàng thừa để lại kho và báo thủ kho xuất bổ sung trên Lilog nếu cần gửi thêm."
- **Huỷ đơn sau khi báo không có hàng:** XECA vốn từ chối huỷ đơn chặng 1 đã có báo xuất kho ("kho tổng đã xuất kho — không sửa/huỷ được"), nên
  luồng của quyết định 4 bị tắc. Sửa: XECA cho huỷ **chỉ khi** đang chờ sau báo "không có hàng nào"; mọi trường hợp khác vẫn khoá như cũ.
- **Lỗi có sẵn — "Gửi lại" của đơn chặng 1 đã xuất kho mà vận đơn Lilog đã huỷ** gửi lại báo xuất kho thay cho lệnh huỷ. Sửa: vận đơn đã huỷ thì
  gửi lại lệnh huỷ (`worker.resend`).
- Nhãn "nhập lại tay" / "không đồng ý" chỉ hiện khi tài xế chưa nhận hàng.
- Sự kiện báo thiếu: mỗi dòng có thêm `qty` = số thực nhận (đúng quy ước các sự kiện khác, để qua lược đồ kiểm của gói).

**Kết quả thử hai chiều trên bộ giả lập (01/12/2026, đơn riêng VD58–VD62, không thuộc bộ dữ liệu bấm thử):**

| Kịch bản | Kết quả |
|---|---|
| 72 lon, báo 48, duyệt | Kho tổng +24 đúng lô 65, hạn dùng, vị trí xuất; phiếu nhập trả `XECA-NL-…-2`; XECA nhận báo lần 2 (dòng 48), tờ khai cũ huỷ; in tờ khai mới `…-A`; tài xế nhận hàng theo 48 |
| Gửi lại cùng sự kiện: lần 2 (hộp thư Lilog: trùng mã), lần 3 (xoá hộp thư: trùng `seq`), lần 4 (lùi `seq`, bộ xử lý chạy lại thật: lớp "theo lần báo") | Tồn không đổi, vẫn một phiếu nhập trả |
| Không đồng ý | Thiếu lý do bị từ chối; có lý do: tồn không đổi, XECA mở khoá, ghi điểm kiểm có lý do; tài xế nhận đủ |
| Chế độ `auto` | Tự nhập lại dưới `svc-xeca`, XECA nhận báo lần 2 |
| Mọi dòng bằng 0 | Duyệt: nhập lại toàn bộ, không báo xuất kho mới; XECA khoá "chờ BTCOM huỷ đơn"; huỷ vận đơn trên Lilog → XECA huỷ đơn |
| Màn hình 1366 điểm ảnh | Số "1 chờ duyệt nhập lại" trên thẻ, bảng so sánh, ảnh, hai nút; không cuộn ngang |

### 13.1. Tiêu chí 8.5 số 4 (sửa 01/12/2026)

**Tài xế nhập số lớn hơn số đã xuất: XECA không cho nhập, không gửi gì sang Lilog, tồn kho không đổi; thông báo trên ứng dụng nói rõ cách xử lý.**

### 13.2. Kiểm thử đi đường thật cho từng tiêu chí (bài học bấm thử VD66)

Mỗi tiêu chí có ít nhất một kiểm thử đi qua: hành động của tài xế qua máy trạng thái → `lib/shortage.prepare` (đúng hàm `lib/transition.js` gọi)
→ sự kiện (tệp mẫu `test/fixtures/goi-j/*.json`, hai kho giống hệt nhau, gói tự so khi chạy cạnh mã XECA) → `handleEvent` của gói (kiểm dữ liệu,
hộp thư, `seq`, bộ xử lý) → "Duyệt nhập lại" / "Không đồng ý" → lời gọi gửi XECA; chiều ngược đi qua đúng hàm nhận của XECA (`lib/ingest.js`).
Ranh giới giả lập: kho dữ liệu, nghiệp vụ kho `returnDiff` của Lilog (đã chạy thật trên bộ giả lập). Phần ghi DB thật của `transition.act`: `it_flow.js`.

| Tiêu chí | Trước khi rà | Kiểm thử đường thật hiện có |
|---|---|---|
| 1 — một mặt hàng bằng 0 | Gói: chỉ gọi thẳng `plan` / bộ xử lý với sự kiện tự viết | XECA `test_shortage_path.js` (sự kiện, khoá; báo lần 2 → còn 3 mặt hàng, huỷ tờ khai cũ); gói `test_shortage_path.js` (handleEvent → chờ duyệt → duyệt → nhập lại 12 đúng lô, báo lần 2) |
| 2 — 72 nhận 48 | Gói: sự kiện tự viết | Hai kho, như trên |
| 3 — gửi lại hai lần | Gói: gọi thẳng bộ xử lý ba lần | Gói: cùng sự kiện qua `handleEvent` ba lần (trùng hộp thư; xoá hộp thư + lùi `seq` → lớp "theo lần báo") |
| 4 — nhập nhiều hơn | Chỉ kiểm thử hàm phân loại (**sai đường**) | XECA: máy trạng thái chặn, đúng câu báo, không có sự kiện |
| 5 — tắt thiết lập Lilog | Gói: sự kiện tự viết | XECA: tắt thì không gửi; gói: handleEvent ở `off` → nhãn nhập lại tay, nút duyệt bị từ chối |
| 6 — nhận hàng số mới | Chỉ `it_flow` (không có tờ khai mới) | XECA: báo lần 2 → hết chờ → nhận hàng 48 qua máy trạng thái |
| Không đồng ý | Gói: sự kiện tự viết | Gói: handleEvent → "Không đồng ý" → lời gọi XECA; XECA: hàm nhận → mở khoá → nhận đủ 6 |
| Mọi dòng bằng 0 | Gói: sự kiện tự viết | Hai kho: sự kiện all_zero → duyệt nhập lại toàn bộ, không báo xuất kho; XECA nhận lệnh huỷ dù đã xuất kho |


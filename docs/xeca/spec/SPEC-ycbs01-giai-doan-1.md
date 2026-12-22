# SPEC — Yêu cầu bổ sung số 01 (giai đoạn 1): đủ điều kiện chạy đơn hàng thật

> **Cập nhật 22/12/2026 — bản "luồng đúng tròn":** §5.3 (bước 7) đã đổi — tờ khai điện tử do XECA tự cấp khi nhận báo xuất kho; không chờ in, không bắt buộc ảnh tờ khai đã ký. Xem [SPEC-ycbs03-luong-tron-chang-1.md](SPEC-ycbs03-luong-tron-chang-1.md); chỗ nào khác thì theo tài liệu đó.

- **Ngày:** 26/10/2026 · **Trạng thái:** Draft, chờ Arch Lead duyệt (§17). Chưa code.
- **Căn cứ:** `XECA_YeuCauBoSung_01_v1.2.docx` (XECA-KV-YCBS-01 v1.2, 26/10/2026). Tài liệu này **thay** URD bổ sung v1.3-BS05; SPEC viết theo BS05 trước đó đã bỏ.
  - Xung đột với tài liệu cũ: theo YCBS-01.
  - Nội dung chỉ có ở tài liệu cũ: bỏ.
- **Mã dẫn chiếu:** `D01–D16` là quy tắc đã chốt (YCBS-01 §2); `YC1-xx` là nhóm yêu cầu. Mỗi nhánh, PR và ca kiểm thử ghi mã `YC1-xx` (YCBS-01 §1.2).
- **Phạm vi:** 3 repo.
  - **Server và web XECA:** module `xeca-khovan`.
  - **Lilog BTCOM:** module `integ-xeca`.
  - **App tài xế.**
- **Đọc cùng:** SPEC-xeca-khovan-v1, SPEC-lilog-btcom-tich-hop, SPEC-xeca-driver-app-v1, ADR XK-0002, XK-0003, XK-0009.
- **Phụ lục kỹ thuật** `XECA-KV-YCBS-01-PLKT`: **bỏ qua** (người dùng, 26/10/2026). Giao tiếp (§11), lỗi phải sửa và cấu hình (§13) do spec này quy định.
- **Trả lời ngày 26/10/2026:** b7 lệch thì nhập lại phần chênh (§6.3); quy cách lấy từ trường `product.items_per_box` (§3.3); thông báo cho Vận hành BTCOM ở b13 là chuông web XECA (§6.5); bảng lượt tính phí còn chưa rõ, để mở (§7.3, §18).

## 1. Tóm tắt thay đổi

| YC | Nội dung | XECA | Lilog | App |
|---|---|:-:|:-:|:-:|
| YC1-01 | Lilog làm chủ tồn, lô, HSD, phiếu kho, sản phẩm, khối lượng, quy cách, đơn giá; XECA chỉ đọc. XECA làm chủ đơn, mốc, ảnh, số thực tế, biên bản, tờ khai, phiếu PX, bảng giá, bảng kê, lịch | ✓ | ✓ | |
| YC1-02 | b1–2: mỗi đợt một KV1; mã nhóm đơn; người nhận tại bến; chặn dòng 0 kg; cảnh báo > 1.500 kg | ✓ | ✓ | |
| YC1-03 | b3–6: ô Chuyến xe; giờ nhận ≥ chốt + 4 giờ; Vận hành XECA phân công tài xế XECA trước giờ nhận ≥ 30 phút; đổi tên "tài xế nội bộ BTCOM" → "tài xế XECA" | ✓ | | ✓ |
| YC1-04 | b7: **Lilog xuất phiếu chuyển kho trước** → báo XECA trong 60 giây → thủ kho in tờ khai 02 liên (XECA cấp số) → tài xế xác nhận sau cùng, kèm ảnh tờ khai đã ký. Bỏ PIN/OTP. Báo chênh lệch → tờ khai mới hậu tố -A | ✓ | ✓ | ✓ |
| YC1-05 | b8–9: khối Người nhận tại bến; mã bàn giao dùng được khi cả hai bên ngoại tuyến; biên bản chênh lệch điện tử hai tài xế xác nhận; bỏ biển số | ✓ | | ✓ |
| YC1-06 | b10–13: lô, HSD chỉ đọc từ Lilog; dòng hết hạn hoặc hỏng không nhập kho, có biên bản; thiếu HSD gắn cờ; báo nhập kho theo lô | ✓ | ✓ | |
| YC1-07 | b14: lệnh giao tạo từ **Phiếu xuất kho có sẵn**, Lilog phân bổ theo FEFO, gửi kèm mã phiếu, mã đơn V4, đơn giá, quy cách, lô, HSD; mỗi phiếu chỉ một KV2 đang mở | ✓ | ✓ | |
| YC1-08 | b15–20: in phiếu PX 03 liên; tài xế nhận phiếu; giao lại; Trả về kho; Đã nhận 02 liên; XECA đã nhận liên 3; tiến trình chứng từ | ✓ | ✓ | ✓ |
| YC1-09 | Sửa và huỷ chỉ trên Lilog, khi hàng chưa đi (KV1 trước báo xuất kho, KV2 trước b17) | ✓ | ✓ | |
| YC1-10 | Khối lượng theo danh mục; bảng giá 1.508 và 1.400 đ/kg; lượt tính phí; bảng kê tháng | ✓ | | |
| YC1-11 | Tờ khai 02 liên; phiếu PX 03 liên; biên bản chênh lệch; nhật ký in; bản ký đưa lên bằng ảnh hoặc tệp quét | ✓ | ✓ | |
| YC1-12 | Vai trò mới (Vận hành BTCOM, BTCOM xem, Đối soát, Hỗ trợ, Đối tác xem); XECA không làm thay Sao Nghệ; Quản trị và Hỗ trợ không thao tác nghiệp vụ; tự khoá tài khoản sau 60 ngày | ✓ | | ✓ |
| YC1-13 | Chỉ Telegram và thông báo đẩy; lịch làm việc, ngày lễ; mỗi cảnh báo gửi một lần cho mỗi mốc, gửi cả nhóm XECA và nhóm kho; thêm nhóm BTCOM | ✓ | | |
| YC1-14 | Bảng trạng thái duy nhất cho KV1, tờ khai, KV2, tiến trình PX | ✓ | ✓ | ✓ |
| YC1-15 | Trao đổi Lilog ↔ XECA: không trùng, đúng thứ tự, tự gửi lại tối đa 24 giờ rồi báo Telegram, tra cứu theo mã đơn; XECA tra tồn kho Sao Nghệ trên Lilog | ✓ | ✓ | |
| YC1-16 | App: giờ và toạ độ lấy lúc bấm; lệch đồng hồ ≤ 5 phút; ngoại tuyến không mất dữ liệu; chặn đăng xuất; buộc cập nhật; ảnh ≤ 10 tấm, 1.600 px, chụp trực tiếp | ✓ | | ✓ |

**Ngoài phạm vi** (tài liệu số 02, D02): khu hàng trả, hàng hỏng, quá hạn; huỷ hoặc sửa khi hàng đã đi; ngoại lệ giao nhận ("không gặp", từ chối tại bến, sự cố, chuyển tải); hoàn tác; kiểm kê; lô cận hạn; thu hồi và trả hàng; thời hạn lưu. Trong giai đoạn 1, các việc này xử lý ngoài hệ thống. Riêng b18 có "Trả về kho" (§6.8).

## 2. Quyết định thiết kế kỹ thuật (đề xuất, cần Arch Lead)

| # | Quyết định | Lý do |
|---|---|---|
| T1 | **Không chế độ chuyển tiếp trên server.** Phát hành xong thì **xoá dữ liệu thử** (YCBS-01 §1.3) rồi chạy luồng mới. Server vẫn nhận và bỏ qua trường biển số do app cũ gửi lên (YCBS-01 §5.4) | Chưa có đơn thật |
| T2 | **Dòng KV1 đổi thành dòng theo lô khi nhận báo xuất kho** (b7). Trước b7, `kv_request_line` là dòng đơn. Khi Lilog báo đã xuất, XECA thay các dòng bằng **một dòng mỗi lô** (gộp các vị trí cùng lô; khác lô thì tách). Bản dòng đơn gốc lưu ở `kv_request.meta.order_lines`. Từ b7 trở đi, mọi số thực tế, tờ khai và sự kiện đều theo dòng lô. KV2 vốn đã theo lô từ lúc ingest | Một bộ dòng duy nhất cho b7–b13. Trước b7 không có mốc nào ghi số theo dòng, nên thay dòng không làm mất lịch sử |
| T3 | **Chứng từ là bảng riêng** `kv_document` (tờ khai, phiếu PX, biên bản chênh lệch), có trạng thái riêng, kèm nhật ký in `kv_document_print`. Không dùng `kv_request.meta` cho chứng từ | Tờ khai có thể bị huỷ rồi cấp lại (-A, -B); YCBS-01 yêu cầu nhật ký in phía XECA |
| T4 | **Mã bàn giao dẫn xuất được**: `code = HMAC-SHA256(khoá máy chủ, request_id ‖ số tờ khai) → 6 chữ số`. Server tính sẵn và trả trong chi tiết cho tài xế XECA. Tài xế đối tác chỉ nhận `sha256(code ‖ request_id)` để kiểm ngoại tuyến | YCBS-01 §5.4: mã bắt buộc ở b9, kể cả khi hai bên cùng ngoại tuyến. Không gửi khoá xuống máy |
| T5 | **Khoá thao tác nghiệp vụ của Quản trị**: bước nghiệp vụ chỉ kiểm quyền được **cấp tường minh** qua role. Cờ `account.admin` không còn tự cho phép thao tác bước | D06, YCBS-01 §8.1 |
| T6 | **Tiền dùng `NUMERIC(15,2)`**, làm tròn tới đồng ở lớp ứng dụng. Khối lượng `NUMERIC(13,3)` theo dòng, làm tròn 0,1 kg theo lệnh khi tính phí | Quy ước DB, YCBS-01 §6 |
| T7 | **Bảng kê đọc qua materialized view** `kv_mv_charge_month`, không tính trực tiếp trên bảng nghiệp vụ | YCBS-01 §6.4, CLAUDE.md |
| T8 | **Lilog: chuyển logic FEFO của b7 sang nút "Xuất kho XECA"** trên màn Vận đơn gửi XECA. Giữ nguyên thuật toán (`pick-plan.js`, xuất theo vị trí), chỉ đổi người kích hoạt: thủ kho bấm, thay vì sự kiện `picked_up`. Handler `picked_up` chỉ còn cập nhật trạng thái vận đơn | D08 "Lilog xuất phiếu trước"; không sửa logic xuất kho |

## 3. Dữ liệu

### 3.1. XECA — cột mới trên bảng có sẵn

| Bảng | Cột | Kiểu | Ghi chú |
|---|---|---|---|
| `kv_request` | `group_code` | `VARCHAR(50)` | Mã nhóm đơn (YC1-02), có index, chỉ để lọc |
| | `receiver_name`, `receiver_phone`, `receiver_note` | `VARCHAR` | Người nhận tại bến (KV1). SĐT là PII (§9.3) |
| | `receiver_time` | `TIMESTAMPTZ` | Giờ hẹn nhận |
| | `bus_trip` | `VARCHAR(50)` | Chuyến xe (b4) |
| | `v4_order_code` | `VARCHAR(50)` | Mã đơn V4 (KV2) |
| | `shipped_report_no` | `INTEGER` | Số lần Lilog báo xuất kho / điều chỉnh (KV1) |
| | `delivery_attempts` | `SMALLINT DEFAULT 0` | Số lượt giao (KV2) |
| `kv_request_line` | `unit_weight` | `NUMERIC(13,3)` | kg/đơn vị tại lúc phát hành (YC1-10 §6.1); `weight = qty × unit_weight` |
| | `unit_price` | `NUMERIC(15,2)` | Đơn giá bán từ phiếu OUT (KV2) |
| | `pack_size` | `NUMERIC(13,3)` | Quy cách: số đơn vị mỗi thùng (KV2) |
| | `missing_expiry` | `BOOLEAN DEFAULT false` | Cờ thiếu HSD (b12) |
| | `stock_in_status` | `VARCHAR(20)` | b12: `stocked` / `expired` / `damaged` / `short` |
| `kv_checkpoint` | `clock_skew_ms` | `INTEGER` | Độ lệch đồng hồ máy so với server khi đồng bộ (YC1-16) |
| | `clock_flag` | `BOOLEAN DEFAULT false` | Lệch > 5 phút: dùng giờ server |
| `kv_hub` | (dùng lại `receiver_*`) | — | Tiêu đề pháp nhân phiếu PX = `receiver_*` của kho trung chuyển |

### 3.2. XECA — bảng mới (`models/kv.*.js`, index ở `lib/schema.js`)

| Bảng | Cột chính | Dùng cho |
|---|---|---|
| `kv_document` | `id UUID`, `request`, `kind` (`tokhai`/`px`/`bbcl`), `no`, `revision` (0, 1=A…), `status`, `data JSONB` (bản chụp nội dung in), `issued_at`, `cancelled_at`, `cancel_reason`, `created_at`, `updated_at` | Tờ khai, phiếu PX, biên bản chênh lệch. Unique `(kind, no)` |
| `kv_document_print` | `id`, `document`, `print_no`, `printed_by`, `channel` (`lilog`/`web`), `reason`, `file_sha256`, `printed_at`, `created_at` | Nhật ký in, chỉ thêm (YC1-11 §7.3) |
| `kv_document_file` | `id`, `document`, `step`, `file_key`, `uploaded_by`, `replaced_by`, `created_at` | Bản ký đưa lên (ảnh / tệp quét). Không xoá; thay bằng bản mới, có nhật ký (YC1-11 §7.3) |
| `kv_tariff` | `id`, `relation` (`btcom_xeca`/`xeca_partner`), `party` (chủ hàng / đối tác), `price_per_kg NUMERIC(15,2)`, `valid_from DATE`, `valid_to DATE`, `created_by`, `created_at`, `updated_at` | Bảng giá có hiệu lực; mọi lần sửa ghi `sys_log` (audit) |
| `kv_charge` | `id`, `request`, `kind` (`delivered`/`redelivery`/`returned`/`adjustment`), `attempt_no`, `occurred_at`, `weight_kg NUMERIC(13,1)`, `btcom_price`, `btcom_amount`, `partner_price`, `partner_amount` (`NUMERIC(15,2)`), `note`, `created_by`, `created_at` | Lượt tính phí, ghi trong transaction b18 / Trả về kho / dòng điều chỉnh. Chỉ thêm |
| `kv_statement` | `id`, `relation`, `party`, `period` (`YYYY-MM`), `status` (`draft`/`closed`/`confirmed`/`disputed`/`auto_accepted`), `total`, `closed_at`, `closed_by`, `created_at`, `updated_at` | Bảng kê tháng. Unique `(relation, party, period)` |
| `kv_statement_feedback` | `id`, `statement`, `charge`, `status` (`agree`/`dispute`), `note`, `by`, `created_at` | Phản hồi từng dòng |
| `kv_holiday` | `date DATE PK`, `name`, `created_at`, `updated_at` | Lịch ngày lễ (YC1-13) |
| `kv_owner` | `owner` (wh.storer, unique), `telegram_chat`, `created_at`, `updated_at` | Nhóm Telegram BTCOM theo chủ hàng (YC1-13 §9.1) |
| `kv_alert` | `id`, `request`, `rule`, `milestone`, `sent_at` · unique `(request, rule, milestone)` | Mỗi cảnh báo gửi đúng một lần cho mỗi mốc |

Bảng kê đọc qua MV `kv_mv_charge_month` (§7.4), làm mới khi chốt kỳ và theo lịch đêm.

### 3.3. Lilog — thay đổi dữ liệu

- `xeca_link`: thêm `group_code`, khối người nhận tại bến (b1), `shipped_report_no`, `last_shipped_at`.
- **KV2 từ phiếu OUT:** liên kết `tp_order` ↔ phiếu OUT có sẵn (b14, §6.6).
- **Quy cách:** trường có sẵn `product.items_per_box` ("Quy cách", số đơn vị cơ bản mỗi thùng). Lilog gửi `pack_size` = `items_per_box` đổi sang đơn vị của dòng (dòng ở đơn vị cơ bản thì bằng nguyên giá trị). `items_per_box` = 0 hoặc rỗng thì gửi `null`, XECA chặn in phiếu PX (§8.2). Không thêm trường số kiện: **số kiện = số lượng ÷ quy cách** (YC1-11 §7.2).
- Nhật ký in tờ khai **ở XECA** (`kv_document_print`, kênh `lilog`). Lilog không cần bảng nhật ký riêng.

## 4. Trạng thái (YC1-14) — nhãn duy nhất dùng ở mọi màn hình, thông báo, mẫu in, sự kiện

### 4.1. KV1

| Nhãn | Mã (`sm.S`) | Bước |
|---|---|---|
| Chờ Sao Nghệ xác nhận | `waiting_confirm` | 1–2 |
| Sao Nghệ từ chối | `rejected` | 3 |
| Sao Nghệ đã xác nhận | `confirmed` | 3 |
| Đã có lịch nhận | `scheduled` | 4 |
| Đã phân công tài xế XECA | `hn_assigned` | 5 |
| Tài xế XECA đã nhận việc | `hn_accepted` | 6 |
| Đang chuyển ra bến | `picked_up` | 7 |
| Chờ Sao Nghệ nhận tại bến | `awaiting_handover` | 8 |
| Sao Nghệ đã nhận tại bến | `handed_over` | 9 |
| Đang về kho Sao Nghệ | `in_transit` | 10 |
| Chờ nhập kho | `awaiting_stock_in` | 11 |
| Đã nhập kho Sao Nghệ | `closed` | 12–13 |
| Đã huỷ | `cancelled` | YC1-09 |

`handover_refused` không còn là nhánh của giai đoạn 1. Trạng thái này chỉ còn trong code cho tài liệu số 02. Action `refuse_handover` bị gỡ khỏi role mặc định.

### 4.2. Tờ khai (`kv_document.kind = tokhai`)

`issued` "Đã cấp số" → `handed_over` "Đã bàn giao" (khi tài xế xác nhận b7) | `cancelled` "Đã huỷ" (khi Lilog báo điều chỉnh xuất kho). Số đã huỷ không dùng lại.

### 4.3. KV2

| Nhãn | Mã | Bước |
|---|---|---|
| Chờ Sao Nghệ xác nhận | `waiting_confirm` | 14 |
| Sao Nghệ từ chối | `rejected` | 15 |
| Sao Nghệ đã xác nhận | `confirmed` | 15 |
| Đã gán tài xế giao | `assigned` | 16 |
| Đã xuất kho – đang giao | `shipped` | 17 |
| Đã giao – chờ biên bản | `delivered` | 18 |
| Trả về kho | `returned` | 18 |
| Hoàn tất | `completed` | 19 |
| Đã nhận 02 liên | `archived` | 20 |
| Đã huỷ | `cancelled` | YC1-09 |

### 4.4. Tiến trình chứng từ PX (theo KV2, không nhảy bước)

Đã in 03 liên (`kv_document.status = printed`) → Tài xế đã nhận phiếu (`received_by_driver`) → Đã xuất kho (KV2 `shipped`) → Đã giao (KV2 `delivered`) → Đã nhận 02 liên (KV2 `archived`) → XECA đã nhận liên 3 (`copy3_received`). Màn hình ghép từ trạng thái phiếu và trạng thái KV2. Phiếu bị vô hiệu khi KV2 bị sửa (`cancelled`).

## 5. State machine (`lib/state-machine.js`)

Mọi chuyển trạng thái (cả `kv_document.status`) đi qua `KvRequest.transition()`: một transaction, optimistic lock `version`, ghi `kv_checkpoint` và `kv_outbox`. Quyền theo bước sinh từ ACTIONS (`kv_bNN_<action>`, ADR XK-0009). Action mới thì quyền mới tự sinh, role mặc định bổ sung ở `lib/roles.js`.

### 5.1. Kiểm ba lớp (YCBS-01 §8.1)

1. **Quyền:** cấp tường minh qua role (T5).
2. **Phạm vi:**
   - bước của Sao Nghệ (3, 4, 9–12, 15–20 phía đối tác): người làm phải thuộc kho trung chuyển của đơn (`kv_hub_user`), nếu không thì máy chủ từ chối dù có quyền (D06);
   - bước tài xế: phải là tài xế được giao (như hiện nay);
   - ngoài phạm vi thì trả `NOT_FOUND` (đã có).
3. **Trạng thái:** `from` của action.

### 5.2. Bảng action (chỉ liệt kê action mới hoặc đổi; action khác giữ như SPEC-xeca-khovan-v1 §3)

| Bước | Action | Ai | Đổi trạng thái | Guard / ghi chú |
|---|---|---|---|---|
| 3 | `confirm` (đổi) | Vận hành đối tác | như cũ | Một KV1 gán một tài xế đối tác. Có thể nhập/sửa người nhận tại bến |
| 3 | `set_receiver` (mới) | Vận hành đối tác | không | Sửa người nhận tại bến khi đơn chưa qua b6; ghi `changed_at` để app hiện băng "Người nhận đã thay đổi" |
| 4 | `schedule` (đổi) | Tài xế đối tác | như cũ | `receiver_time` ≥ thời điểm chốt + **4 giờ**; nhận `bus_trip` ≤ 50 ký tự. Giờ chốt: giờ máy nếu lệch ≤ 5 phút (§10.1) |
| 5 | `assign_hn` (đổi) | **Vận hành XECA** | như cũ | Tài xế phải có role "XECA - Tài xế XECA" và đang hoạt động; phân công trước `receiver_time` **≥ 30 phút**. Bỏ quyền này khỏi mọi role phía BTCOM |
| 6 | `accept_hn` (đổi) | Tài xế XECA | như cũ | Chặn khi chưa có `receiver_name`/`receiver_phone` ("bắt buộc trước bước 6") |
| 7 | `pick_up` (đổi) | Tài xế XECA | `hn_accepted` → `picked_up` | Bỏ `confirm_method`/`confirm_by` (D07). Điều kiện: đã có báo xuất kho của Lilog (`shipped_report_no > 0`), tờ khai `issued`, **số thực nhận = số đã xuất ở mọi dòng lô** (lệch thì phải dùng `report_pickup_diff`), ảnh `goods` và ảnh `tokhai` (bắt buộc cả hai). Trong cùng transaction: tờ khai → `handed_over`. Sự kiện `transport_request.picked_up` kèm số theo lô và số tờ khai; Lilog **không xuất kho** theo sự kiện này (§11.3) |
| 7 | `report_pickup_diff` (mới) | Tài xế XECA | không | Dòng, số thực, lý do, ảnh. Báo Telegram nhóm XECA và nhóm BTCOM. Chờ Lilog báo điều chỉnh |
| 7 | (hệ thống) `lilog_shipped` | Lilog | không | Nhận báo xuất kho / điều chỉnh (§11.2). Thay dòng theo lô (T2). Nếu đã có tờ khai `issued` thì huỷ tự động (`cancelled`, lý do "Điều chỉnh xuất kho lần n"); lần cấp sau dùng hậu tố -A, -B… |
| 7 | (hệ thống) `issue_tokhai` | Lilog | không | Cấp số / trả tệp (§11.2). Điều kiện: đơn `hn_accepted` và đã có báo xuất kho |
| 8 | `request_handover` (đổi) | Tài xế XECA | như cũ | Mã bàn giao theo T4 (không sinh ngẫu nhiên nữa). Gửi thông báo đẩy cho tài xế đối tác |
| 9 | `receive_handover` (đổi) | Tài xế đối tác | như cũ | Nhập số thực từng dòng lô, ảnh hàng, mã bàn giao (bắt buộc; kiểm bằng hash khi ngoại tuyến). **Bỏ** sinh tờ khai, bỏ `vehicle_plate` (nhận thì bỏ qua). Lệch số thì bắt buộc lý do, ảnh và tạo biên bản `bbcl` trạng thái `pending` |
| 9 | `confirm_diff_report` (mới) | Tài xế XECA | không | Xác nhận biên bản chênh lệch b9 → `bbcl.status = confirmed` (hai tài xế cùng xác nhận) |
| 12 | `stock_in` (đổi) | Vận hành đối tác | như cũ | Input chỉ có số thực nhập và lý do theo dòng lô. **Từ chối** nếu có `lot`/`expired_date`. Dòng có `expired_date` < ngày nhập: tự đặt `stock_in_status = expired`, không nhập, bắt buộc ảnh. Dòng đánh dấu hỏng (`damaged` + ảnh + mô tả): không nhập. Dòng thiếu HSD: nhập, `missing_expiry = true`. Nhập thiếu: lý do. Có dòng lệch / hết hạn / hỏng thì tạo `bbcl` b12. Đơn vẫn đóng với các dòng còn lại |
| 15 | `propose_lot_change` | Vận hành đối tác | không | Giữ như hiện có (đề xuất đổi lô có lý do, ảnh; BTCOM sửa trên Lilog) |
| 17 | `print_px` (thay `mark_printed`) | Vận hành đối tác | không | Sinh phiếu PX 03 liên (§8.2); phiếu → `printed`; ghi nhật ký in. In lại cùng số. Thiếu trường bắt buộc thì chặn |
| 17 | `receive_px` (mới) | Tài xế đối tác | không | Phiếu `printed` → `received_by_driver` |
| 17 | `ship` (đổi) | Tài xế đối tác | `assigned` → `shipped` | Cần phiếu `received_by_driver` (thay điều kiện `printed_at`) |
| 18 | `deliver` (đổi) | Tài xế đối tác | `shipped` → `delivered` | Số thực giao từng dòng; lệch thì lý do và ảnh; ô "Bên nhận không ký". Ghi lượt phí (§7.3) |
| 18 | `delivery_failed` (mới) | Tài xế đối tác | không (giữ `shipped`) | Bưu điện đóng cửa / không có người: giờ, toạ độ, ảnh; `delivery_attempts + 1`; ghi lượt phí theo D12 |
| 18 | `return_to_warehouse` (mới) | Vận hành đối tác | `shipped`/`delivered` → `returned` | Số thực về kho kèm ảnh; sự kiện `transport_request.returned`; Telegram nhóm BTCOM và nhóm XECA; lượt phí "trả về kho" |
| 19 | `complete` (đổi nhãn ảnh) | Tài xế đối tác | như cũ | Ảnh 03 liên đã ký (`receipt`) và ảnh hàng (`goods`), bắt buộc cả hai |
| 20 | `archive` (đổi nhãn) | Vận hành đối tác | `completed` → `archived` | "Đã nhận 02 liên" |
| 20 | `receive_copy3` (mới) | Vận hành XECA | không | Phiếu → `copy3_received`; chọn nhiều KV2 theo tháng được |
| — | (Lilog) `updated` / `cancelled` (đổi điểm khoá) | Lilog | §6.9 | KV1 khoá khi đã có báo xuất kho; KV2 khoá khi đã `shipped` |

Gỡ khỏi role mặc định action không dùng ở giai đoạn 1: `refuse_handover` (từ chối tại bến thuộc tài liệu số 02). Giữ `decline_hn` (YCBS-01 §5.2: tài xế XECA từ chối việc ở b6) và `mark_printed` đổi thành `print_px` — quyền `kv_b17_mark_printed` chuyển sang `kv_b17_print_px` trong `migrateLegacyGrants()`.

## 6. Yêu cầu theo bước — chi tiết thực hiện

### 6.1. b1–2 (YC1-02)

- **Lilog — màn Tạo yêu cầu XECA chặng 1:**
  - thêm "Mã nhóm đơn" (tuỳ chọn);
  - thêm khối người nhận tại bến (tuỳ chọn): họ tên, SĐT, giờ hẹn, ghi chú.
- **XECA ingest:**
  - mọi dòng phải có `unit_weight > 0`; thiếu thì `VALIDATION` kèm **danh sách mã hàng** thiếu;
  - `weight = qty × unit_weight`, lưu theo dòng, không đổi khi Lilog sửa danh mục sau đó;
  - tổng > 1.500 kg: nhận đơn và trả `warnings: ["Tổng 1.600 kg vượt 1.500 kg sức chứa khoang hàng xe khách"]`; Lilog hiện cảnh báo; web XECA hiện nhãn cảnh báo.
- **Thông báo b2:** thông báo đẩy cho Vận hành đối tác của kho, tin Telegram nhóm kho.
- **Web XECA:** danh sách lọc và hiển thị theo `group_code`.

### 6.2. b3–6 (YC1-03)

> **Thay đổi 20/12/2026 (quyết định anh Toàn):** bỏ "giờ nhận ≥ chốt + 4 giờ" (máy chủ và ứng dụng) và bỏ "phân công tài xế XECA trước giờ nhận ≥ 30 phút" cùng "giờ có mặt sớm hơn giờ nhận ≥ 30 phút". Không chặn thao tác theo thời gian; nhắc SLA giữ nguyên.

Theo bảng §5.2. Đổi nhãn "tài xế nội bộ BTCOM" thành "tài xế XECA", "Đã phân công tài xế nội bộ" thành "Đã phân công tài xế XECA" ở mọi màn hình, thông báo, mẫu in (rà `views/`, `lib/notifier.js`, app `action_spec.dart`).

### 6.3. b7 (YC1-04) — trình tự

1. Đơn ở "Tài xế XECA đã nhận việc".
2. **Lilog:** thủ kho bấm **"Xuất kho XECA"** trên vận đơn (T8): FEFO trên cả kho tổng, tách dòng theo vị trí, trừ tồn. Xuất thành công thì xếp báo xuất kho (§11.2 L3) và gửi tới XECA **trong 60 giây**.
3. **XECA:** nhận báo xuất kho, thay dòng theo lô (T2), `shipped_report_no = n`.
4. **Lilog:** thủ kho bấm **"In tờ khai"** → gọi XECA cấp số (§11.2 L5) → nhận PDF 02 liên (≤ 10 giây với 95% lần gọi, tối đa 30 giây) → in → ký ô Người gửi hàng → giữ liên 1, giao hàng và liên 2 cho tài xế.
5. **App:** tài xế mở b7, thấy số tờ khai và các dòng lô kèm số đã xuất; nhập số thực nhận, chụp ảnh hàng và ảnh tờ khai đã ký, bấm "Xác nhận đã nhận hàng".
6. **XECA:** `pick_up` → "Đang chuyển ra bến", tờ khai "Đã bàn giao", mở b8, gửi sự kiện `picked_up` sang Lilog.

**Chênh lệch:**
1. Tài xế bấm `report_pickup_diff`.
2. Thủ kho bấm **"Nhập lại phần chênh"** trên vận đơn XECA của Lilog: nhập số chênh của từng lô về đúng kho tổng, **giữ lô và HSD gốc**, theo cách Lilog đang tạo phiếu nhập trả (như `XECA-TRA-…` khi giao thiếu), nhưng **ghi nhận ngay**, không để nháp. Phiếu chuyển kho giữ nguyên; số đã xuất thực = đã xuất − đã nhập lại.
3. Lilog gửi báo xuất kho lần n+1 với số thực đã xuất theo lô.
4. XECA tự huỷ tờ khai cũ.
5. Thủ kho in tờ khai mới (hậu tố -A) và thu hồi 02 liên cũ.

**Không cấp số được** (mất kết nối, chưa có báo xuất kho): Lilog hiện dòng lỗi màu đỏ kèm lý do, xe không rời kho. Sau 15 phút kể từ báo xuất kho mà chưa in thì cảnh báo (§9.3).

**Ngoại tuyến:** app cho làm b7 ngoại tuyến nếu chi tiết đã tải có số tờ khai và dòng lô; server kiểm lại khi đồng bộ.

### 6.4. b8–9 (YC1-05)

- **Khối Người nhận tại bến** ở b6 và b8: lấy `receiver_*` của KV1, **không** lấy hồ sơ tài xế đối tác.
  - Chỉ tài xế XECA được giao thấy SĐT; ẩn sau khi đơn đóng.
  - Xem được khi ngoại tuyến.
  - `receiver_changed_at` mới hơn bản đã tải thì hiện băng "Người nhận đã thay đổi".
- **b8:** mã bàn giao theo T4; thông báo đẩy cho tài xế đối tác.
- **b9:**
  - đối chiếu số tờ khai trên màn hình với tờ khai giấy;
  - số thực nhận từng dòng lô;
  - ký liên 2 trên giấy, ảnh hàng, mã bàn giao;
  - không có ô biển số;
  - lệch số thì có biên bản điện tử, hai tài xế xác nhận.
- **Không gặp / không nhận:** xử lý bằng điện thoại. Vận hành XECA ghi chú trên đơn (action `add_note`, không đổi trạng thái). Đơn giữ nguyên trạng thái.

### 6.5. b10–13 (YC1-06)

- **b10–11:** giữ nguyên.
- **b12:** dòng lô chỉ đọc (mã lô, HSD, số nhận tại bến). Quy tắc theo §5.2. Có nút in phiếu nhập kho 01 bản (tuỳ chọn, dữ liệu từ Lilog qua tra cứu §11.3 L-stock hoặc bản chụp của XECA).
- **Sửa lô/HSD từ Lilog (§11.2 L4):**
  - trước b12: XECA ghi đè và ghi nhật ký trước – sau;
  - sau b12: chỉ nhận sửa HSD, không đổi lô; bỏ cờ `missing_expiry` khi đã có HSD.
- **Sự kiện `stocked_in`:**
  - dòng đã nhập: theo lô và số thực nhập;
  - dòng không nhập: lý do và mã biên bản;
  - Lilog nhập theo lô gốc của phiếu chuyển kho.
- **b13:** Telegram nhóm BTCOM, nhóm XECA; thông báo cho Vận hành BTCOM (chuông web).
- **Nhắc thiếu HSD:** hằng ngày tới khi có HSD (§9.3).
- **Đơn chạy theo flow cũ (ngoại lệ T1, golive 17/11/2026):**
  - áp dụng cho KV1 **tạo trước 09:00 ngày 17/11/2026** (giờ Việt Nam) **và** không có báo xuất kho (`shipped_report_no` = 0/trống) — Lilog đã xuất kho khi nhận `picked_up` theo flow cũ, dòng XECA là dòng đơn, không có lô;
  - b12 **không bắt buộc lô** cho các đơn này; các quy tắc còn lại giữ nguyên (lệch số phải có ảnh và biên bản, hỏng phải mô tả, hết hạn không nhập khi có HSD);
  - `stocked_in` gửi dòng không lô; Lilog nhập theo các dòng đã xuất của dòng gốc, giữ lô gốc (`batch_id`);
  - đơn tạo từ 09:00 17/11/2026, hoặc đã có báo xuất kho, vẫn bắt buộc lô như trên.
  - Sự cố: KV1-261115-00006 (TO.2611.2095) chờ b12 khi lên bản, 52 dòng không lô.

### 6.6. b14 (YC1-07) — Lilog

- **Màn tạo lệnh giao XECA:**
  - chọn **một Phiếu xuất kho có sẵn**, lọc theo điểm bưu điện, mã đơn V4, mã phiếu, ngày;
  - chỉ nhập ngày giao mong muốn và ghi chú;
  - không sửa dòng trên màn này.
- **Phân bổ:** từ tồn khả dụng của kho Sao Nghệ (một vị trí) theo FEFO, **bỏ qua lô thiếu HSD**. Thiếu tồn thì chặn, hiện số thiếu, không tạo lệnh. Một lệnh là một bưu điện, một lượt giao; không giao một phần.
- **Payload sang XECA:** mã phiếu xuất (`inventory_code`), `v4_order_code`, điểm bưu điện, dòng theo lô kèm HSD, `unit_price`, `pack_size`, `unit_weight`.
  - Điểm bưu điện gửi kèm `drop_point.contact` = "người nhận · SĐT" lấy từ vận đơn (`receiver_name`, `receiver_phone` — người nhận trên phiếu, không có thì liên hệ của điểm VNPOST). XECA bắt buộc khi in PX (§8.2).
- **XECA chống trùng:** từ chối khi phiếu xuất đã gắn một KV2 đang mở (`CONFLICT`). Kiểm trong transaction ingest bằng unique index một phần `(source_inv_code) WHERE status NOT IN (cancelled, archived, returned)`.

### 6.7. b15–17 (YC1-08)

Theo bảng §5.2. Thay nút in mẫu tờ khai ở b17 bằng "In phiếu xuất kho".

### 6.8. b18–20 (YC1-08)

- `deliver`, `delivery_failed`, `return_to_warehouse`, `complete`, `archive`, `receive_copy3` theo bảng §5.2.
- **Trả về kho:** hàng để riêng tại kho. BTCOM quyết định trên Lilog trong 02 ngày làm việc (D10). Nhắc sau 01 ngày làm việc.

### 6.9. Sửa và huỷ (YC1-09)

| Đối tượng | Được sửa/huỷ tới khi | Hệ quả trên XECA |
|---|---|---|
| KV1 | Trước khi Lilog báo xuất kho | Sửa: về `waiting_confirm`, gỡ `sn_driver` và `hn_driver`, báo cả hai tài xế. Huỷ: `cancelled`, báo huỷ lịch |
| KV2 | Trước `ship` (b17) | Sửa: về `waiting_confirm`, phiếu PX đã in → `cancelled`. Huỷ: `cancelled`, gỡ liên kết phiếu |
| Sau các mốc trên | — | XECA trả `LOCKED` kèm lý do; Lilog hiện lý do cho người thao tác, không gửi lại (§11.1) |

Không phát sinh phí khi sửa hoặc huỷ.

## 7. Khối lượng, bảng giá, bảng kê (YC1-10)

### 7.1. Khối lượng

- **Một dòng:** `weight = qty × unit_weight`, lưu lúc phát hành.
- **Một lệnh hoặc một lượt:** tổng theo số thực tế của lượt đó, làm tròn 0,1 kg.
- **Cân mẫu lệch > 5%:** Vận hành đối tác bấm "Báo lệch khối lượng" (mã hàng, kg cân, ảnh) → Telegram nhóm BTCOM. Không tính lại đơn cũ.

### 7.2. Bảng giá

- **Giá:** `kv_tariff` có ngày hiệu lực. Quản trị sửa, có audit. Giá mặc định khi cài: BTCOM → XECA **1.508 đ/kg**, XECA → Sao Nghệ **1.400 đ/kg** (đã gồm VAT).
- **Quyền xem giá:**
  - giá BTCOM: Vận hành BTCOM, BTCOM xem, Đối soát, Quản trị;
  - giá Sao Nghệ: Vận hành đối tác, Đối tác xem, Đối soát, Quản trị;
  - kiểm bằng quyền `kv_price_btcom`, `kv_price_partner` ở API, không chỉ ẩn trên giao diện.

### 7.3. Lượt tính phí (`kv_charge`, ghi trong transaction)

| Lượt | Khi | BTCOM trả XECA | XECA trả Sao Nghệ | Khối lượng tính |
|---|---|---|---|---|
| Giao thành công | `deliver` | Có | Có | Thực giao |
| Giao lại lần 1 | `delivery_failed` lần đầu, rồi giao | Không (D12) | Không | — |
| Giao lại từ lần 2 | Mỗi lượt từ lần 2 | Có | Có | Khối lượng mang đi lượt đó |
| Trả về kho | `return_to_warehouse` | Có | Có | Khối lượng mang đi |
| Lượt khác | Đối soát ghi tay `adjustment` | Có | Có | Theo ghi chú |

- **Đơn giá:** hiệu lực tại `occurred_at`.
- **Số tiền:** `round(weight × price)` tới đồng.
- **Nghiệm thu:** 12 × 1,05 kg = 12,6 kg → BTCOM 19.001 đ, Sao Nghệ 17.640 đ.

> **Còn mở (§18):** YCBS-01 §6.3 bảng "Lượt tính phí" lệch cột (dòng Giao thành công chỉ có một ô "Có"), nên chưa rõ mỗi lượt tính cho quan hệ nào. Tạm giả định cả hai quan hệ đều tính; làm YC1-10 sau cùng, chờ XECA làm rõ.

### 7.4. Bảng kê tháng

- **Hai bảng kê:** XECA – BTCOM và XECA – Sao Nghệ.
- **Mỗi dòng là một lượt phí:** mã đơn, ngày, loại, kg, đơn giá, thành tiền. Cuối bảng có tổng và **số tiền bằng chữ**.
- **Phần thông tin (không tính tiền):** Trả về kho, dòng hết hạn / hỏng khi nhập kho, biên bản chênh lệch, dòng điều chỉnh.
- **Chốt và xác nhận:**
  - job ngày 01 lập bảng kê tháng trước (`draft`); Đối soát kiểm rồi chốt (`closed`) và xuất Excel, PDF qua mẫu in;
  - bên kia ("BTCOM xem" / "Đối tác xem") xác nhận hoặc phản hồi từng dòng trên web;
  - quá 05 ngày làm việc không phản hồi thì `auto_accepted`.
- **Đã chốt thì không sửa:** sai thì ghi dòng `adjustment` ở tháng sau.
- **Nguồn số liệu:** MV `kv_mv_charge_month`.

## 8. Chứng từ in (YC1-11)

### 8.1. Tờ khai 02 liên (mẫu `xk.printable.tokhai`, sửa mẫu mặc định)

- **Nội dung:**
  - số tờ khai, ngày giờ cấp, tuyến (kho tổng BTCOM → bến xe → kho Sao Nghệ);
  - người gửi, người nhận, đơn vị vận tải;
  - dòng hàng **theo số đã xuất** (mã, tên, đơn vị, số lượng, khối lượng, lô, HSD);
  - tổng số lượng và khối lượng;
  - cam kết không chở hàng cấm;
  - **QR** chứa số tờ khai và mã đơn.
- **Không có ô biển số.**
- **Ô ký:** Người gửi hàng (b7), Đơn vị vận tải (b9), Người nhận hàng (b12).
- **Hai liên trong một tệp:** 02 sheet giống nhau, khác ô liên: "Liên 1 – BTCOM giữ", "Liên 2 – theo hàng, Sao Nghệ lưu".
- **Số:** `TK-<mã KV1>`; cấp lại thêm hậu tố `-A`, `-B`.
- **In lại:** cùng số, cùng tệp, thêm dòng "BẢN IN LẠI LẦN n".
- **Cập nhật mẫu mặc định:** `install()` chỉ thay khi bản ghi mẫu vẫn là bản mặc định cũ (so sha256); nếu admin đã sửa thì chỉ cảnh báo.

### 8.2. Phiếu xuất kho mẫu PX 03 liên (mẫu mới `xk.printable.px`, theo PX.10009999.2610.0077)

| Ô | Dữ liệu |
|---|---|
| Đầu trang | `kv_hub.receiver_*` (đối tác) |
| Mã phiếu xuất | `inventory_code` (OUT), thiếu thì chặn in |
| Mã PRS, Email | Bỏ dòng |
| Thời gian xuất | Giờ server lúc in |
| Đơn vị nhận hàng, địa chỉ | Điểm bưu điện (bắt buộc) |
| Người nhận, địa chỉ, SĐT | Điểm nhận (bắt buộc; không in "0" hay tên công ty thay địa chỉ) |
| Diễn giải | "Xuất trước đơn hàng <v4_order_code> cho <điểm giao>" |
| Dòng hàng | STT từ 1, mã, tên, đơn vị, số lượng |
| Số kiện hàng | `qty ÷ pack_size`; lẻ thì "x thùng + y <đơn vị>"; thiếu `pack_size` thì chặn in |
| Trọng lượng | `weight` của dòng (= `qty × unit_weight`) |
| Mã vụ việc | "Bán" |
| Giá, Tiền | `unit_price`, `qty × unit_price` (bắt buộc) |
| Hạn sử dụng | Luôn có, `dd/mm/yyyy` |
| Lô | **Không có cột** |
| Dòng tổng | Tổng số kiện, trọng lượng, số lượng, tiền |
| Số tiền bằng chữ | Hàm đọc số tiếng Việt (ví dụ 14.180.000 → "Mười bốn triệu một trăm tám mươi nghìn đồng"), có unit test |
| Khối "Đơn vị lưu ý" | Giữ theo mẫu |
| 05 ô ký | Đơn vị nhận hàng, Đơn vị giao hàng, **Người lập (in sẵn họ tên người bấm in)**, Kế toán, Thủ kho |
| Bổ sung | "Liên x/3", "Bộ i/n" ở góc trên phải; **không in QR** |

- **Phân phối:** liên 1 bưu điện giữ, liên 2 Sao Nghệ, liên 3 XECA.
- **03 liên trong một tệp:** 03 sheet. In cả chuyến thì gồm các bộ `Bộ i/n`; cần làm thử với Aspose (gộp nhiều bộ vào một workbook).

### 8.3. Quy tắc chung

- **Biên bản chênh lệch (`bbcl`):** điện tử, các bên xác nhận trên app; xuất PDF có mã biên bản khi cần.
- **Nhật ký in:** mọi lần in đều ghi `kv_document_print`.
- **Bản ký đưa lên:** bằng ảnh (app) hoặc tệp quét (web), lưu ở `kv_document_file` qua `app.storage`. Không xoá, chỉ thay.
- **Không dùng chữ ký số. Không in tờ khai bằng máy in di động.**

## 9. Phân quyền (YC1-12)

### 9.1. Role mặc định (`lib/roles.js`, `ensureRoles()`)

| Role | Quyền chính | Phạm vi |
|---|---|---|
| XECA - Vận hành BTCOM | `kv_view`, `kv_price_btcom`, chuông web | Mọi đơn của chủ hàng được gán (`wh.storer.user`). Thao tác trên Lilog |
| XECA - BTCOM xem | `kv_view`, `kv_price_btcom`, xác nhận bảng kê BTCOM | Như trên |
| XECA - Tài xế XECA | b6, b7 (`pick_up`, `report_pickup_diff`), b8, b9 `confirm_diff_report` | Việc được giao |
| XECA - Vận hành XECA | `kv_view_all`, b5 `assign_hn`, `receive_copy3`, `add_note`, xem cảnh báo | Mọi kho, mọi đối tác. **Không** có quyền bước của Sao Nghệ |
| XECA - Đối soát (mới) | `kv_view_all`, `kv_price_btcom`, `kv_price_partner`, chốt và xuất bảng kê, dòng điều chỉnh, ghi phản hồi | Mọi kho |
| XECA - Hỗ trợ (mới) | Đặt lại mật khẩu, thử thông báo đẩy, cấu hình kho trung chuyển, Telegram | Kỹ thuật; không có quyền bước |
| XECA - Quản trị | Tài khoản, role, kho, mẫu in, cài đặt, bảng giá, ngày lễ, phiên bản app tối thiểu | **Không** có quyền bước (bỏ `ALL`) |
| XECA - Lilog BTCOM | ingest, báo xuất kho, sửa lô, cấp tờ khai | Kênh tích hợp |
| XECA - Vận hành đối tác | b3, `set_receiver`, b12, b15, b16, b17 `print_px`, b18 `return_to_warehouse`, b20 `archive`, sửa SĐT tài xế của mình, `kv_price_partner` | Kho của đối tác mình |
| XECA - Tài xế đối tác | b4, b9, b10, b11, b17 `receive_px` + `ship`, b18 (`deliver`, `delivery_failed`), b19 | Việc được giao |
| XECA - Đối tác xem (mới) | `kv_view`, `kv_price_partner`, xác nhận bảng kê Sao Nghệ | Kho của đối tác mình |

- Thủ kho BTCOM **không** có tài khoản XECA.
- `migrateLegacyGrants()` gỡ quyền bước khỏi role Quản trị và gỡ `assign_hn` khỏi role phía BTCOM; mọi thay đổi ghi `sys_log`.
- Người của đối tác chưa gán kho thì không thấy gì (đã có, §2c).

### 9.2. Vòng đời tài khoản

- Job hằng ngày **tự khoá** tài khoản không đăng nhập 60 ngày (trừ tài khoản dịch vụ, có danh sách loại trừ trong setting).
- Khi khoá: huỷ refresh token API (dùng lại logic `setup.js passwd`), xoá `kv_device` của tài khoản, huỷ phiên web.

### 9.3. Dữ liệu cá nhân

- SĐT người nhận tại bến chỉ trả cho tài xế XECA được giao (khi đơn chưa đóng) và cho người có quyền xem đơn.
- Không có SĐT trong `sys_log`, Telegram, FCM.
- Có test cách ly và test PII.

## 10. Thông báo, lịch, cảnh báo (YC1-13)

### 10.1. Kênh

- **Telegram:**
  - nhóm XECA: mọi đơn;
  - nhóm kho: `kv_hub.telegram_chat`;
  - nhóm BTCOM: `kv_owner.telegram_chat`, cho chênh lệch b7, nhập kho b13, hết hạn, thiếu HSD, trả về kho.
- **Thông báo đẩy:** cho người làm bước kế tiếp. Chuông web cho người dùng web.
- **Không email**, không SĐT trong tin nhắn.

### 10.2. Lịch

- **Giờ làm việc:** thứ Hai–thứ Bảy, 07:00–19:00 giờ Việt Nam; ngày lễ lấy từ `kv_holiday` (Quản trị nhập theo năm). `lib/sla.js` tính giờ làm việc có trừ ngày lễ.
- **Mốc "đang về kho quá 18 giờ":** tính liên tục.
- **Ví dụ:** xác nhận 18:00 thứ Bảy, cộng 2 giờ làm việc → 08:00 thứ Hai.

### 10.3. Quy tắc (`lib/sla.js`, job 5 phút; chống lặp bằng `kv_alert`)

| Tình huống | Mốc | Gửi tới |
|---|---|---|
| Chờ Sao Nghệ xác nhận (b3, b15) | Nhắc 2 giờ làm việc; cảnh báo 4 giờ làm việc | Nhóm kho; cảnh báo thêm nhóm XECA |
| Chưa chốt lịch (b4) | 2 giờ làm việc từ lúc xác nhận | Tài xế đối tác, nhóm kho |
| Chưa phân công tài xế XECA (b5) | Nhắc 2 giờ; cảnh báo 4 giờ | Nhóm XECA |
| Chờ in tờ khai (b7) | 15 phút từ báo xuất kho | Nhóm XECA, nhóm BTCOM |
| Chờ nhận tại bến (b8) | 30 phút quá giờ hẹn | Nhóm XECA, nhóm kho |
| Đang về kho (b10) | 18 giờ liên tục | Nhóm XECA, nhóm kho |
| Hoàn tất chưa nhận 02 liên (b20) | 2 ngày làm việc | Nhóm kho, nhóm XECA |
| Hết hạn, thiếu HSD khi nhập kho | Ngay; thiếu HSD nhắc hằng ngày | Nhóm BTCOM, nhóm XECA |
| Trả về kho (b18) | Ngay; nhắc sau 1 ngày làm việc | Nhóm BTCOM, nhóm XECA |
| Tài xế chưa xem việc | Gửi lại sau 5 phút; báo người điều phối sau 15 phút | Tài xế; nhóm XECA hoặc nhóm kho |

- Mỗi `(đơn, quy tắc, mốc)` gửi **một lần**. Lỗi hiện tại: gửi lặp mỗi 5 phút.
- Cảnh báo gửi **cả nhóm XECA và nhóm kho**. Lỗi hiện tại: chỉ gửi vào nhóm XECA.

## 11. Trao đổi Lilog ↔ XECA (YC1-15)

### 11.1. Chung

- **Không trùng:** `event_id` (uuid), bên nhận chống trùng bằng `kv_inbox` (XECA) và `xeca_event_inbox` (Lilog).
- **Thứ tự:** `seq` tăng dần theo đơn, ở cả hai chiều. Bên nhận giữ lại bản tin đến sớm cho tới khi có bản trước nó.
- **Gửi lại:**
  - lỗi mạng / 5xx: tự gửi lại với backoff **tối đa 24 giờ**; quá 24 giờ thì đánh dấu `dead` và báo Telegram nhóm XECA;
  - lỗi nghiệp vụ (4xx): không gửi lại, hiện lý do cho người thao tác.
  - Sửa luôn lỗi đã biết: outbox XECA hiện thử lại không giới hạn.
- **Tra cứu:** màn chi tiết đơn ở cả hai bên có tab "Trao đổi", liệt kê inbox/outbox của đơn: thời điểm, loại, kết quả, lỗi.
- **Định dạng:** HSD luôn `YYYY-MM-DD` đầy đủ; khối lượng kg 3 chữ số thập phân; giờ ISO 8601 có múi giờ.

### 11.2. Lilog → XECA (REST `POST /api/v2/kv.request/<method>`, tài khoản dịch vụ)

| Mã | Việc | Nội dung chính | Thời hạn |
|---|---|---|---|
| L1 | Tạo KV1 (b1) / KV2 (b14) — `ingest` (đã có, mở rộng) | `group_code`, người nhận tại bến, từng dòng: `unit_weight`; KV2 thêm `inventory_code`, `v4_order_code`, `unit_price`, `pack_size`, lô và HSD | Ngay |
| L2 | Sửa / huỷ — `ingest` `transport_request.updated` / `cancelled` (đã có) | Nội dung mới, lý do, số lần sửa | Ngay |
| L3 | **Đã xuất phiếu chuyển kho (b7)** — `shipped` (mới) | `inventory_code`, `report_no` (số lần điều chỉnh), dòng phiếu đã xuất: `source_line_id`, `lot`, `expired_date`, `qty` (đơn vị dòng), `weight` | ≤ 60 giây |
| L4 | **Sửa lô / HSD sau b7** — `lot_updated` (mới) | Dòng, lô mới, HSD mới | Ngay |
| L5 | **Cấp số tờ khai (b7)** — `tokhai` (mới, đồng bộ) | Vào: `source_id`, `printed_by`, `reprint`. Ra: `{no, status, issued_at, file: {base64, sha256}}`. Mỗi lần gọi ghi một dòng nhật ký in | ≤ 10 giây (95%), tối đa 30 giây |

### 11.3. XECA → Lilog (outbox, `POST {Lilog}/integ/xeca/:provider/events`)

| Sự kiện | Nội dung | Lilog làm |
|---|---|---|
| `accepted` / `rejected` (b3, b15) | Người làm, lý do | Cập nhật vận đơn |
| `picked_up` (b7) | Số thực nhận theo lô, số tờ khai | **Chỉ cập nhật trạng thái vận đơn**, không xuất kho (đổi so với hiện tại, T8) |
| `handed_over` (b9) | Số nhận theo lô, người nhận, toạ độ | Cập nhật |
| `stocked_in` (b12) | Dòng đã nhập theo lô + số; dòng không nhập + lý do + mã biên bản | `receive` theo lô gốc của phiếu chuyển kho |
| `shipped` (b17) | Số xuất theo lô | Hoàn tất phiếu xuất kho |
| `delivered`, `returned`, `completed` (b18, b19) | Số giao theo lô, người nhận; phần trả về | Như hiện có; phần trả về thì Lilog ghi, BTCOM quyết định |
| `lot_change.proposed` (b15) | Dòng, lý do, lô đề xuất, ảnh | BTCOM xử lý |
| **Tra tồn kho Sao Nghệ** (mới, đồng bộ) — `GET {Lilog}/integ/xeca/:provider/stock?warehouse=` | Lilog trả theo lô: số khả dụng, HSD, ngày nhập | Trả ≤ 5 giây; XECA cache Redis tối đa 5 phút; dùng ở màn tồn kho của kho trung chuyển và cảnh báo |

**Nghiệm thu:**
- gửi lặp 3 lần chỉ tạo một bản ghi;
- ngắt kết nối 10 phút rồi nối lại: mọi báo cáo sang đủ và đúng thứ tự;
- huỷ đơn khi hàng đã đi: Lilog hiện lý do từ chối.

## 12. App tài xế (YC1-16)

### 12.1. Thời gian khi ngoại tuyến

- **Giờ và toạ độ:** lấy **lúc bấm xác nhận** (`client_time`, `lat`, `lng`).
- **Lệch đồng hồ:** server đo độ lệch khi đồng bộ: app gửi `ctx.device_now` (giờ máy lúc gửi), server so với giờ server.
  - lệch ≤ 5 phút: quy tắc giờ (b4, b5) dùng giờ máy;
  - lệch > 5 phút: dùng giờ server và đặt `clock_flag`.
- **Nghiệm thu:** chốt lịch ngoại tuyến 08:00 cho giờ nhận 12:30, đồng bộ 09:00 vẫn được nhận.

### 12.2. Mất mạng

- **Gửi tự động:** hàng đợi thao tác gửi lên đúng thứ tự, tự gửi khi có mạng lại (không cần bấm).
- **Không mất dữ liệu:** ảnh và thao tác lưu bền trên máy trước khi gửi; tắt app hay hết pin vẫn còn.
- **Đăng xuất:** chặn khi còn thao tác chưa gửi, trừ khi người dùng xác nhận chấp nhận mất dữ liệu.
- **Hết phiên:** yêu cầu đăng nhập lại **một lần**; không gửi lặp vô hạn; giữ thao tác chưa gửi.
- **Tách môi trường:** dữ liệu LAB và production nằm ở hai thư mục và hai khoá lưu trữ riêng trên máy.
- **Nghiệm thu:** làm ngoại tuyến b9, b10, b11 có ảnh rồi bật mạng, cả ba lên đúng thứ tự, đủ ảnh; tắt app giữa chừng rồi mở lại vẫn đủ.

### 12.3. Phát hành

1. **Bản 1:** buộc cập nhật + sửa phần làm việc khi mất mạng.
   - Server: setting `xeca-khovan.app.min_version` (Quản trị đặt).
   - App gửi `ctx.app_version` với mọi thao tác (và header `X-App-Version` để thống kê); thấp hơn bản tối thiểu thì máy chủ từ chối với mã `UPGRADE_REQUIRED` (API v2 trả lỗi trong envelope, HTTP 200). `kv.request.me` trả `min_app_version` để app chặn ngay khi mở.
   - Thao tác bị từ chối vì bản cũ vẫn giữ trong hàng đợi, gửi lại sau khi cập nhật.
   - App hiện màn hình buộc cập nhật, không dùng tiếp được.
2. **Bản 2:** thay đổi nghiệp vụ của tài liệu này.
   - Tài xế bản cũ vẫn làm được (server bỏ qua trường biển số).
   - Bật luồng mới ngay khi mọi tài xế lên bản mới (chưa có đơn thật).

### 12.4. Ảnh

- **Số lượng và kích thước:** tối đa **10 ảnh** mỗi thao tác; nén cạnh dài **1.600 px**, chất lượng 80% (hiện đang là 1.920 px).
- **Chỉ chụp trực tiếp**, không chọn từ thư viện (hiện đã đúng).
- **Thông tin mỗi ảnh:** lưu thời điểm chụp và toạ độ (`photos[].taken_at`, `lat`, `lng`).
- **Kiểm phía server:** tối đa 10 ảnh; ảnh chứng cứ bắt buộc có `taken_at`.
- **Lưu trữ:** chưa xoá ảnh hay nhật ký nào trong giai đoạn 1.

## 13. Lỗi đã biết phải sửa và cấu hình

Lỗi đã biết, sửa trong giai đoạn 1:
- **Outbox:** thử lại không giới hạn, không cảnh báo (§11.1).
- **Cảnh báo SLA:** gửi lặp mỗi 5 phút; chỉ gửi nhóm XECA (§10.3).
- **Provider `mode: log`:** báo "đã gửi" dù không gửi.
- **Nút Test provider Lilog:** chỉ kiểm `/health`. Câu lỗi `FORBIDDEN` còn nhắc quyền cũ `kv_integration`.
- **13 test chết** trong `modules/api/test/test_api_handlers.js`.

## 14. Thứ tự làm và phát hành

1. **App bản 1:** buộc cập nhật + ngoại tuyến (YC1-16 §12.2, §12.3). Phát hành sớm nhất.
2. **Server: nền** — trạng thái và nhãn (YC1-14), phân quyền (YC1-12), lịch và cảnh báo (YC1-13), độ tin cậy trao đổi (§11.1), lỗi đã biết (§13).
3. **Chặng 1:** YC1-02 → YC1-06 (server + Lilog + app bản 2).
4. **Chặng 2:** YC1-07, YC1-08 (server + Lilog + app bản 2).
5. **Tính phí:** YC1-10, chứng từ YC1-11.
6. **Chạy thử trên LAB:** trọn một lô b1–b20, thẻ kho Lilog khớp từng phiếu (YCBS-01 §3.2).
7. **Production:**
   - kiểm cấu hình production theo `deploy/gcp/README.md` (provider `file-storage`, `xeca-fcm`, `telegram`, `xeca-lilog-btcom`, nhóm Telegram từng kho và BTCOM, `public_url`);
   - **xoá dữ liệu thử**: script `scripts/xk/reset-prod-data.js` chạy thử trước (mặc định), chỉ chạy thật khi được duyệt tại thời điểm đó: `--apply --db <tên DB đang nối>` (`--reset-codes` đánh số mã KV lại từ 1). Giữ kho trung chuyển, bảng giá, ngày lễ, nhóm Telegram, thiết bị app; không xoá ảnh;
   - tạo tài khoản thật, tắt tài khoản thử;
   - đặt `app.min_version`.

## 15. Kiểm thử (theo tiêu chí nghiệm thu YCBS-01)

| YC | Ca chính |
|---|---|
| YC1-02 | Hai KV1 cùng mã nhóm chạy độc lập; lọc theo mã nhóm; 1.600 kg vẫn tạo được và có cảnh báo; dòng 0 kg bị từ chối, thông báo nêu mã hàng |
| YC1-03 | Vận hành BTCOM không có nút phân công; Vận hành XECA làm b3 thì bị từ chối; chốt lịch ngoại tuyến theo giờ máy |
| YC1-04 | In trước báo xuất kho → không cấp số; in hai lần cùng số; thiếu ảnh tờ khai / số lệch → không xác nhận được; điều chỉnh → tờ khai cũ huỷ, tờ khai mới hậu tố -A; b8 chỉ mở sau b7 |
| YC1-05 | Mã bàn giao kiểm được khi cả hai bên ngoại tuyến; biên bản hai tài xế xác nhận; server bỏ qua trường biển số |
| YC1-06 | b12 không có ô lô/HSD, API từ chối hai trường; dòng hết hạn không nhập và có biên bản; thẻ kho Lilog đúng lô và số sau b12 |
| YC1-07 | Tạo lệnh từ phiếu đủ tồn đúng lô sớm hạn nhất; thiếu tồn bị chặn; cùng phiếu lần hai khi lệnh đầu chưa đóng bị từ chối |
| YC1-08 | Tiến trình PX không nhảy bước; giao lại; trả về kho |
| YC1-09 | Huỷ KV1 sau báo xuất kho bị từ chối, Lilog hiện lý do; sửa KV1 ở b4 → về chờ xác nhận, gỡ tài xế |
| YC1-10 | 12 × 1,05 kg → 19.001 đ / 17.640 đ; giao lại lần 1 không có dòng phí; giá có hiệu lực từ ngày mai không đổi lượt hôm nay |
| YC1-11 | Tờ khai 02 liên không có biển số; PX 03 liên đủ ô, số kiện lẻ, số tiền bằng chữ; nhật ký in |
| YC1-12 | **Cách ly 100%:** đối tác A không thấy đơn hoặc giá của B; BTCOM không thấy giá Sao Nghệ và ngược lại; ngoài phạm vi trả `NOT_FOUND`; Quản trị bị từ chối khi làm bước; tự khoá sau 60 ngày → token và thiết bị bị huỷ |
| YC1-13 | Mỗi mốc gửi một lần; gửi cả nhóm XECA và nhóm kho; giờ làm việc qua cuối tuần và ngày lễ; không SĐT trong Telegram |
| YC1-15 | Lặp 3 lần → 1 bản ghi; ngắt 10 phút → đủ, đúng thứ tự; quá 24 giờ → `dead` + Telegram |
| YC1-16 | Ngoại tuyến b9–b11 có ảnh; tắt app giữa chừng; chặn đăng xuất; buộc cập nhật (`UPGRADE_REQUIRED`) |

Tích hợp (`it_flow`, DB `*_test`): trọn KV1 và KV2 với Lilog giả.

## 16. Tài liệu sửa khi phát hành

- **3 bộ HDSD:**
  - 20 bước: b1–b20 theo §6, bảng trạng thái §4;
  - Admin: role mới, bảng giá, ngày lễ, nhóm Telegram BTCOM, phiên bản tối thiểu, mẫu PX;
  - Lilog: Xuất kho XECA, In tờ khai, tạo lệnh giao từ phiếu OUT.
- **SPEC-xeca-khovan-v1, SPEC-lilog-btcom-tich-hop, SPEC-xeca-driver-app-v1:** thay các mục bị ảnh hưởng.
- **CLAUDE.md:** vai trò, bảng mới.
- HDSD giữ nguyên tới khi phát hành, vì chúng mô tả hệ thống đang chạy.

## 17. Cần Arch Lead duyệt

**Đã duyệt 28/10/2026** — toàn bộ các mục dưới đây.

- Bảng mới §3.2 (10 bảng) và MV `kv_mv_charge_month`; cột mới §3.1.
- **API mới:**
  - Lilog → XECA: `shipped`, `lot_updated`, `tokhai`;
  - XECA → Lilog: tra tồn (REST đồng bộ, cache 5 phút).

  Không thêm mẫu tích hợp.
- T2 (thay dòng theo lô), T5 (bỏ quyền nghiệp vụ của Quản trị), T8 (đổi người kích hoạt xuất kho trên Lilog).
- Script xoá dữ liệu thử trên production.

## 18. Còn mở

1. **Bảng lượt tính phí (YCBS-01 §6.3)** lệch cột: chưa rõ mỗi lượt (giao thành công, giao lại, trả về kho, lượt khác) tính cho BTCOM → XECA, XECA → Sao Nghệ hay cả hai. Chờ XECA làm rõ; YC1-10 làm sau cùng.

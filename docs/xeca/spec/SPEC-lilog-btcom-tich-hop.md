# SPEC — Phần việc phía Lilog BTCOM để tích hợp XECA Kho vận

- **Ngày:** 2026-09-28 · **Trạng thái:** Đã hiện thực (Lilog nhánh `feature/xeca-integration`, module `integ-xeca`), chờ review
- **Căn cứ:** ADR XK-0002 (Lilog BTCOM làm chủ tồn kho), XK-0003 (tích hợp), `SPEC-xeca-khovan-v1.md`
- **Người nhận:** đội Lilog (repo `btnet-core`, nhánh `prod`)

## 1. Tóm tắt
BTCOM chỉ làm hai việc trên Lilog:
- Tạo **phiếu xuất kho + vận đơn** với đơn vị vận chuyển XECA.
- Duyệt chênh lệch và đề xuất đổi lô.

Toàn bộ vận hành còn lại diễn ra trên XECA. Lilog nhận sự kiện trả về và tự `ship` / `receive` phiếu kho.

| Lần | Phiếu kho trên Lilog | Vận đơn |
|---|---|---|
| Chặng 1 | INTERNAL (op 5): Kho tổng HN → Kho Sao Nghệ | `tp.order`, carrier = XECA |
| Chặng 2 | SHIP từ Kho Sao Nghệ, **đã giữ lô** (`hold` + `_allocated`) | `tp.order`, carrier = XECA |

## 2. Việc cần làm

| # | Việc | Gợi ý vị trí |
|---|---|---|
| L1 | Provider vận chuyển `xeca` | `modules/transport/providers/xeca.js` (các provider hiện có chỉ là khung rỗng) |
| L2 | Đẩy yêu cầu khi vận đơn chuyển sang READY (và khi sửa hoặc huỷ trước khoá) | Worker `tp.order:update` → Bull queue `xeca-push`, `jobId = xeca-{tp_order_id}-{version}` |
| L3 | Endpoint nhận sự kiện: `POST /api/v2/xeca/events`, Bearer token riêng, idempotent theo `event_id` (bảng `xeca_event_inbox`) | module mới hoặc `transport` |
| L4 | Handler theo sự kiện | Xem mục 4 |
| L5 | Thao tác **đóng chênh lệch**: phần SHIPPED chưa nhận thì ghi hao hụt, header phiếu → COMPLETED | `wh.inventory` (hiện treo IN_RECEIVING, `wh.inventory.js:1219-1255`) |
| L6 | Màn **duyệt đề xuất đổi lô**: `release` lô cũ, `hold` lô mới, rồi gửi `transport_request.updated` | `wh.inventory` + UI |
| L7 | FEFO trên toàn Kho SN, hoặc quy ước Kho SN 1 vị trí | `lib/inventory-allocator.js:26-37` |
| L8 | Sửa lỗi `o_cancel` dùng `Line` trước khi khai báo | `wh.inventory.js:1688/1697` |

## 3. Payload đẩy sang XECA (L2)

`POST {XECA}/api/v2/kv.request/ingest`:
- Header: `Authorization: Bearer <JWT tài khoản svc-lilog-btcom trên XECA>`, `Idempotency-Key: <event_id>`.
- Body: `[envelope]`. Schema xem `SPEC-xeca-khovan-v1.md` §4.1, có kiểm tra trong `modules/xeca-khovan/lib/validators.js`.

Quy ước dữ liệu:
- `source_id` = `tp_order.id`; `inventory_id` = `wh_inventory.id`.
- `lines[].source_line_id` = `wh_inventory_line.id`, dùng để khớp khi nhận sự kiện trả về.
- Chặng 2 bắt buộc `lot` + `expired_date` của lô đã giữ.
- `owner_code` = `wh_storer.code` (mặc định `BTCOM`).

Phản hồi của XECA:

| Kết quả | Xử lý phía Lilog |
|---|---|
| `{data: {request_id, code, status, duplicate}}` | Lưu `code` vào `tp_order.carrier_info.xeca_code` |
| Lỗi `LOCKED` | XECA đã nhận hàng, không sửa hoặc huỷ được nữa. Báo người dùng |
| Lỗi `VALIDATION` | Không retry, báo người dùng |

## 4. Sự kiện nhận từ XECA (L4)

> **Yêu cầu bổ sung số 01 — giai đoạn 1 (26/10/2026, chưa hiện thực):** nút Xuất kho XECA và In tờ khai ở b7 (Lilog xuất trước, sự kiện picked_up chỉ cập nhật trạng thái), báo xuất kho và sửa lô sang XECA, lệnh giao b14 tạo từ phiếu OUT có sẵn kèm đơn giá và quy cách, tra tồn kho Sao Nghệ. Xem [SPEC-ycbs01-giai-doan-1](SPEC-ycbs01-giai-doan-1.md).

`payload.lines[].source_line_id` = id dòng phiếu kho Lilog; `qty` là **số thực tế** theo đơn vị của dòng.

| event_type | Bước | Lilog xử lý |
|---|---|---|
| transport_request.accepted | b3, b15 | Ghi lịch sử vận đơn |
| transport_request.rejected | b3, b15 | Báo BTCOM sửa và phát lại (`transport_request.updated`) |
| transport_request.picked_up | b7 | Phiếu chuyển kho: `ship()` theo số thực nhận ⇒ hàng đi đường, **chọn vị trí theo FEFO trên cả kho nguồn** (§4.1). Lệch thì hiện cho BTCOM duyệt |
| transport_request.handed_over | b9 | Ghi lịch sử (theo dõi) |
| transport_request.handover_refused | b9 | Cảnh báo BTCOM, xử lý tay |
| transport_request.stocked_in | b12 | Phiếu chuyển kho: `receive()` tại Kho SN với `lot`, `expired_date`, `mfg_date` theo dòng. Phần thiếu dùng L5 |
| transport_request.shipped | b17 | Phiếu xuất: `ship()` đúng lô đã giữ |
| transport_request.delivered | b18 | Vận đơn → DELIVERED. Giao thiếu thì tạo phiếu nhập trả phần chênh vào Kho SN |
| transport_request.returned | b18 | Phiếu nhập trả toàn bộ vào Kho SN; BTCOM quyết định giao lại hoặc thu hồi |
| transport_request.completed | b19 | Vận đơn → COMPLETED; lưu URL ảnh biên bản |
| lot_change.proposed | b15 | Tạo việc cho màn duyệt L6 |
| transport_request.driver_accepted | b6 (chặng 1) | YCBS-03 Gói H: ghi `xeca_link.driver_accepted_at`, lịch sử vận đơn. Nếu XECA trước đó từ chối báo xuất kho (`ship_report_error`) thì tự gửi lại báo xuất kho. Chỉ gửi khi XECA bật `xeca-khovan.lilog.driver_events` |
| transport_request.pickup_shortage | b7 (chặng 1) | YCBS-03 Gói J: theo `integ.xeca.pickup_shortage_mode` — ghi lịch sử, báo thủ kho / chờ "Duyệt nhập lại" / tự nhập lại (`returnDiff`), chống trùng ba lớp. "Không đồng ý" gửi XECA `transport_request.shortage_declined` |
| transport_request.driver_released | rời b6 không qua b7 (chặng 1) | YCBS-03 Gói H: xoá `driver_accepted_at`, lịch sử + thông báo; thủ kho chờ tài xế XECA nhận lại |

**Yêu cầu chung:**
- Idempotent theo `event_id`.
- Trả `2xx` khi đã xử lý hoặc đã xử lý trước đó. Trả `5xx` khi lỗi tạm thời để XECA retry (10 lần, backoff 60 giây luỹ thừa).
- **YCBS-03 Gói H:** mã vận đơn (`source_id`) không phải số nguyên dương hoặc không có trong `xeca_link` → `404 UNKNOWN_ORDER`
  "Không có vận đơn …" (trước đây mã không phải số gây lỗi 500). XECA coi `400`, `404`, `410` là lỗi vĩnh viễn: dừng gửi ngay, báo nhóm
  vận hành XECA; `409`, `422`, `5xx` vẫn gửi lại tối đa 24 giờ.
- Sự kiện đến theo thứ tự `seq` trong từng yêu cầu. XECA đảm bảo gửi tuần tự.
- **Chặn sau b7 (15/10/2026):** chặng 1, các sự kiện sau b7 (`handed_over`, `handover_refused`, `stocked_in`) bị từ chối
  với `NOT_SHIPPED` (HTTP 409) khi vận đơn chưa tới trạng thái Đã lấy hàng (`PICKED`) — tức `picked_up` chưa xuất kho xong. Không phụ thuộc
  việc payload có `seq`. XECA giữ sự kiện và gửi lại; xử lý xong b7 thì các sự kiện sau tự chạy tiếp.

### 4.1. Xuất kho ở b7 — FEFO trên cả kho nguồn, tách theo vị trí (15/10/2026)

Sự cố TRF.2610.0004: dòng chưa có vị trí xuất, handler lấy vị trí có id nhỏ nhất của kho ("Tạm") trong khi hàng nằm ở vị trí khác ⇒
"Số lượng tồn kho không đủ", và vì `ship()` commit từng dòng nên phiếu bị xuất dở 1/2 dòng. Lilog chưa có chức năng xuất gom nhiều vị trí.

1. **Số cần xuất** mỗi dòng gốc (đơn vị cơ bản) = min(số XECA nhận, số kế hoạch) − phần đã xuất/nhận của dòng đó và các dòng tách ra
   (theo `org_line_id`). ≤ 0 thì bỏ qua — gửi lại sự kiện, hoặc lần trước xuất dở, đều an toàn.
2. **Lập kế hoạch cho MỌI dòng trước khi xuất dòng nào:**
   - dòng đã có `loc_from` (người dùng chỉ định) và vị trí đó đủ tồn ⇒ xuất tại đó;
   - còn lại: lấy tồn khả dụng trong kho nguồn — cùng chủ hàng, sản phẩm, dòng đã nhập, `qty_instock > 0`, ngày nhập ≤ hiện tại —
     sắp **FEFO** (hạn dùng, ngày nhập, id — thứ tự allocator của Lilog), chọn lô theo thứ tự rồi **gom theo vị trí**
     (`suggestFefo` + `groupLotsByLocation` dùng chung với màn tạo yêu cầu chặng 2);
   - nhiều dòng cùng sản phẩm thì trừ dần trên cùng một danh sách tồn.
3. Có dòng không đủ tồn ⇒ **không xuất gì**, trả `STOCK_SHORT` (HTTP 409) kèm: mã sản phẩm, số cần, tồn từng vị trí. XECA gửi lại;
   bổ sung tồn hoặc chọn vị trí rồi lần gửi sau sẽ qua.
4. **Xuất:** mỗi vị trí một lần `ship()` trên cùng dòng gốc, đơn vị cơ bản, `loc_from` = vị trí đó. `ship()` tự tách dòng
   (phần xuất thành dòng mới, dòng gốc giữ phần còn lại); lần cuối xuất đúng phần còn lại thì dòng gốc thành Đã xuất. Trong mỗi vị trí
   `ship()` tự chọn lô bằng `_fifo` (cùng thứ tự FEFO).
5. Nhận thiếu so với kế hoạch: phần thiếu để lại trên dòng gốc (Mới), báo BTCOM như trước.

## 5. Kiểm thử phối hợp
- Môi trường staging hai bên, tài khoản `svc-lilog-btcom` trên XECA, token nhận sự kiện trên Lilog.
- Kịch bản:
  - chạy đủ 20 bước cả hai chặng;
  - lệch số lượng b7, b9, b12, b18;
  - Sao Nghệ từ chối rồi BTCOM sửa và phát lại;
  - huỷ trước khoá;
  - đổi lô;
  - VNPOST từ chối toàn bộ;
  - Lilog gián đoạn 1 giờ, sau đó sự kiện được gửi bù theo đúng thứ tự.

## 6. Bổ sung sau khi hiện thực

- **Endpoint thực tế:** `POST /integ/xeca/:provider/events`, không phải `/api/v2/xeca/events`. Xác thực bằng `Bearer <webhookToken>` của Service Provider `xeca-khovan`.
- **Payload sự kiện XECA** có `seq` (thứ tự trong yêu cầu). Lilog từ chối 409 nếu thiếu seq trước đó.
- **Chặng 2:** XECA chặn xuất (bước 17) nếu số lượng khác lệnh, vì Lilog không xuất một phần dòng đang giữ lô.
- **Lô:** `lot` gửi sang XECA ở chặng 2 là `batch_id` của Lilog, tức id dòng nhập gốc.

## 7. Màn "Tạo yêu cầu XECA" — bước 1 và bước 14 trên một màn (L9)

- **Trạng thái:** Đã chốt D-A, D-B, D-C ngày 2026-09-29 (theo đề xuất).

### 7.1. Mục đích
Hiện BTCOM phải qua 4 màn Lilog:
1. tạo phiếu kho;
2. tạo vận đơn;
3. "Thêm từ phiếu xuất" để gắn dòng;
4. giữ lô (chặng 2) rồi chuyển Sẵn sàng.

Chỉ cần sai một chỗ, như quên chủ hàng (sự cố TO.2609.0001) hay gắn nhầm phiếu, là lỗi chỉ lộ ra khi XECA gửi sự kiện về. Mỗi chặng là **một bước** trong quy trình 20 bước, nên phải làm trên **một màn**, bấm **một nút**.

### 7.2. Vị trí và quyền
- Menu Vận chuyển → XECA → **Tạo yêu cầu XECA** (`/integ/xeca/requests/new`).
- Quyền mới **`integ_xeca_create`**. Server chạy **dưới tài khoản người dùng**, nên mọi quyền kho và vận đơn sẵn có vẫn được kiểm tra:
  - `wh_inv_create`/`wh_inv_itf` tại kho nguồn;
  - `wh_inv_ship` tại Kho SN (giữ lô);
  - `tp_create_torder`, `tp_status_20`;
  - quyền với chủ hàng (`wh.storer.user`).
- Không cấp quyền rộng hơn.

### 7.3. Form

| Trường | Chặng 1 — b1: Kho tổng → kho trung chuyển | Chặng 2 — b14: kho trung chuyển → Bưu điện |
|---|---|---|
| Chủ hàng | Chọn trong các chủ hàng được gán (mặc định BTCOM). **Dùng chung cho phiếu và vận đơn** | như chặng 1 |
| Kho nguồn | Chọn trong các kho người dùng có quyền tạo phiếu | Kho của hub đã chọn (`xeca_hub.warehouse`) |
| Nơi nhận | Kho của hub đã chọn | Khách hàng đang hoạt động (D-A) |
| Ngày mong muốn | `planned_date` | `planned_date` |
| Dòng hàng | Sản phẩm, đơn vị, số lượng. Hiện tồn khả dụng tại kho nguồn | Sản phẩm, đơn vị, số lượng + **lô** (D-B). Hiện tồn theo lô, hạn dùng |
| Người nhận (tên, SĐT) | Mặc định từ kho của hub, sửa được | Mặc định từ khách hàng nhận, sửa được |
| Ghi chú | → phiếu + vận đơn | như chặng 1 |

Hệ thống tự điền, người dùng không chọn:
- đơn vị vận chuyển = carrier `provider = 'xeca'`;
- loại phiếu:
  - chặng 1: INTERNAL, op 5 / type 50;
  - chặng 2: SHIP, op 2 / type 20;
- địa chỉ lấy hàng = địa chỉ kho nguồn;
- dòng vận đơn gắn đúng dòng phiếu (`wh_sources`).

### 7.4. Xử lý khi bấm "Tạo và gửi XECA"
Model mới `xeca.request.create(data)`, gọi qua `/system/model/execute`, validate bằng ajv trước khi làm gì.

1. **Kiểm tra trước, chưa ghi gì:**
   - đủ cấu hình Kho SN, carrier XECA, địa chỉ kho nguồn và nơi nhận;
   - đủ tồn;
   - chặng 2: tổng lô chọn = số lượng từng dòng, lô thuộc đúng chủ hàng và sản phẩm.
2. **Một transaction:** `wh.inventory.write` + `tp.order.write` (DRAFT, `owner` = chủ hàng của phiếu, `wh_sources`) → COMMIT → `emit('committed')`.
3. **Chặng 2:** `wh.inventory.hold` đủ số từng dòng theo lô đã chọn (`_allocated`).
4. `tp.order.ready` → worker đẩy `transport_request.created` sang XECA như hiện nay.
5. Trả về mã phiếu và mã vận đơn, rồi chuyển sang trang Liên kết của vận đơn. Trạng thái gửi XECA và lỗi (nếu có) hiện ở đó.

**Giới hạn:** các bước 3 và 4 tự commit riêng trong Lilog (`hold`, `_update_status`), không nằm chung transaction với bước 2. Nếu hỏng sau bước 2, xử lý theo D-C.

### 7.5. Không đổi
- Luồng cũ, tạo phiếu và vận đơn ở màn chuẩn của Lilog rồi chuyển Sẵn sàng, vẫn chạy được và vẫn được chốt chủ hàng như §6.
- Màn mới là cách được hướng dẫn cho nhân viên BTCOM.
- Không đổi payload, sự kiện, handler.

### 7.6. Kiểm thử
- **Unit:**
  - validate input;
  - dựng dữ liệu phiếu và vận đơn theo chặng: loại phiếu, chủ hàng chung, `wh_sources`;
  - kiểm tra trước: thiếu cấu hình, thiếu tồn, tổng lô ≠ số lượng;
  - xử lý lỗi sau bước 2 theo D-C;
  - "Thử lại" khi lô trong kế hoạch đã hết: lập lại FEFO, lưu `hold_plan`; kế hoạch còn đủ thì giữ nguyên lô đã chọn;
  - D-D: tạo vận đơn từ dòng phiếu chỉ gắn vận đơn đã huỷ thì được; gắn vận đơn chưa huỷ thì vẫn chặn.
- **Cách ly:** người dùng không được gán chủ hàng X thì không tạo được yêu cầu cho X và không thấy tồn của X.
- **Tích hợp** (Lilog + XECA LAB): tạo chặng 1 → XECA nhận KV1; tạo chặng 2 có lô → XECA nhận KV2, dòng có `lot` và hạn dùng.

### 7.7. Quyết định

| # | Câu hỏi | Chốt |
|---|---|---|
| D-A | Nơi nhận chặng 2 lấy từ đâu | Chọn trong **mọi khách hàng đang hoạt động** của `wh_customer`, **không** yêu cầu `rt_customer_ext.pos_type = 'vnpost'` (đổi 19/11/2026). Ô chọn tìm trên server theo mã khách, mã điểm hoặc tên (tối đa 25 kết quả). Danh sách phiếu OUT chặng 2 cũng không lọc theo loại điểm. Địa chỉ, tên, SĐT lấy từ khách hàng; không có địa chỉ ở khách và phiếu thì vẫn chặn tạo lệnh |
| D-B | Chọn lô chặng 2 | **Hệ thống đề xuất FEFO** (hạn gần trước). BTCOM xem và sửa lô từng dòng trước khi gửi (quyết định D3: BTCOM chọn lô) |
| D-C | Hỏng sau khi đã tạo phiếu + vận đơn (bước 3–4) | **Giữ nháp, cho "Thử lại"** từ màn Liên kết: tiếp tục giữ lô rồi chuyển Sẵn sàng. Không tự xoá, vì xoá tự động phiếu kho dễ sai hơn. **Kiểm lại kế hoạch giữ lô trước khi giữ** (bổ sung 19/11/2026): còn đủ tồn ở đúng lô và vị trí đã chọn thì giữ nguyên lô BTCOM chọn; thiếu (lô đã bị phiếu khác giữ / xuất trong lúc vận đơn nằm nháp) thì lập lại FEFO cho các dòng chưa giữ trên tồn hiện tại, như §6.6 SPEC-ycbs01, lưu vào `xeca_link.hold_plan` rồi giữ. Không đủ tồn thì báo thiếu từng sản phẩm, vận đơn vẫn nháp |
| D-D | Vận đơn XECA đã huỷ còn giữ dòng phiếu | **Không** (19/11/2026). Huỷ vận đơn (`tp.order.cancel`, chỉ từ Nháp) giữ nguyên liên kết `tp_order_wh` (sự kiện `transport_request.cancelled` còn đọc phiếu qua liên kết này). Lõi `tp.order.write` khi kiểm "dòng đã được thêm vào vận đơn khác" **bỏ qua liên kết của vận đơn đã huỷ (99)**, nên tạo lại vận đơn từ cùng phiếu được — khớp với danh sách phiếu OUT (chỉ ẩn phiếu gắn vận đơn XECA chưa huỷ). Sửa nhỏ trong module `transport`, có comment để PR ngược upstream |

## 8. Kho trung chuyển `xeca_hub` (ADR XK-0006)
- **Cột:**
  - `id` UUID, `warehouse` (FK `wh_warehouse`, duy nhất), `receive_location` (FK `wh_location`);
  - `partner` (tên đối tác: Sao Nghệ, Văn Minh…), `active`.
- **Nhận ra chặng** (`payload.detectLeg`):
  - INTERNAL có kho đến thuộc hub đang hoạt động → chặng 1;
  - SHIP có kho xuất thuộc hub → chặng 2.
- **b12 `receive`:** dùng `receive_location` của hub ứng với kho đến của phiếu.
- **Payload:** thêm `hub = {code, name, partner, address, lat, lng}` (kho + `res_address` của kho).
- **Màn Tạo yêu cầu XECA:**
  - chặng 1: chọn **hub đến**;
  - chặng 2: chọn **hub xuất**;
  - chỉ có một hub thì tự chọn.
- **Quản lý:**
  - menu Vận chuyển → XECA → *Kho trung chuyển*, quyền `integ_xeca_manage`;
  - không có setting / seed: tạo hub trên màn này hoặc bằng `scripts/setup-xeca.js`. Chưa có hub thì màn Tạo yêu cầu XECA báo lỗi.

### 8.1. Script `setup-xeca.js` với nhiều kho nguồn và nhiều đối tác (19/10/2026)
- **Vấn đề:**
  - `wh.inventory` kiểm quyền `ship` / `receive` theo từng kho (`wh_warehouse_user` + role).
  - Script cũ chỉ gán `svc-xeca` cho kho `--hn` và kho trung chuyển của lần chạy.
  - Hub thêm sau (Văn Minh…) hoặc kho nguồn khác thì b7, b12, b17 bị từ chối.
- **Thay đổi:**
  - `--hn` lặp lại được: mỗi mã là một kho nguồn.
  - `--partner <tên>` (mặc định `Sao Nghệ`): đối tác của hub tạo mới. Hub đã có mà khác đối tác thì chỉ cảnh báo, không sửa (màn *Kho trung chuyển* là nơi sửa).
  - Gán role `svc-xeca` cho: các kho `--hn`, kho trung chuyển của lần chạy, **mọi kho đang có trong `xeca_hub`**. Chạy lại script sau khi thêm hub là đủ.
  - Bước tạo `xeca_hub` đổi tên thành "Hub XECA" để không trùng bước tạo kho.
  - **Không ghi đè cấu hình đang chạy:**
    - hub đã có mà vị trí nhận (b12) khác `--sn-location` → cảnh báo, giữ nguyên;
    - không truyền `--provider-id` → giữ setting `integ.xeca.provider` nếu provider đó có thật (lab dùng `xecakv`); không có mới dùng `xeca-khovan`.
  - Chạy thử khi kho trung chuyển chưa có: không query `xeca_hub` bằng id tạm `'(mới)'` (lỗi `invalid input syntax for type integer`).
  - Việc tiếp theo phía XECA ghi rõ: tài khoản Lilog trên XECA chỉ cần role **"XECA - Lilog BTCOM"** (`kv_view`, `kv_b01_ingest` — ADR XK-0009).
- **Không đổi:**
  - quyền của role `svc-xeca` (`SVC_GRANTS`) đủ cho b7 FEFO (§4.1): tồn đọc bằng SQL, `ship()` chỉ cần `wh_inv_ship` tại kho nguồn;
  - dry-run mặc định, một transaction khi `--apply`.
- **Kiểm thử** (`test_setup_script.js`):
  - `--hn` nhiều mã;
  - gán kho cho cả hub có sẵn;
  - cảnh báo khi đối tác hoặc vị trí nhận khác, không ghi;
  - giữ provider đang cấu hình;
  - chạy thử khi kho trung chuyển chưa có (tái hiện lỗi `'(mới)'`).


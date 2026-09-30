# PLAN — Chỉnh sửa Lilog BTCOM để tích hợp XECA Kho vận

- **Ngày:** 2026-09-28 · **Trạng thái:** **Đã triển khai** trên nhánh `feature/xeca-integration` của repo `/workspace/projects/ai/lilog1` (chưa commit) — chờ review. Chi tiết cài đặt: `modules/integ-xeca/README.md` bên repo Lilog
- **Repo:** Lilog `btnet-core` (local `/workspace/projects/ai/lilog1`), nhánh gốc `prod`
- **Nhánh đề xuất:** `feature/xeca-integration`
- **Căn cứ:** ADR XK-0002, XK-0003; `docs/xeca/spec/SPEC-lilog-btcom-tich-hop.md`; `docs/xeca/spec/SPEC-xeca-khovan-v1.md`
- **Người duyệt:** Arch Lead, đầu mối đội Lilog

## 1. Mục tiêu và phạm vi

BTCOM trên Lilog chỉ làm 3 việc:
- tạo **phiếu kho + vận đơn** với đơn vị vận chuyển XECA;
- duyệt chênh lệch;
- duyệt đề xuất đổi lô.

Lilog **tự đẩy** yêu cầu sang XECA, **tự nhận** trạng thái về và tự `ship` / `receive` phiếu kho. Lilog BTCOM vẫn là chủ tồn kho, lô, hạn dùng (XK-0002).

**Không làm:**
- chuyến xe hay app tài xế nội bộ cho luồng này (bước 5–8 do XECA làm);
- tài khoản Lilog cho Sao Nghệ;
- thay đổi luồng bán hàng / đơn bưu điện hiện có.

**Nguyên tắc triển khai:**
- Code mới đặt trong **module mới `integ-xeca`**, theo khuôn `integ-*` hiện có (`integ-nhanhvn`: provider + webhook + worker).
- Chỉ sửa nhỏ, có kiểm soát trong `warehouse` / `transport`.
- Kết nối dùng **Service Provider** (`sys.service.provider`, cấu hình mã hoá), không đặt trong `config/`.
- Mọi luồng gửi/nhận qua Bull queue: thử lại, idempotent, có DLQ.
- Tắt được bằng cấu hình: chưa có đơn vị vận chuyển XECA hoặc provider thì Lilog chạy như cũ.

## 2. Luồng tổng quát

```
BTCOM tạo phiếu kho + vận đơn (carrier = XECA) ──READY──▶ worker xeca-push ──POST ingest──▶ XECA
                                                                                           │
Lilog ◀──POST /integ/xeca/:provider/events── (picked_up, stocked_in, shipped, delivered…) ─┘
  └─ handler: ship()/receive() phiếu kho, cập nhật vận đơn, thông báo BTCOM
```

| Chặng | Phiếu kho BTCOM tạo | Khi nào đẩy sang XECA | Sự kiện làm thay đổi tồn |
|---|---|---|---|
| 1 | INTERNAL (op 5) Kho tổng HN → **Kho Sao Nghệ** | Vận đơn → READY (20) | `picked_up` → `ship()`; `stocked_in` → `receive()` |
| 2 | SHIP (op 2) từ **Kho Sao Nghệ** → bưu điện, lô đã **giữ** (`hold` + `_allocated`) | Vận đơn → READY (20) | `shipped` → `ship()`; `delivered` thiếu hoặc `returned` → phiếu nhập trả |

## 3. Chuẩn bị dữ liệu và cấu hình (P0)

| # | Việc | Ghi chú |
|---|---|---|
| P0.1 | Tạo kho **Kho Sao Nghệ** (`wh.warehouse`, type `warehouse`) và **1 vị trí** `SN-01` | `receive()` bắt buộc `line.location` (`wh.inventory.js:1146`). Quy ước 1 vị trí thì FEFO theo vị trí = FEFO toàn kho (L7) |
| P0.2 | Tạo đơn vị vận chuyển **XECA** (`tp.carrier`, provider = `xeca`) | Chỉ vận đơn có carrier này mới đẩy sang XECA |
| P0.3 | Tài khoản dịch vụ **`svc-xeca`** trên Lilog | Handler sự kiện chạy dưới user này. Quyền: `INV_SHIP` tại Kho tổng HN và Kho SN; `INV_RECEIVE` tại Kho SN; quyền chuyển trạng thái vận đơn; gán storer BTCOM (`wh.storer.user`). Không cấp `ALL_WAREHOUSE`/`ALL_STORER` |
| P0.4 | Tài khoản `svc-lilog-btcom` trên **XECA** (quyền `kv_integration`) | XECA cấp; Lilog lưu vào Service Provider (P1.1) |
| P0.5 | Service Provider `xeca-khovan` trên Lilog (P1.1) | `baseUrl`, `username`, `password`, `webhookToken`, `timeoutMs` |

## 4. Hạng mục triển khai

### P1 — Đẩy yêu cầu sang XECA (L1, L2)

| # | File | Thay đổi |
|---|---|---|
| P1.1 | `modules/integ-xeca/providers/xeca-khovan.js` (mới) | Service Provider class `xeca-khovan` (`get_config`, `test`), đăng ký bằng `providers.register_file`. Client `ingest(envelope)` gọi `POST {baseUrl}/api/v2/kv.request/ingest`, **HTTP Basic** bằng `svc-lilog-btcom` (API v2 của XECA nhận `jwt\|basic`), header `Idempotency-Key = event_id`. Phân loại phản hồi: 2xx → OK; `VALIDATION` / `LOCKED` → lỗi nghiệp vụ, **không retry**; 5xx / mạng → retry |
| P1.2 | `modules/transport/providers/xeca.js` (mới) + `providers/index.js` | Provider vận chuyển `xeca` (kế thừa `base.js`) để chọn được trong `tp.carrier`. **Sửa luôn** map trùng 4 lần `'vge'` và thêm `xeca` vào `list()` |
| P1.3 | `modules/integ-xeca/lib/payload.js` (mới) | Dựng envelope từ `tp.order` + `wh.inventory` + dòng (SPEC-xeca-khovan §4.1). Chi tiết ở ngay dưới bảng |
| P1.4 | `modules/integ-xeca/worker.js` (mới) | Nghe `tp.order:update`, chỉ xử lý khi carrier là `xeca`. Chi tiết ở ngay dưới bảng |
| P1.5 | `modules/integ-xeca/models/xeca.link.js` + migration `*_xeca-link.js` (mới) | Bảng `xeca_link`: `tp_order` UNIQUE, `inventory`, `leg`, `xeca_request_id`, `xeca_code`, `xeca_status`, `last_seq`, `lines` JSONB (ánh xạ `source_line_id` → dòng phiếu / lô), `created_at`, `updated_at` |
| P1.6 | `modules/transport/views/order/*.pug` | Hiện mã và trạng thái XECA trên vận đơn; nút **"Gửi lại XECA"** khi job lỗi |

**P1.3 — dựng envelope:**
- **Xác định chặng:** phiếu INTERNAL, đích là Kho SN → chặng 1. Phiếu SHIP, nguồn là Kho SN → chặng 2. Trường hợp khác thì từ chối và báo lỗi cấu hình.
- **`source_line_id`:**
  - chặng 1: `wh_inventory_line.id`;
  - chặng 2: **tách theo lô đã giữ**, `"{inventory_line_id}:{line_out_id}"`, kèm `lot` = `batch_id` và `expired_date` của lô nguồn. Mỗi dòng XECA đúng 1 lô.
- **Số lượng:** `qty` theo đơn vị của dòng phiếu (`unit` = mã đơn vị); `weight` = kg.
- **Không gửi giá.**

**P1.4 — worker `xeca-push`:**

| Trạng thái vận đơn | Sự kiện gửi XECA |
|---|---|
| READY (20) lần đầu | `transport_request.created` |
| Sửa khi đã đẩy nhưng chưa khoá (quay DRAFT rồi READY lại) | `transport_request.updated` |
| CANCELLED (99) | `transport_request.cancelled` |

- Enqueue queue `xeca-push`, `jobId = xeca-{tp_order}-{version}`, 10 lần thử, backoff 60 giây luỹ thừa.
- Hết lượt thì ghi lỗi lên vận đơn, gửi `sys.notification` cho người tạo, hiện nút gửi lại.

### P2 — Nhận sự kiện từ XECA (L3, L4)

| # | File | Thay đổi |
|---|---|---|
| P2.1 | `modules/integ-xeca/index.js` (mới) | Route `POST /integ/xeca/:provider/events`. Header `Authorization: Bearer <webhookToken>`, so với cấu hình provider (kiểu `webhook_token` của provider telegram). Rate limit theo IP. Body validate bằng ajv (envelope + các `event_type` đã biết) |
| P2.2 | migration `*_xeca-event-inbox.js` + model `xeca.event.inbox` (mới) | Bảng `xeca_event_inbox`: `event_id` UUID PK, `event_type`, `tp_order`, `seq`, `payload` JSONB, `status` (done/failed), `error`, `created_at`. **Ghi trong cùng transaction** với xử lý → gửi lại trùng `event_id` trả 200 ngay |
| P2.3 | `modules/integ-xeca/lib/handlers.js` (mới) | Mỗi `event_type` một hàm, chạy dưới context `svc-xeca`. **Không gộp được 1 transaction**: `ship`/`receive`/`_update_status` của Lilog tự mở kết nối và tự commit (ship commit theo từng dòng). Thay bằng: (1) `preflight()` kiểm tra điều kiện trước khi có tác động (vd `svc-xeca` phải thấy vận đơn); (2) inbox là nhật ký `processing` → `done`/`failed` + `error`, sự kiện lỗi xử lý tiếp khi XECA gửi lại; (3) mọi bước idempotent. Chỉ tác động qua method có sẵn của model (`ship`, `receive`, `_update_status_forced`, `complete`), **không UPDATE trực tiếp**. Bảng ánh xạ ở mục 5 |
| P2.4 | Thứ tự | Nếu `seq <= xeca_link.last_seq` thì coi là trùng, trả 200. Nếu `seq > last_seq + 1` thì trả 409 để XECA gửi lại sau (XECA đã gửi tuần tự, đây chỉ là chốt an toàn) |
| P2.5 | Mã phản hồi | 2xx: đã xử lý hoặc trùng. 4xx (`VALIDATION`): dữ liệu sai, không retry, báo BTCOM. 5xx: lỗi tạm thời, XECA retry |

### P3 — Màn cho BTCOM (L5, L6)

| # | File | Thay đổi |
|---|---|---|
| P3.1 | `modules/warehouse/models/wh.inventory.js` | Method mới **`close_shortage(id, lines, reason)`**. Chi tiết ở ngay dưới bảng |
| P3.2 | `modules/warehouse/views/form_internal.pug`, `form_ship.pug` | Nút **"Chốt chênh lệch"**: hiện số XECA báo (b7, b9, b12) cạnh số phiếu, và phần thiếu cần chốt |
| P3.3 | `modules/integ-xeca/models/xeca.lot.proposal.js` + migration (mới) | Bảng `xeca_lot_proposal`: `tp_order`, `inventory_line`, `line_out`, `reason`, `suggested_lot`, `photos`, `status` (pending/approved/rejected), `decided_by`, `decided_at` |
| P3.4 | `modules/integ-xeca/views/lot-proposals.pug` (mới) | Danh sách đề xuất đổi lô. Chi tiết ở ngay dưới bảng |
| P3.5 | Cảnh báo chênh lệch b7 | Tài xế XECA báo thiếu tại kho tổng: hiện cảnh báo trên vận đơn và thông báo cho thủ kho / vận hành BTCOM |

**P3.1 — `close_shortage`:**
- Phần dòng còn ở SHIPPED mà XECA báo không nhận được thì chuyển thành hao hụt: tách dòng, trạng thái CANCELED, ghi `wh.invt.history` với lý do và số XECA báo.
- Tính lại trạng thái phiếu, đưa về COMPLETED.
- Dùng quyền mới `INV_CLOSE_SHORTAGE`, có audit.
- Hiện tại phiếu treo ở IN_RECEIVING (`wh.inventory.js:1219-1255`).

**P3.4 — duyệt đổi lô:**
- **Duyệt:** `release` lô cũ, `hold` lô mới với `_allocated`, cập nhật `xeca_link.lines`, rồi enqueue `transport_request.updated`.
- **Từ chối:** thông báo lại cho XECA qua `transport_request.updated` kèm `reason` (XECA ghi mốc).

### P4 — Sửa nhỏ (L7, L8)

| # | File | Thay đổi |
|---|---|---|
| P4.1 | `modules/warehouse/lib/inventory-allocator.js` | Tuỳ chọn `scope: 'warehouse'` để FEFO trên toàn kho thay vì chỉ theo `loc_from`. Mặc định giữ nguyên hành vi cũ. Nếu dùng quy ước P0.1 thì hạng mục này có thể hoãn |
| P4.2 | `modules/warehouse/models/wh.inventory.js:1688/1697` | `o_cancel` dùng `Line` trước khi khai báo → ReferenceError. Đưa khai báo lên trước, thêm test hồi quy |

## 5. Ánh xạ sự kiện → xử lý trên Lilog

`payload.lines[].source_line_id` được tra qua `xeca_link.lines` ra dòng phiếu, và lô nếu là chặng 2.

| event_type | Bước | Xử lý |
|---|---|---|
| `transport_request.accepted` | 3 / 15 | `tp.order.history`; `xeca_status = accepted` |
| `transport_request.rejected` | 3 / 15 | History + `sys.notification` cho người tạo vận đơn; `xeca_status = rejected`. BTCOM sửa rồi READY lại → đẩy `updated` |
| `transport_request.picked_up` | 7 | **Chặng 1:** `wh.inventory.ship(inv, lines)` theo **số thực nhận**. Hàng chuyển "đi đường" tại Kho SN. Phần thiếu giữ SHIPPABLE, hiện cảnh báo (P3.5). Vận đơn → PICKED (30) |
| `transport_request.handed_over` | 9 | History (theo dõi chuỗi bàn giao) |
| `transport_request.handover_refused` | 9 | History + thông báo khẩn cho BTCOM; xử lý tay |
| `transport_request.stocked_in` | 12 | **Chặng 1:** `wh.inventory.receive(inv, lines)`. Mỗi dòng gồm: `_approved` = số thực nhập, `location` = `SN-01`, `batch_id` = `lot`, `expired_date`, `mfg_date`. Phần lệch so với số đã ship hiện ở màn "Chốt chênh lệch" (P3.1). Vận đơn → COMPLETED |
| `transport_request.shipped` | 17 | **Chặng 2:** `wh.inventory.ship(inv, lines)` các dòng đang giữ (PROPOSAL), đúng lô đã giữ. Vận đơn → PICKED (30) |
| `transport_request.delivered` | 18 | Vận đơn → DELIVERED (35); lưu tên người nhận. Nếu `qty` giao < số xuất: tạo **phiếu nhập trả** (RECEIVE, type 12) phần chênh vào Kho SN, đúng lô |
| `transport_request.returned` | 18 | Như trên nhưng nhập trả toàn bộ. Vận đơn → DELIVERY_FAILED (36). Thông báo BTCOM quyết định giao lại hay thu hồi |
| `transport_request.completed` | 19 | Vận đơn → COMPLETED (80); gắn URL ảnh biên bản vào `res.notes` của vận đơn |
| `lot_change.proposed` | 15 | Tạo `xeca_lot_proposal` (P3.3) + thông báo |

## 6. Kiểm thử

| Loại | Nội dung |
|---|---|
| Unit (mock DB) | `payload.js`: xác định chặng, tách dòng theo lô, không lộ giá. `handlers.js`: từng `event_type`, trùng `event_id`, sai `seq`, `source_line_id` lạ. Phân loại lỗi của provider |
| Unit (sẵn có, bổ sung) | Test đặc tả cho `ship` / `receive` / `hold` / `release` trước khi sửa `wh.inventory` (hiện chưa có). `close_shortage`. Hồi quy `o_cancel` |
| Tích hợp (staging) | Lilog staging ↔ XECA staging chạy đủ 20 bước cả hai chặng. Các ca: lệch b7 / b9 / b12 / b18; Sao Nghệ từ chối rồi BTCOM sửa; huỷ trước khoá; đổi lô; VNPOST từ chối toàn bộ; Lilog tắt 1 giờ rồi bật lại (sự kiện gửi bù đúng thứ tự); gửi trùng sự kiện |
| Cách ly | `svc-xeca` không đọc/ghi được kho khác ngoài HN và SN; không thấy giá |
| Đối soát | Sau mỗi kịch bản, tồn Kho SN trên Lilog (theo lô) khớp tổng: b12 − b17 + nhập trả |

## 7. Triển khai và rollback

1. Merge vào `prod` khi Arch Lead duyệt, **chưa bật**: chưa tạo carrier XECA / provider nên không có luồng nào chạy.
2. Chạy migration (3 bảng mới: `xeca_link`, `xeca_event_inbox`, `xeca_lot_proposal`).
3. Tạo dữ liệu P0 (kho, vị trí, carrier, tài khoản, provider). XECA đổi provider `xeca-lilog-btcom` sang `mode = http`.
4. Pilot 1 tuần: 1 tuyến, số lượng nhỏ, đối soát tồn hằng ngày.
5. **Rollback:** bỏ carrier XECA khỏi vận đơn mới và đặt provider phía XECA về `mode = log`. Vận đơn đang chạy xử lý tay theo nhật ký `xeca_event_inbox`.

## 8. Ước lượng (AI làm dev chính, người review / test)

| Pha | Lịch |
|---|---|
| P0 chuẩn bị dữ liệu / tài khoản | 0,5 ngày |
| P1 đẩy yêu cầu | 3 ngày |
| P2 nhận sự kiện | 4 ngày |
| P3 màn chốt chênh lệch + duyệt đổi lô | 3 ngày |
| P4 sửa nhỏ | 1 ngày |
| Test tích hợp staging + sửa lỗi | 3 ngày |
| **Tổng** | **~2,5 tuần lịch** (~1,5–2 tuần công người) |

## 9. Rủi ro và câu hỏi cần chốt

| # | Vấn đề | Đề xuất |
|---|---|---|
| Q1 | **Thời điểm đẩy:** tự động khi READY, hay nút riêng "Gửi XECA" | Tự động khi READY, có nút "Gửi lại" khi lỗi |
| Q2 | **Chênh lệch b7** (tài xế XECA nhận thiếu tại kho tổng): ship theo số thực nhận hay chặn đến khi BTCOM duyệt? | Ship theo số thực nhận (hàng thực tế đã rời kho); phần thiếu vẫn nằm ở kho HN, BTCOM chốt |
| Q3 | Một dòng phiếu giữ **nhiều lô** ở chặng 2 | Tách thành nhiều dòng XECA (mỗi dòng 1 lô) như P1.3. XECA không cần sửa |
| Q4 | **Đơn vị tính:** gửi theo đơn vị dòng phiếu hay đơn vị cơ sở | Đơn vị dòng phiếu (thùng, bao) vì người ở hiện trường đếm theo đơn vị này. Handler quy đổi khi `receive` |
| Q5 | Quyền của `svc-xeca` đủ hẹp chưa | Cấp đúng 2 kho HN + SN, 1 storer BTCOM. Test cách ly ở mục 6 |
| Q6 | `wh.inventory.search` lọc theo storer, không lọc theo kho (lỗ hổng đã nêu trong NCKT) | Không ảnh hưởng luồng này vì Sao Nghệ không vào Lilog. Nên sửa riêng |
| Q7 | Lilog production đang có worker `btcom_v3` đẩy trạng thái phiếu sang BTCOM v3 | Kiểm tra phiếu chuyển kho sang Kho SN có bị đẩy nhầm sang BTCOM v3 không. Nếu có thì loại trừ kho SN trong worker đó |

## 10. Kết quả triển khai (28/09/2026)

**Đã làm:** P0 (hướng dẫn cài đặt), P1, P2, P3 (màn chốt chênh lệch nằm trong "Vận đơn gửi XECA"; duyệt đổi lô), P4.2 (`o_cancel`).
**Hoãn:** P4.1 (FEFO toàn kho), dùng quy ước Kho SN có 1 vị trí.

**Câu hỏi đã chốt theo đề xuất:**
- Q1: đẩy tự động khi READY.
- Q2: bước 7 xuất theo số thực nhận.
- Q3: chặng 2 tách dòng theo lô.
- Q4: số lượng theo đơn vị của dòng phiếu.

**Phát hiện khi chạy đầu cuối, đã xử lý:**
- `receive()` nhập một phần làm mất `batch_id` gốc → handler luôn truyền `batch_id` của dòng đã xuất.
- `batch_id` của Lilog là **id dòng nhập gốc** (số), không phải số lô dạng chữ → lô XECA báo ở bước 12 chỉ dùng để đối chiếu.
- Dòng không được giữ lô thì không xuất một phần được → **XECA chặn xuất lệch ở chặng 2** (bước 17). Lệch phải đi đường đề xuất đổi lô.
- Phiếu nhập trả bắt buộc có `price` → lấy giá của dòng xuất gốc.
- Tài khoản dịch vụ cần thêm quyền `wh_inv_create` (để tạo phiếu nhập trả).
- XECA thêm `seq` vào payload; thêm job quét outbox mồ côi mỗi 2 phút.
- Q7: phiếu chuyển kho và phiếu xuất của luồng này **vẫn được worker `btcom_v3` đẩy sang BTCOM v3**. Cần BTCOM v3 có ánh xạ Kho SN.

**Kiểm thử:**
- **Unit:** 25 test mới của `integ-xeca`. 161/161 test warehouse, transport, integ-xeca pass (bản gốc 136/136).
- **Đầu cuối:** chặng 1 18/18, chặng 2 12/12.

# SPEC — Module `xeca-khovan` v1 (XECA Kho vận)

- **Ngày:** 2026-09-28 · **Trạng thái:** Draft (chờ Arch Lead)
- **Căn cứ:**
  - URD `XECA-URD-3PL-SN` v1.2, với các quyết định 28/09 ghi trong NCKT mục 6;
  - ADR XK-0001..0005.
- **Vai trò** (URD đã sửa):

  | Mã | Vai trò | Quyền |
  |---|---|---|
  | SYS | Hệ thống | — |
  | SRC | Lilog BTCOM qua tích hợp | `kv_integration` |
  | OPS3 | Vận hành Sao Nghệ | `kv_ops_3pl` |
  | OPSX | Vận hành XECA | `kv_ops_xeca` |
  | DRV-HN | Tài xế XECA chặng Hà Nội | `kv_driver`, là `hn_driver` của yêu cầu |
  | DRV-SN | Tài xế Sao Nghệ | `kv_driver`, là `sn_driver` hoặc tài xế của chuyến |

## 1. Phạm vi v1
**Trong phạm vi:**
- Backend module `xeca-khovan`: model, state machine, API ingest, outbox, thông báo Telegram, quy tắc SLA.
- Web vận hành tối thiểu: danh sách và chi tiết yêu cầu, chuyến giao.

**Ngoài phạm vi v1 (spec riêng):**
- App tài xế (fork shipperapp).
- Phần sửa phía Lilog BTCOM.
- FCM: §6.1.
- Chế độ ngoại tuyến phía app. Server đã hỗ trợ `client_time` / `op_id` / `late_sync`.
- Bảng kê đối soát (MV).
- Tách dòng khi bị từ chối một phần tại bến.

## 2. Dữ liệu (model `kv.*` + `lib/schema.js`, tạo bằng `setup.js db --sync -M xeca-khovan`)

### `kv_request` — yêu cầu vận chuyển, 1 bản ghi cho mỗi chặng

| Cột | Kiểu | Ghi chú |
|---|---|---|
| id | UUID PK | |
| code | VARCHAR(30) UNIQUE | `KV{leg}-{YYMMDD}-{seq 5 số}`, lấy từ sequence `kv_request_code_seq` |
| leg | SMALLINT | 1 = Kho HN → Kho SN; 2 = Kho SN → bưu điện |
| status | VARCHAR(30) | Xem mục 3 |
| version | INTEGER | Optimistic lock, tăng mỗi lần chuyển trạng thái |
| source_system, source_id | VARCHAR(50) | UNIQUE cùng nhau (id vận đơn Lilog) |
| source_code, source_inv_id, source_inv_code | VARCHAR(50) | |
| owner | INTEGER → wh_storer | Ranh giới chủ hàng |
| pickup, drop_point | JSONB | `{name, address, lat, lng, contact}` |
| requested_date | DATE | Ngày mong muốn / ngày giao yêu cầu |
| sn_driver | INTEGER → res_party | Chặng 1 b3 |
| pickup_time | TIMESTAMPTZ | Chặng 1 b4: giờ có mặt tại bến |
| hn_driver | INTEGER → res_party | Chặng 1 b5 |
| hn_arrive_time | TIMESTAMPTZ | Chặng 1 b5 |
| trip | UUID → kv_trip | Chặng 2 b16 |
| total_weight | NUMERIC(13,3) | kg, tính từ dòng |
| meta | JSONB `{}` | handover, printed_at, flags… |

### `kv_request_line` — dòng hàng, chỉ đọc

| Cột | Kiểu | Ghi chú |
|---|---|---|
| id | UUID PK | |
| request | UUID → kv_request | |
| source_line_id | VARCHAR(50) | |
| product_code, product_name, unit | | |
| qty | NUMERIC(13,3) | |
| weight | NUMERIC(13,3) | kg cả dòng |
| lot, expired_date | | Chặng 2, do BTCOM chọn |
| sort_order | | |

### `kv_checkpoint` — mốc bước, chỉ thêm

| Cột | Kiểu | Ghi chú |
|---|---|---|
| id | UUID PK | |
| request | UUID → kv_request | |
| step | SMALLINT | 1..20 |
| action | VARCHAR(40) | |
| from_status, to_status | | |
| actor | VARCHAR(50) | username |
| actor_party | INTEGER | |
| client_time | TIMESTAMPTZ | Mốc thời gian thiết bị |
| server_time | TIMESTAMPTZ | Lúc máy chủ nhận |
| late_sync | BOOLEAN | `server_time − client_time > 120 s` |
| lat, lng | NUMERIC(9,6) | |
| device | VARCHAR(100) | |
| photos | JSONB `[{url, kind}]` | kind ∈ goods, receipt, damage, other |
| notes | TEXT | |
| reason | VARCHAR(250) | |
| confirm_method | VARCHAR(20) | pin, otp, signature |
| confirm_by | VARCHAR(250) | Tên thủ kho / người nhận VNPOST |
| op_id | VARCHAR(100) UNIQUE | Idempotency thao tác từ app |
| meta | JSONB | |

### Các bảng còn lại

| Bảng | Cột |
|---|---|
| `kv_checkpoint_line` | id, checkpoint, request_line, qty, reason, lot, expired_date, mfg_date |
| `kv_trip` | id, code, delivery_date, driver → res_party, vehicle → tp_vehicle, capacity_kg, status (`draft`, `closed`), note |
| `kv_outbox` | id, event_id UNIQUE, event_type, request, seq, payload JSONB, status (`pending`, `sent`, `dead`), attempts, last_error, sent_at |
| `kv_inbox` | event_id PK, event_type, source, request, result JSONB |

Mọi bảng có `created_at`, `updated_at` (TIMESTAMPTZ); FK và `created_at` có index.

## 2b. Kho trung chuyển — `kv_hub` (ADR XK-0006)
- **Cột:**
  - `id` UUID, `code` (duy nhất, = mã kho Lilog), `name`, `partner`, `address`, `lat`, `lng`;
  - `station_name`, `station_lat`, `station_lng`, `radius_m`;
  - `receiver_name`, `receiver_address`, `receiver_id_no`, `receiver_phone`;
  - `carrier_name`, `carrier_address`, `carrier_phone`;
  - `route`, `active`;
  - `telegram_chat` — chat_id nhóm Telegram vận hành của đối tác (§6, vận hành nhập trên web; ingest không ghi).
- **Ingest:** `payload.hub = {code, name, partner, address, lat, lng}` **bắt buộc** khi tạo → upsert theo `code`, chỉ các trường đó; `kv_request.hub` = id hub. Thiếu hub → `VALIDATION`.
- **Geofence:**
  - b8 dùng `station_lat/lng`, b11 dùng `lat/lng`, bán kính `radius_m` (mặc định 500);
  - hub chưa có toạ độ thì không kiểm tra. **Không** fallback về setting.
- **Tờ khai b9** (§6.4): người nhận, đơn vị vận tải, tuyến **chỉ** lấy từ hub (đơn vị vận tải trống → "Nhà xe <đối tác>"). Người gửi là setting `xeca-khovan.tokhai.sender.*` (BTCOM).
- **Web:** menu *Kho trung chuyển*, quyền `kv_manage`. Sửa điểm bàn giao, bán kính, thông tin tờ khai; cột "Thiếu cấu hình" cảnh báo hub chưa đủ.
- **Nhãn:** giao diện dùng "đối tác" / "kho trung chuyển"; tên cụ thể lấy từ `hub.partner`, `hub.name`. Vai trò "XECA - Tài xế đối tác" (tự đổi tên từ "XECA - Tài xế Sao Nghệ" khi cài).

## 2c. Cách ly theo kho trung chuyển — `kv_hub_user` (15/10/2026)

Nhiều đối tác (Sao Nghệ, Văn Minh…) cùng chạy hàng của **một** chủ hàng (BTCOM), nên phạm vi theo chủ hàng không tách được
đối tác. Ranh giới đối tác = **kho trung chuyển** (mỗi hub thuộc một đối tác — ADR XK-0006).

**Bảng `kv_hub_user`** — người thuộc kho trung chuyển (model `kv.hub.user`, tạo bằng `setup.js db --sync -m kv.hub.user`):
- cột: `id` UUID, `hub` → `kv_hub.id`, `party` → `res_party.id` (người dùng / tài xế), timestamps;
- UNIQUE (`hub`, `party`); index `party`, `created_at`;
- vận hành XECA (`kv_manage`) gán trên màn *Kho trung chuyển* → "Người thuộc kho".

**Phạm vi xem** (`access.buildScope`), thêm điều kiện hub — áp cho yêu cầu (`kv_request.hub`) và chuyến (`kv_trip.hub`):

| Người dùng | Thấy |
|---|---|
| **Có** gán hub | chỉ yêu cầu / chuyến của **các hub được gán**. Trong đó: `kv_view` hoặc `kv_view_all` → mọi chủ hàng; chỉ `kv_driver` → việc được gán cho mình |
| **Không** gán hub | như cũ: `kv_view_all` → tất cả; `kv_view` → chủ hàng được gán; `kv_driver` → việc được gán |

Vận hành XECA không gán hub nên thấy mọi đối tác. Người của đối tác **phải** được gán hub — không gán thì quay về phạm vi theo
chủ hàng như trước (giữ tương thích khi chưa cấu hình).

**Chọn tài xế** (danh sách + kiểm khi ghi): tài xế đối tác (b3 `sn_driver`) và tài xế chuyến (b16) phải **thuộc hub** của yêu cầu /
chuyến. Chỉ khi hub **chưa gán tài xế nào** (chưa cấu hình) mới cho chọn tài xế chưa thuộc hub nào (tương thích). Tài xế XECA (b5)
**không được thuộc kho trung chuyển nào** — người của đối tác không hiện / không được chọn ở b5, kể cả khi có quyền b7 (16/10/2026).

**Vận hành đối tác chỉ thấy tài xế của mình** (15/10/2026): người được gán hub gọi danh sách tài xế chỉ nhận tài xế đối tác / chuyến của
hub mình; danh sách tài xế XECA và danh sách "tất cả" trả rỗng. Tên tài xế đang gán trên một yêu cầu trả kèm `detail()` (`driver_names`),
màn chi tiết không tải cả danh sách tài xế.

**Chuyến giao bưu điện:** thêm cột `kv_trip.hub` (→ `kv_hub.id`, index). Người có gán hub tạo chuyến thì hub bắt buộc là một trong các
hub của mình (gán 1 hub thì tự điền). b16 gắn yêu cầu vào chuyến: `kv_request.hub` phải trùng `kv_trip.hub` (chuyến chưa có hub — dữ liệu
cũ — thì bỏ qua). Chuyến chưa có hub chỉ người không gán hub thấy.
Màn chi tiết yêu cầu, form b16: danh sách chuyến nháp chỉ hiện chuyến cùng kho; có **"Tạo chuyến mới"** ngay tại form (ngày giao, tài xế
chuyến của kho, ghi chú; kho = kho của yêu cầu) — chưa có chuyến nháp phù hợp thì tự mở, tạo xong tự chọn. Tạo chuyến thiếu tài xế / ngày
giao trả `VALIDATION` rõ ràng; kho chỉ có một tài xế thì tự chọn.

**Test cách ly (bắt buộc 100%):** người của hub A không thấy, không thao tác được (`NOT_FOUND`) yêu cầu và chuyến của hub B, kể cả khi có
`kv_view_all`; danh sách tài xế b3/b16 không có tài xế hub khác; gán chéo hub bị từ chối; người không gán hub giữ phạm vi cũ.

## 3. State machine

Nguồn duy nhất: `lib/state-machine.js`. Mỗi action là `{from[], to, roles, step, guard}`. `transition(id, action, input, ctx)`:
1. Khoá dòng (`SELECT … FOR UPDATE`) và kiểm `version` (nếu client gửi).
2. Kiểm `from`, vai trò, `guard`.
3. Ghi `status`, `version + 1`, checkpoint, checkpoint lines, outbox.
4. Commit, rồi mới enqueue outbox và notify.

Nếu `op_id` đã tồn tại thì trả lại kết quả cũ, không làm lại (idempotent).

### 3.1. Chặng 1

| Action | Bước | Từ | Sang | Vai trò | Guard |
|---|---|---|---|---|---|
| ingest | 1–2 | — | waiting_confirm | SRC | Schema hợp lệ; ≥ 1 dòng; qty, kg > 0 |
| confirm | 3 | waiting_confirm | confirmed | OPS3 | `sn_driver` là `tp.driver` |
| reject | 3 | waiting_confirm | rejected | OPS3 | `reason` bắt buộc |
| reassign_sn | 3 | confirmed, scheduled | confirmed | OPS3 | `sn_driver` mới; xoá `pickup_time` |
| schedule | 4 | confirmed | scheduled | DRV-SN (= sn_driver) | Bắt buộc `pickup_time` hợp lệ; `bus_trip` ≤ 50 ký tự; `reason` không bắt buộc. Từ 20/12/2026 bỏ `pickup_time ≥ now + 4h` và bỏ bắt `reason` khi ngoài `requested_date ± 1 ngày` (quyết định anh Toàn: không chặn thao tác theo thời gian) |
| assign_hn | 5 | scheduled | hn_assigned | OPSX | `hn_driver` là `tp.driver`; bắt buộc `hn_arrive_time`. Từ 20/12/2026 bỏ `hn_arrive_time ≤ pickup_time − 30 phút` và bỏ "phân công trước giờ nhận ≥ 30 phút". Web điền sẵn `pickup_time − 30 phút` (giờ đối tác chốt ở b4), có nút chọn nhanh −30 / −45 / −60 phút |
| accept_hn | 6 | hn_assigned | hn_accepted | DRV-HN (= hn_driver) | |
| decline_hn | 6 | hn_assigned | scheduled | DRV-HN | `reason`; xoá `hn_driver` |
| pick_up | 7 | hn_accepted | picked_up | DRV-HN | Đủ mọi dòng; lệch thì phải có `reason`; ≥ 1 ảnh; `confirm_method` + `confirm_by` (thủ kho BTCOM). **Khoá sửa nguồn** |
| request_handover | 8 | picked_up | awaiting_handover | DRV-HN | Trong `radius_m` quanh điểm bàn giao của hub (`kv_hub.station_lat/lng`), hoặc có `reason`. Sinh mã 6 số vào `meta.handover` |
| receive_handover | 9 | awaiting_handover | handed_over | DRV-SN | Đủ dòng; `qty ≤` số b7; lệch thì cần `reason` + ảnh; nếu gửi `handover_code` thì phải khớp |
| refuse_handover | 9 | awaiting_handover | handover_refused | DRV-SN | `reason` + ≥ 1 ảnh |
| start_transit | 10 | handed_over | in_transit | DRV-SN | |
| request_stock_in | 11 | in_transit | awaiting_stock_in | DRV-SN | Trong `radius_m` quanh kho của hub (`kv_hub.lat/lng`), hoặc có `reason` |
| stock_in | 12–13 | awaiting_stock_in | closed | OPS3 | Đủ dòng; `qty ≤` số b9; `lot` + `expired_date` bắt buộc; lệch thì cần `reason` + ảnh. Ghi 2 checkpoint (12, 13) |
| cancel | — | mọi trạng thái trước picked_up | cancelled | SRC | |

**Chặn sau b7 khi Lilog chưa xuất kho (15/10/2026):** các action b8–b12 của chặng 1 (`request_handover`, `receive_handover`,
`refuse_handover`, `start_transit`, `request_stock_in`, `stock_in`) chỉ làm được khi sự kiện `transport_request.picked_up` của yêu cầu
đã gửi sang Lilog **thành công** (`kv_outbox.status = 'sent'`, tức Lilog đã xuất kho đủ). Chưa thì trả **`WAITING_SOURCE`**, `details`
kèm lỗi gần nhất phía Lilog (nếu có). Lý do: sự cố phiếu TRF.2610.0004 — Lilog xuất được 1/2 dòng ở b7 nhưng XECA vẫn cho đi tới b12.
App coi `WAITING_SOURCE` như `WAITING_COUNTERPART`: giữ thao tác, gửi lại sau. Provider `xeca-lilog-btcom` ở `mode: log` đánh dấu `sent` ngay
nên môi trường chưa nối Lilog không bị chặn.

### 3.2. Chặng 2

| Action | Bước | Từ | Sang | Vai trò | Guard |
|---|---|---|---|---|---|
| ingest | 14 | — | waiting_confirm | SRC | Dòng có `lot` |
| confirm | 15 | waiting_confirm | confirmed | OPS3 | |
| reject | 15 | waiting_confirm | rejected | OPS3 | `reason` |
| propose_lot_change | 15 | confirmed, assigned | (không đổi) | OPS3 | `lines[{request_line, reason, suggested_lot?}]` + ảnh. Chỉ tạo checkpoint + outbox |
| assign_trip | 16 | confirmed | assigned | OPS3 | Trip `draft`; tổng kg của trip ≤ `capacity_kg` |
| unassign_trip | 16 | assigned | confirmed | OPS3 | |
| mark_printed | 17 | assigned | (không đổi) | OPS3 | Đặt `meta.printed_at` |
| ship | 17 | assigned | shipped | DRV-SN (= trip.driver) | Đã in phiếu; đủ dòng; `qty ≤` yêu cầu. **Khoá sửa nguồn** |
| deliver | 18 | shipped | delivered | DRV-SN | `confirm_by` (người nhận) bắt buộc; `qty ≤` số b17; toạ độ. Tổng giao = 0 thì sang `returned` |
| complete | 19 | delivered | completed | DRV-SN | ≥ 1 ảnh `receipt` + ≥ 1 ảnh `goods` |
| archive | 20 | completed | archived | OPS3 | |
| cancel | — | trước shipped | cancelled | SRC | |

**Cập nhật từ nguồn** (`transport_request.updated`):
- Chỉ nhận khi yêu cầu còn trước bước khoá sửa.
- Thay toàn bộ dòng. Nếu đang `rejected` thì chuyển về `waiting_confirm`.
- Sau khoá sửa thì trả lỗi `409 LOCKED`.

## 4. API

### 4.1. Ingest (SRC)
`POST /api/v2/kv.request/ingest`, body `[envelope]`. Envelope:

```json
{
  "event_type": "transport_request.created|transport_request.updated|transport_request.cancelled",
  "event_id": "uuid", "timestamp": "ISO8601", "source": "lilog-btcom", "version": "v1",
  "payload": {
    "source_id": "123", "source_code": "VD0001", "inventory_id": "456", "inventory_code": "PX0001",
    "leg": 1, "owner_code": "BTCOM", "requested_date": "2026-10-01",
    "pickup": {"name": "Kho tổng BTCOM", "address": "...", "lat": 21.0, "lng": 105.8},
    "drop_point": {"name": "Kho Sao Nghệ", "address": "..."},
    "lines": [{"source_line_id": "789", "product_code": "SP01", "product_name": "...", "unit": "Thùng",
               "qty": 10, "weight": 120.5, "lot": "L01", "expired_date": "2027-01-01"}]
  }
}
```

Kết quả `{data: {request_id, code, status, duplicate}}`. Nếu `event_id` đã xử lý thì trả `duplicate: true` cùng kết quả cũ.

### 4.2. Action
`POST /api/v2/kv.request/act`, body `[id, action, input, ctx]`:
- `input`: dữ liệu nghiệp vụ theo action, ví dụ `lines[{request_line, qty, reason, lot, expired_date, mfg_date}]`, `photos`, `reason`, `sn_driver`…
- `ctx`: `{op_id, client_time, lat, lng, device, expected_version}`.

Kết quả `{id, status, version, checkpoint_id}`.

Lỗi (`error.message` ở dạng mã):

| Mã | Ý nghĩa |
|---|---|
| `INVALID_TRANSITION` | Trạng thái hiện tại không cho phép action |
| `FORBIDDEN_ROLE` | Người gọi không đúng vai trò |
| `VERSION_CONFLICT` | `version` đã đổi |
| `VALIDATION` | Dữ liệu không đạt guard. `details` là danh sách lỗi |

### 4.3. Đọc
- `kv.request/search` (đã áp cách ly), `kv.request/detail [id]`: kèm dòng, checkpoint, số thực tế theo bước.
- `kv.trip/search`, `kv.trip/write` (OPS3).

## 5. Sự kiện ra (outbox → Lilog BTCOM)

Envelope chuẩn với `source` = `xeca-khovan`. `payload` gồm:
- `request_code`, `source_id`, `leg`, `step`, `status`, `occurred_at` (lấy `client_time`, nếu không có thì `server_time`), `late_sync`, `actor`;
- `lines[{source_line_id, qty, reason, lot, expired_date, mfg_date}]` khi bước có ghi số;
- `photos[]`, `confirm_by`, `reason` khi có. `photos[].url` là **URL đầy đủ** `{xeca-khovan.public_url}/attachments/…` (§10.6); DB vẫn lưu đường dẫn tương đối.

| event_type | Khi |
|---|---|
| transport_request.accepted | confirm (b3, b15) |
| transport_request.rejected | reject |
| transport_request.picked_up | b7 |
| transport_request.handed_over | b9 |
| transport_request.handover_refused | b9 từ chối |
| transport_request.stocked_in | b12 |
| transport_request.shipped | b17 |
| transport_request.delivered | b18 |
| transport_request.returned | b18, tổng giao = 0 |
| transport_request.completed | b19 |
| lot_change.proposed | đề xuất đổi lô |
| transport_request.driver_accepted | YCBS-03 Gói H: chặng 1 vào `hn_accepted` (accept_hn, b6) — chỉ khi bật `xeca-khovan.lilog.driver_events` |
| transport_request.pickup_shortage | YCBS-03 Gói J: tài xế XECA báo thiếu ở b7 (không cho nhập vượt số đã xuất) — khi bật `xeca-khovan.lilog.pickup_shortage_events` |
| transport_request.driver_released | YCBS-03 Gói H: chặng 1 rời `hn_accepted` về `waiting_confirm` / `confirmed` / `scheduled` / `hn_assigned` (tài xế bị gỡ / đổi) — cùng thiết lập; hiện chưa có thao tác nào như vậy |

**Gửi đi:**
- Queue `kv-outbox`, gửi tuần tự theo `(request, seq)`. Nếu còn `seq` nhỏ hơn đang `pending` thì hoãn.
- Gửi qua Service Provider `xeca-lilog-btcom` (cấu hình mã hoá trong `sys_service_provider`, không nằm trong `config/`):
  - `mode = log` chỉ ghi log;
  - `mode = http` thì `POST {url}`, header `Authorization: Bearer {token}`, `Idempotency-Key: {event_id}`;
  - chưa có bản ghi provider thì báo lỗi `PROVIDER_NOT_CONFIGURED`.
- Retry 10 lần, backoff luỹ thừa bắt đầu 60 giây. Hết lượt thì chuyển `dead` và báo Telegram.
- **YCBS-03 Gói H:** Lilog trả `400`, `404`, `410` (sự kiện sai dạng, loại lạ, không có vận đơn) là lỗi vĩnh viễn: dòng outbox chuyển
  `dead` ngay, báo nhóm vận hành XECA, không gửi lại suốt 24 giờ. Lỗi ghi kèm mã và lời nhắn Lilog trả. Dòng `dead` không tự gửi
  nữa; muốn gửi lại phải đưa về `pending` bằng tay (`lib/outbox.js` `resendDead` — chưa có nút trên giao diện).

## 6. Thông báo (XK-0005)
- Sau commit, mỗi checkpoint enqueue `kv-notify`, gửi tin vào nhóm Telegram vận hành qua Service Provider class `telegram` (bản ghi chọn bằng `xeca-khovan.telegram.provider`, nhóm là `xeca-khovan.telegram.ops_group`). Nội dung được escape Markdown.
- **Nhóm nhận (15/10/2026):** luôn gửi nhóm vận hành XECA (`xeca-khovan.telegram.ops_group`) **và** nhóm của kho trung chuyển của
  yêu cầu (`kv_hub.telegram_chat`) nếu có — mỗi đối tác chỉ nhận tin đơn của kho mình. Hai nhóm trùng chat_id thì gửi một lần. Không có nhóm
  nào thì bỏ qua và ghi log. Một nhóm gửi lỗi vẫn gửi nhóm còn lại; job **chỉ retry khi mọi nhóm đều lỗi** (retry khi một nhóm
  đã nhận sẽ gửi lặp vào nhóm đó).
- Nội dung: mã yêu cầu, bước, trạng thái, **đối tác · kho trung chuyển**, người thực hiện, tóm tắt lệch số lượng. **Không có PII.**
- **Bước chốt ngày giờ (16/10/2026):** ở b4 (tài xế đối tác chốt giờ nhận tại bến) và b5 (giờ tài xế XECA có mặt), tin Telegram và
  thông báo hệ thống (§6.5) ghi thêm `Nhận tại bến: HH:mm dd/MM/yyyy` và `Tài xế XECA có mặt tại bến: …` (giờ Việt Nam). Push cho tài xế
  XECA khi việc kế tiếp là nhận việc / nhận hàng (§6.1) cũng kèm hai mốc này (nhắc lại §6.2 dùng cùng nội dung).
- Mỗi adapter (Telegram, FCM, thông báo hệ thống §6.5) chạy độc lập: adapter này lỗi thì chỉ ghi log, không chặn adapter kia và không làm job gửi lại lặp tin.

### 6.1. Thông báo đẩy về app tài xế (FCM)
- **Dependency:** `firebase-admin` (server). Duyệt ngày 2026-09-29 theo yêu cầu triển khai.
- **Cấu hình:**
  - Service Provider class **`xeca-fcm`** (System → Service Providers). Config lưu mã hoá: `{mode: 'log'|'fcm', service_account: <JSON service account của Firebase project>}`.
  - Bản ghi dùng được chọn bằng setting **`xeca-khovan.fcm.provider`** (mặc định `xeca-fcm`).
  - Mặc định `mode: 'log'`: chỉ ghi log, **không** coi là đã gửi.
  - `timeout_ms` (mặc định 20000): mỗi lần gọi FCM chờ tối đa chừng đó rồi báo lỗi. Nếu không, tường lửa bỏ gói tới `googleapis.com` sẽ làm job treo mà không báo lỗi.
  - Không để key trong `config/`.
- **Thiết bị:** bảng **`kv_device`** (tạo bằng `setup.js db --sync -m kv.device`):
  - cột: `id` UUID, `username`, `party_id`, `token`, `platform`, `app_version`, `last_seen_at`, timestamps;
  - `UNIQUE(token, username)`: một máy lưu nhiều tài khoản (§4.6 SPEC app) thì mỗi tài khoản một dòng.
  - Model `kv.device`: `register(token, platform, app_version)` / `unregister(token)`, luôn gắn vào tài khoản đang gọi; quyền `kv_view`.
- **Ai nhận:** tài xế **có việc cần làm tiếp**. Sau mỗi lần chuyển trạng thái:
  1. Với từng vai trò tài xế của yêu cầu, xác định người được gán:
     - `drv_hn` = `hn_driver`;
     - `drv_sn` = `sn_driver` ở chặng 1, tài xế chuyến ở chặng 2.
  2. Nếu vai trò đó có thao tác khả dụng (`availableActions`), gửi *"Cần làm: <thao tác>"* tới mọi thiết bị của các tài khoản thuộc party đó.
  3. Yêu cầu bị **huỷ** hoặc **Sao Nghệ từ chối**: báo mọi tài xế đang được gán.
- **Nội dung:**
  - Tiêu đề = mã yêu cầu; thân = việc cần làm hoặc trạng thái mới. **Không PII.**
  - `data = {type: 'kv_request', request_id, code, username}`. `username` cho app biết tài khoản nhận, để chuyển tài khoản khi mở thông báo.
- **Token hỏng:** FCM báo `registration-token-not-registered` / `invalid-registration-token` thì xoá dòng `kv_device` đó.
- **Kết quả gửi** ghi vào `kv_notice` của lần báo đó (§6.2), để vận hành thấy trên web mà không phải xem log server:
  - `push_status`:
    - `sent`: ít nhất một máy nhận;
    - `failed`: FCM từ chối mọi máy;
    - `error`: lỗi khi gọi FCM (mạng, chứng thực…). Job `kv-notify` vẫn retry, mỗi lần chạy lại ghi đè kết quả;
    - `no_device`: tài xế chưa đăng ký máy;
    - `actor`: chỉ có máy của chính người vừa thao tác, nên không gửi;
    - `logged`: provider đang `mode: 'log'`;
    - `no_provider`: chưa có Service Provider `xeca-fcm`.
  - `push_sent` (số máy nhận), `push_error` (mã lỗi FCM hoặc thông điệp lỗi, tối đa 255 ký tự, không PII), `pushed_at`.
  - Thiếu provider vẫn ghi `kv_notice` và lịch nhắc như bình thường, nhờ đó vẫn báo được người dự phòng qua Telegram.
  - Chỉ ghi cho lần gửi đầu. Push nhắc lại (5 phút) và push báo dự phòng (15 phút) không ghi kết quả.
- **Ngoài phạm vi:** thông báo đẩy cho vận hành (vận hành dùng web + Telegram).

### 6.2. Nhắc lại và "đã xem" (URD 8.2)
- Mỗi lần §6.1 báo một tài xế có việc cần làm, server ghi một **`kv_notice`**:
  - cột: `request`, `party_id`, `role`, `action`, `body`, `status_at_send`, `sent_at`, `seen_at`, `reminded_at`, `escalated_at`, `push_status`, `push_sent`, `push_error`, `pushed_at` (§6.1);
  - ghi **cả khi tài xế chưa có máy đăng ký**, để vẫn nhắc được người dự phòng.
- **Đã xem:** tài xế mở **chi tiết** yêu cầu (`kv.request.detail`, kể cả mở từ thông báo) thì mọi `kv_notice` chưa xem của party đó trên yêu cầu đó được ghi `seen_at`.
- **Sau 5 phút** (job trễ `kv-remind`): chưa xem **và** yêu cầu vẫn ở `status_at_send` thì gửi lại push **một lần**, thân tin thêm tiền tố "Nhắc lại: ".
- **Sau 15 phút:** chưa xem và trạng thái chưa đổi thì báo **người dự phòng của bên đó**:
  - tin vào **nhóm Telegram vận hành**: mã yêu cầu, tên tài xế, việc cần làm;
  - push tới **các tài khoản dự phòng** trong setting (tách bằng dấu phẩy): `xeca-khovan.notify.backup.xeca` cho tài xế XECA, `xeca-khovan.notify.backup.3pl` cho tài xế Sao Nghệ.
- Tài xế đã làm việc đó (trạng thái đổi) thì không nhắc nữa, dù chưa mở chi tiết.
- Chi tiết yêu cầu cho vận hành hiện danh sách thông báo: gửi lúc, kết quả push (kèm lỗi), xem lúc, nhắc lúc, báo dự phòng lúc.

### 6.3. Server hỗ trợ app ngoại tuyến (URD 8.1)
- **Thao tác đồng bộ trễ:**
  - Chống ghi trùng theo `op_id` (đã có).
  - Giờ thao tác lấy theo `client_time` của máy; server gắn `late_sync` khi nhận muộn (đã có).
  - Thao tác gửi từ hàng đợi **không kèm** `expected_version`: server kiểm điều kiện tại thời điểm nhận, như URD quy định.
- **Mã bàn giao b8:**
  - `request_handover` nhận `input.handover_code` (6 số, app tự sinh để hiện được cả khi ngoại tuyến). Không có thì server tự sinh như cũ.
- **Hai bên cùng ngoại tuyến tại bến (b8 → b9):**
  - `receive_handover` đến khi yêu cầu còn `picked_up` (b8 của tài xế XECA chưa đồng bộ) thì trả lỗi **`WAITING_COUNTERPART`** thay cho `INVALID_TRANSITION`.
  - App giữ thao tác trong hàng đợi và gửi lại. Khi b8 lên, b9 được nhận và đối chiếu mã.

### 6.5. Thông báo hệ thống cho vận hành (URD b2, 15/10/2026)
Kênh thứ ba của `kv-notify` (adapter `system`): ghi `sys_notification` của Lilog — chuông thông báo trên web, bấm vào mở chi tiết
yêu cầu (`/admin/xeca-khovan/request?id=…`).

- **Khi nào:** sau mỗi lần yêu cầu đổi trạng thái (gồm b2 — đơn mới từ BTCOM), nếu trạng thái mới có **việc chính của vận hành**:

  | Trạng thái | Việc | Quyền |
  |---|---|---|
  | `waiting_confirm` (b2, b14) | Xác nhận / từ chối | `kv_b03_confirm`, `kv_b03_reject` / `kv_b15_confirm`, `kv_b15_reject` |
  | `scheduled` (b4 xong) | Phân công tài xế XECA | `kv_b05_assign_hn` |
  | `awaiting_stock_in` (b11 xong) | Nhập kho trung chuyển | `kv_b12_stock_in` |
  | chặng 2 `confirmed` | Gắn chuyến giao | `kv_b16_assign_trip` |
  | chặng 2 có chuyến, chưa in | In tờ khai | `kv_b17_mark_printed` |
  | `completed` (b19 xong) | Lưu trữ | `kv_b20_archive` |

  Thao tác phụ (đổi tài xế, gỡ chuyến, đề xuất đổi lô) không gửi.
- **Người nhận:** tài khoản **đang hoạt động** có quyền của việc đó qua **role** (không tính admin ngầm định — tránh admin nhận mọi tin)
  **và** thấy được yêu cầu theo phạm vi §2c / §8b.2 (hub được gán; không gán hub thì `kv_view_all` hoặc `kv_view` + chủ hàng).
  Ví dụ đơn mới của hub Sao Nghệ chỉ tới vận hành đối tác của Sao Nghệ (và người không gán hub có quyền b3 + phạm vi phù hợp).
- **Không có ai nhận:** gửi cảnh báo "không có tài khoản vận hành nhận yêu cầu" cho người có `kv_view_all` không gán hub (vận hành XECA)
  và ghi log `warn`. Báo vận hành BTCOM qua Lilog: chưa làm (cần kênh tích hợp riêng).
- **Không gửi trùng:** khoá `kv_request.id` + `version` trong `meta.kv_key`; job chạy lại thì bỏ qua.
- Nội dung: mã yêu cầu, bước, trạng thái mới, việc cần làm, kho trung chuyển. Không có PII.
- **Nhắc lại sau 5 phút nếu chưa đọc (URD b2, 15/10/2026):**
  - Gửi được ít nhất một tin thì xếp job trễ 5 phút trên queue `kv-remind`: `{kind: 'ops_remind', request_id, status, kv_key}`,
    `jobId` = `kv-ops-remind-<kv_key>` (job chạy lại / xếp lại không trùng). Cảnh báo "không có ai nhận" không nhắc.
  - Tới hạn: yêu cầu **vẫn ở `status` lúc gửi** (chưa ai làm) **và** còn người nhận chưa đọc tin `kv_key` thì gửi **một tin Telegram**
    vào nhóm vận hành XECA + nhóm của kho trung chuyển (như §6): "Nhắc lại (chưa đọc sau 5 phút): <nội dung tin gốc>" + "Chưa đọc:
    <username…>". **Không tạo thông báo hệ thống mới.** Trạng thái đã đổi hoặc mọi người đã đọc thì bỏ qua.
  - Không gửi lặp: khoá Redis `kv:ops-remind:<kv_key>` (24 giờ); mọi nhóm gửi lỗi thì nhả khoá để job retry.
  - **Đã đọc** = `sys_notification.is_read` (bấm vào tin / "đọc tất cả" trên chuông) **hoặc** người đó mở chi tiết yêu cầu:
    `kv.request.detail` đánh dấu đã đọc mọi thông báo chưa đọc của người xem trên yêu cầu đó (`meta.request_id`).
  - Chỉ nhắc một lần.

### 6.6. Tìm chat_id nhóm Telegram (15/10/2026)
Vận hành không phải tự tra chat_id: màn *Kho trung chuyển* có nút **Tìm nhóm** cạnh ô "Nhóm Telegram".

- **Cơ chế:** gọi `getUpdates` của bot (provider chọn bằng `xeca-khovan.telegram.provider`). **Không dùng webhook.**
  - Gọi với `offset = -100`: lấy 100 update mới nhất, Telegram bỏ các update cũ hơn. Bot XECA không đọc update ở chỗ nào khác
    nên bỏ update cũ không ảnh hưởng gì. Telegram chỉ giữ update trong 24 giờ.
  - Bot đang đặt webhook (lỗi 409) thì báo rõ lỗi, **không tự gọi `deleteWebhook`** (có thể đang dùng chung bot với module `telegram` cũ).
- **Nhóm đã có bot từ trước:** nhóm chỉ hiện khi bot nhận được update của nhóm trong 24 giờ qua. Bot bật privacy mode chỉ nhận lệnh
  nên màn hình hướng dẫn: gõ `/chatid@<tên bot>` trong nhóm (lệnh bất kỳ đều được), rồi bấm **Tìm nhóm** lại. Thêm bot vào nhóm
  (`my_chat_member`) cũng tạo update.
- **Kết quả** (chỉ nhóm `group` / `supergroup` / `channel`, bỏ chat riêng): `{id, title, type, last_at, active, migrated_to, used_by}`.
  - Nhóm thường nâng lên supergroup (`migrate_to_chat_id`): chat_id đổi. Nhóm cũ hiện `migrated_to` = id mới; chọn id mới.
  - Bot bị xoá khỏi nhóm (`my_chat_member` trạng thái `left` / `kicked`): `active = false`.
  - `used_by`: nhóm đang được dùng bởi nhóm vận hành XECA (`xeca-khovan.telegram.ops_group`) và kho trung chuyển nào.
- Bấm **Chọn** điền chat_id vào ô; vẫn phải bấm **Lưu**. Chat_id của nhóm vận hành XECA chép từ danh sách này sang setting.
- **Quyền:** `kv_manage` (method `kv.hub.telegram_chats`). Không ghi dữ liệu; tên nhóm không phải PII.

**Ghép nhóm (pair) — tự gán, không phải chọn tay:**
1. Bấm **Ghép nhóm** trên kho → server sinh mã 6 số (`crypto.randomInt`), lưu Redis `kv:tg-pair:<mã>` =
   `{hub, user, created_at}`, **TTL 10 phút**. Màn hình hiện lệnh `/pair@<tên bot> <mã>` kèm nút sao chép.
2. Người dùng dán lệnh vào nhóm (bot đã có trong nhóm, hoặc thêm bot vào trước). Privacy mode vẫn nhận vì là lệnh gửi đích danh bot.
3. Màn hình hỏi lại mỗi 3 giây (`kv.hub.telegram_pair_check(mã)`); mỗi lần đọc `getUpdates` như trên, tìm tin trong nhóm
   (`group` / `supergroup`) có lệnh `/pair` (có hoặc không có `@bot`) đúng mã và **gửi sau lúc tạo mã**.
4. Khớp ⇒ ghi `kv_hub.telegram_chat` = chat_id của nhóm, xoá mã (dùng một lần), ghi audit log `kv.hub.telegram_pair`
   (ai, kho, chat_id cũ → mới), bot **trả lời ngay tin `/pair`** trong nhóm (`reply_to_message_id`) "✅ Đã ghép nhóm này với kho trung chuyển …"; tin `/pair` đã bị xoá thì gửi tin thường. Gửi trả lời lỗi chỉ ghi log, không huỷ việc ghép.
- Mã sai / hết hạn / thuộc kho khác ⇒ báo "Mã ghép đã hết hạn" và dừng hỏi. Tạo mã mới cho cùng kho thì mã cũ vẫn chạy tới khi hết hạn.
- Chỉ ghép kho trung chuyển. Nhóm vận hành XECA vẫn chép chat_id từ danh sách **Tìm nhóm** sang setting.
- Quyền: `kv_manage` (`telegram_pair_start`, `telegram_pair_check`).

### 6.4. Tờ khai gửi hàng hóa điện tử (URD b9, quyết định D11)

> **Yêu cầu bổ sung số 01 — giai đoạn 1 (26/10/2026, chưa hiện thực):** trạng thái và nhãn mới, b7 Lilog xuất kho trước và tờ khai 02 liên, dòng KV1 theo lô, b12 lô/HSD chỉ đọc, phiếu PX 03 liên, bảng giá và bảng kê, role mới, lịch và cảnh báo. Xem [SPEC-ycbs01-giai-doan-1](SPEC-ycbs01-giai-doan-1.md).
- **Căn cứ:**
  - Luật Đường bộ 2024 Điều 68: hàng ký gửi theo xe ô tô khách phải có tờ khai gồm tên, số lượng, khối lượng hàng; tên, địa chỉ, số định danh cá nhân của người gửi và người nhận. Lập **02 bản**, mỗi bên giữ 01 bản. Đơn vị vận tải kiểm tra hàng theo tờ khai và **xác nhận**.
  - Thông tư 36/2024/TT-BGTVT: đơn vị vận tải yêu cầu họ tên, địa chỉ, số CCCD, số điện thoại của người gửi và người nhận; không nhận hàng cấm, dễ cháy nổ…
  - Chưa có mẫu chính thức. XECA dựng mẫu theo đúng các trường trên.
- **Sinh tự động:**
  - Khi `receive_handover` (b9) thành công, trong cùng transaction, server chụp dữ liệu vào `kv_request.meta.tokhai`: số tờ khai, thời điểm, ba bên, biển số xe, tuyến, dòng hàng theo **số thực nhận b9**, người giao (tài xế XECA), người nhận (tài xế Sao Nghệ).
  - Bản chụp không đổi về sau, kể cả khi cấu hình các bên thay đổi.
- **Thông tin các bên (D11):** setting `xeca-khovan.tokhai.*`, sửa trên web:
  - người gửi (BTCOM): tên, địa chỉ, số định danh / MST, điện thoại;
  - người nhận (Kho Sao Nghệ): như trên;
  - đơn vị vận tải (Sao Nghệ): tên, địa chỉ, điện thoại;
  - tuyến.
- **Biển số xe khách:** app b9 có ô `vehicle_plate`, không bắt buộc.
- **In:**
  - Dùng hạ tầng mẫu in có sẵn: bảng `res_printable`, file mẫu `.xlsx` + JSON ánh xạ ô, danh mục **`xk.printable.tokhai`**.
  - Module mang theo mẫu mặc định `modules/xeca-khovan/print-templates/to-khai-gui-hang.xlsx` và tạo bản ghi mẫu in **chỉ khi chưa có**. Người dùng có quyền `sys_printable` sửa hoặc thay mẫu ở Cài đặt hệ thống → Mẫu In.
  - Trang chi tiết yêu cầu có nút **"In tờ khai"**, xuất PDF hoặc Excel, có QR mã yêu cầu. Nút chỉ hiện khi đã có tờ khai.

## 7. SLA (`lib/sla.js`, job mỗi 5 phút)
- Giờ làm việc 07:00–19:00, Asia/Ho_Chi_Minh. Ngoài giờ thì tính từ 07:00 hôm sau.
- Quy tắc: xem bảng. Mỗi cảnh báo gửi một lần cho mỗi `(request, rule)`, lưu dấu vào `meta.sla`.

| Quy tắc | Điều kiện | Mức |
|---|---|---|
| confirm_2h / confirm_4h | `waiting_confirm` quá 2 giờ / 4 giờ làm việc (b3, b15) | nhắc / cảnh báo XECA |
| schedule_2h | `confirmed` chặng 1 quá 2 giờ | nhắc tài xế SN + OPS3 |
| handover_30m | `awaiting_handover` quá 30 phút | cảnh báo |
| transit_18h | `in_transit` quá 18 giờ (giờ thực) | cảnh báo |
| archive_2d | `completed` quá 2 ngày | cảnh báo XECA |

## 8. Cấu hình (`res.setting`, module xeca-khovan)
| Khoá | Ý nghĩa |
|---|---|
| `xeca-khovan.telegram.ops_group` | chat_id nhóm Telegram vận hành |
| `xeca-khovan.owner.default` | Mã chủ hàng mặc định (`BTCOM`) |
| `xeca-khovan.lilog.provider` | ID bản ghi Service Provider gửi sự kiện về Lilog (mặc định `xeca-lilog-btcom`) |
| `xeca-khovan.telegram.provider` | ID bản ghi Service Provider Telegram (mặc định `telegram`) |
| `xeca-khovan.public_url` | Địa chỉ gốc của web XECA Kho vận, không có `/` cuối (vd `https://khovan.xeca.vn`). Dùng ghép URL ảnh đầy đủ trong sự kiện gửi Lilog (§5, §10.6) |

Toạ độ kho, điểm bàn giao, bán kính geofence và bên nhận trên tờ khai nằm trong bảng `kv_hub` (§2b), không trong setting.

Thông tin kết nối (url, token) **không** nằm trong `config/` hay `res.setting`. Chúng nằm trong System → Service Providers, lưu mã hoá.

## 8b. Quyền theo bước và role mặc định (ADR XK-0009)

**Quyền = action.** Mỗi action của 20 bước là một quyền `kv_bNN_<action>`; vai trò (vận hành, tài xế…) chỉ là **role** gom
quyền, tạo sẵn trong `install()` và sửa được trên màn Role của Lilog. Code: `auth.js` (danh sách quyền, sinh từ state machine),
`lib/access.js` (`canAct`), `lib/roles.js` (role mặc định + chuyển quyền cũ).

### 8b.1. Quyền theo bước

| Quyền | Bước · thao tác | Người thường làm (chỉ mô tả, không kiểm) |
|---|---|---|
| `kv_b01_ingest` | b1, b14 · nhận / sửa / huỷ yêu cầu từ Lilog BTCOM | tài khoản tích hợp |
| `kv_b03_confirm`, `kv_b03_reject`, `kv_b03_reassign_sn` | b3 · đối tác xác nhận / từ chối / đổi tài xế | trong phạm vi chủ hàng |
| `kv_b04_schedule` | b4 · hẹn giờ lấy hàng | `sn_driver` của yêu cầu |
| `kv_b05_assign_hn` | b5 · phân công tài xế XECA | trong phạm vi |
| `kv_b06_accept_hn`, `kv_b06_decline_hn` | b6 · tài xế XECA nhận / từ chối việc | `hn_driver` |
| `kv_b07_pick_up` | b7 · nhận hàng tại kho tổng | `hn_driver` |
| `kv_b08_request_handover` | b8 · yêu cầu bàn giao tại bến | `hn_driver` |
| `kv_b09_receive_handover`, `kv_b09_refuse_handover` | b9 · nhận / từ chối nhận tại bến | `sn_driver` |
| `kv_b10_start_transit` | b10 · bắt đầu chở về kho trung chuyển | `sn_driver` |
| `kv_b11_request_stock_in` | b11 · tới kho, yêu cầu nhập | `sn_driver` |
| `kv_b12_stock_in` | b12–b13 · nhập kho trung chuyển | trong phạm vi |
| `kv_b15_confirm`, `kv_b15_reject`, `kv_b15_propose_lot_change` | b15 · xác nhận / từ chối / đề xuất đổi lô | trong phạm vi |
| `kv_b16_assign_trip`, `kv_b16_unassign_trip` | b16 · gắn / gỡ yêu cầu khỏi chuyến | trong phạm vi |
| `kv_b16_manage_trip` | b16 · tạo / sửa / đóng chuyến, xe | — |
| `kv_b17_mark_printed` | b17 · in tờ khai | trong phạm vi |
| `kv_b17_ship` | b17 · xuất kho trung chuyển | tài xế của chuyến |
| `kv_b18_deliver` | b18 · giao bưu điện | tài xế của chuyến |
| `kv_b19_complete` | b19 · hoàn tất, nộp biên bản | tài xế của chuyến |
| `kv_b20_archive` | b20 · lưu trữ | trong phạm vi |

b2, b13 do hệ thống làm — không có quyền. Thêm action mới vào state machine thì thêm quyền tương ứng (test kiểm mọi action đều có quyền).

### 8b.2. Quyền không thuộc bước

| Quyền | Ý nghĩa |
|---|---|
| `kv_view` | Xem yêu cầu / chuyến của chủ hàng được gán (`wh.storer.user`) |
| `kv_view_all` | Xem mọi chủ hàng |
| `kv_driver` | Dùng app tài xế: thấy việc được gán cho mình |
| `kv_manage` | Quản trị cấu hình: kho trung chuyển, outbox, thiết bị |

### 8b.3. Được làm một action khi
- Có **quyền của action** (`kv_bNN_<action>`) và yêu cầu nằm trong **phạm vi xem** (ngoài phạm vi trả `NOT_FOUND` trước khi xét quyền).
- **Bước của tài xế** thêm điều kiện **là tài xế được giao** (16/10/2026, sau sự cố KV1-261015-00025 — tài xế Sao Nghệ bị gán nhầm
  role tài xế XECA bấm b6–b8 thay tài xế XECA): b6–b8 = `hn_driver`; b4, b9–b11 = `sn_driver`; b17–b19 = tài xế của chuyến. Sai người →
  `FORBIDDEN_ROLE` "bạn không phải người được giao việc này".
- **Bước của vận hành** chỉ kiểm quyền action — không phân biệt ai. Ví dụ có `kv_b01_ingest` thì nhận được yêu cầu.
- Admin Lilog có mọi quyền nhưng bước tài xế vẫn phải là người được giao.

Cột "người thường làm" (`def.roles` trong state machine) dùng để: xác định bước nào là bước tài xế (kiểm người được giao ở trên);
- app tài xế chỉ hiện nút của các bước tài xế (`driver_actions`), vẫn lọc theo quyền;
- thông báo việc kế tiếp cho tài xế **được gán** (b6, b9…), đánh dấu "đã xem" khi tài xế được gán mở chi tiết;
- dựng role mặc định và suy `driver_types` cho app.

Mã bàn giao b8 chỉ hiện cho người có quyền `kv_b08_request_handover` hoặc `kv_b05_assign_hn` (bên giao); bên nhận (b9) phải hỏi.

**Ai được chọn làm tài xế** (danh sách chọn + kiểm khi ghi): `hn_driver` (b5) cần `kv_b07_pick_up`; `sn_driver` (b3) cần
`kv_b09_receive_handover`; tài xế chuyến (b16) cần `kv_b17_ship`. Kèm điều kiện cũ: có `tp_driver` + tài khoản đang hoạt động.

### 8b.4. Role mặc định (tự tạo / bổ sung trong `install()`)

| Role | Quyền |
|---|---|
| `XECA - Vận hành XECA` | `kv_view`, `kv_view_all`, `kv_b05_assign_hn` |
| `XECA - Vận hành đối tác` | `kv_view`, `kv_b03_*`, `kv_b12_stock_in`, `kv_b15_*`, `kv_b16_*`, `kv_b17_mark_printed`, `kv_b20_archive` |
| `XECA - Tài xế XECA` | `kv_view`, `kv_driver`, `kv_b06_*`, `kv_b07_pick_up`, `kv_b08_request_handover` |
| `XECA - Tài xế đối tác` | `kv_view`, `kv_driver`, `kv_b04_schedule`, `kv_b09_*`, `kv_b10_start_transit`, `kv_b11_request_stock_in`, `kv_b17_ship`, `kv_b18_deliver`, `kv_b19_complete` |
| `XECA - Lilog BTCOM` | `kv_view`, `kv_b01_ingest` |
| `XECA - Quản trị` | mọi quyền `kv_*` |

Chưa có thì tạo; có rồi thì chỉ bổ sung quyền thiếu — không xoá quyền vận hành tự thêm/bớt. Đổi tên `XECA - Tài xế Sao Nghệ` → `XECA - Tài xế đối tác` như cũ.

### 8b.5. Chuyển quyền cũ (idempotent, trong `install()`)
Role nào còn id quyền cũ thì được bổ sung bộ quyền mới tương ứng rồi gỡ id cũ:

| Quyền cũ | Thay bằng |
|---|---|
| `kv_ops_xeca` | quyền của `XECA - Vận hành XECA` |
| `kv_ops_3pl` | quyền của `XECA - Vận hành đối tác` |
| `kv_driver_xeca` | quyền bước của `XECA - Tài xế XECA` |
| `kv_driver_3pl` | quyền bước của `XECA - Tài xế đối tác` |
| `kv_integration` | `kv_b01_ingest` |
| `kv_manage` (cũ: gồm cả hai nhóm vận hành) | giữ `kv_manage` + quyền của hai role vận hành + `kv_view_all` — **chỉ một lần cho mỗi cơ sở dữ liệu**, xem dưới |

Role cũ `XECA - Tài xế` (chỉ `kv_driver`) vẫn chỉ cảnh báo trong log như trước.

**`kv_manage` chỉ chuyển một lần (sửa lỗi có sẵn, YCBS-03 đợt 1):** từ ADR XK-0009, `kv_manage` vừa là quyền cũ vừa là quyền hợp lệ
(quản trị cấu hình). Trước đây nó bị coi là quyền cũ mỗi khi role không có quyền bước nào. Quản trị / Hỗ trợ đúng thiết kế (D06) là như vậy,
nên lần khởi động nào cũng bị nở thành bộ quyền vận hành; bước sau chỉ gỡ quyền bước, các quyền khác ở lại:
- Hỗ trợ thừa `kv_price_partner` (có từ trước đợt 1);
- từ đợt 1 (YC3-09 thêm `kv_statement_partner` vào bộ Vận hành đối tác): cả Quản trị và Hỗ trợ thừa `kv_statement_partner`.

Cách làm hiện nay (`lib/roles.js` `syncRoles`, gọi trong `install()`):
1. Toàn bộ chạy trong **một giao dịch**, có khoá advisory: chuyển quyền cũ → tạo / bổ sung role mặc định → (lần đầu) dọn quyền thừa, ghi dấu.
   Không còn lúc nào role mang quyền trung gian.
2. Thiết lập đánh dấu `xeca-khovan.roles.manage_migrated` (hệ thống tự ghi, giá trị là giờ ghi):
   - chưa có: chuyển `kv_manage` như bảng trên (cơ sở dữ liệu chưa từng chuyển, trước ADR XK-0009), trừ Quản trị / Hỗ trợ;
   - đã có: `kv_manage` không còn là quyền cũ. Các id cũ khác vẫn chuyển.
3. Quản trị / Hỗ trợ (cờ `noSteps`) **không bao giờ** nở `kv_manage`, kể cả khi gọi riêng `migrateLegacyGrants` (`scripts/xk/demo.js`).
4. Lần đầu (cùng giao dịch ghi dấu): gỡ đúng các quyền thừa do lỗi — `kv_statement_partner` khỏi Quản trị; `kv_price_partner`, `kv_statement_partner`
   khỏi Hỗ trợ — và ghi nhật ký mức cảnh báo. Sau đó quyền người vận hành tự thêm được giữ.
5. Role tự tạo chỉ có `kv_manage` đã bị thêm quyền bước trước khi sửa: **mã không tự gỡ** (không phân biệt được với quyền người vận hành tự thêm);
   đội triển khai rà và gỡ tay (ghi chú phát hành đợt 1, mục Q).

## 9. Test bắt buộc
- **State machine:**
  - mọi action hợp lệ;
  - action sai trạng thái;
  - sai quyền: thiếu quyền của action thì bị từ chối (`FORBIDDEN_ROLE`); bước tài xế mà không phải tài xế được giao thì bị từ chối dù có quyền;
  - mọi action trong state machine đều có quyền `kv_bNN_<action>`; role mặc định và chuyển quyền cũ idempotent;
  - guard: thiếu dòng, lệch mà không có lý do, qty vượt bước trước, thiếu ảnh, geofence, mã bàn giao sai.
- **Idempotency:** trùng `op_id`, trùng `event_id`.
- **Optimistic lock:** `VERSION_CONFLICT`.
- **Cách ly:** OPS3 không thấy chủ hàng khác; tài xế không thấy việc không được gán; người của hub A không thấy / thao tác được yêu cầu và chuyến của hub B (§2c).
- **SLA:** tính giờ làm việc qua đêm và qua ngày.
- **Lưu trữ file (§10):** chạy cả nhánh đĩa local và nhánh object storage (client S3 giả lập).

## 10. Lưu trữ file (ADR XK-0007)

### 10.1. Chọn nơi lưu
- Lớp chung `core/services/storage.js`, gắn vào `app.storage`.
- **Mặc định: đĩa local.** Không cần cấu hình gì.
- **Object storage:** có bản ghi Service Provider **id `file-storage`**, class **`object-storage`**, cấu hình đủ (`isConfigured()`).
  - Kết quả tra cứu được nhớ **60 giây** cho mỗi process. Thêm, sửa hay xoá bản ghi thì tối đa 60 giây sau mọi pod đổi theo.
  - Đã cấu hình mà lỗi kết nối: thao tác báo lỗi, **không** quay về đĩa local.

### 10.2. Provider `object-storage`
Dùng thư viện `minio` (API S3) cho cả 3 loại. Config (lưu mã hoá):

| Trường | Ý nghĩa | Mặc định theo `driver` |
|---|---|---|
| `driver` | `gcs` \| `s3` \| `minio` | — |
| `endPoint` | Máy chủ | `gcs`: `storage.googleapis.com`; `s3`: `s3.<region>.amazonaws.com`; `minio`: bắt buộc nhập |
| `port`, `useSSL` | | `443`, `true` |
| `region` | | `gcs`: `auto`; `s3`: bắt buộc; `minio`: `us-east-1` |
| `accessKey`, `secretKey` | `gcs`: khoá HMAC của service account; `s3`/`minio`: access key | — |
| `bucket` | Bucket đã tạo sẵn (provider **không** tự tạo bucket) | — |
| `prefix` | Tiền tố key trong bucket, vd `prod/` (để trống nếu bucket riêng) | `''` |
| `signedUrlTtl` | Thời hạn URL ký tạm (giây) | `900` |

- Nút **Test**: ghi → đọc → ký URL → xoá một object `_healthcheck/<uuid>.txt`, báo lỗi ở bước nào hỏng.
- Provider `minio` cũ (ảnh sản phẩm, ADR-0003 của Lilog) giữ nguyên.

### 10.3. Key và đường dẫn local

| Nhóm key | Nội dung | Đường dẫn khi lưu local |
|---|---|---|
| `attachments/<2>/<2>/<uuid>-<tên>.<ext>` | Ảnh, file đính kèm | `public/attachments/…` |
| `content/…` | File elFinder (chỉ khi lưu local) | `public/content/…` |
| `print-templates/<id>.<ext>` | Mẫu in tải lên | `assets/print-templates/…` |
| `tmp/imports/<tên multer>` | File Excel chờ nhập (xem trước → nhập) | `assets/tmp/imports/…` |

- Key mới có UUID để hai file trùng tên không ghi đè nhau. `<tên>` là tên gốc đã lọc còn `[a-z0-9_-]`, tối đa 60 ký tự.
- Key không được chứa `..`, `\` hay bắt đầu bằng `/`.
- `res_printable.template` vẫn lưu `assets/print-templates/<id>.<ext>` (tương thích bản ghi cũ). Mẫu đi kèm code (vd `modules/xeca-khovan/print-templates/…`) luôn đọc từ đĩa.
- Bucket GCS đặt lifecycle xoá `tmp/` sau 1 ngày. Khi lưu local, file trong `assets/tmp/imports` bị xoá ngay sau khi nhập xong.

### 10.4. Đọc file
- Route `GET /attachments/*` và `GET /content/*` đặt **trước** `express.static`:
  - lưu local: chuyển cho `express.static` như cũ;
  - object storage: nếu file còn trên đĩa local (dữ liệu cũ chưa đồng bộ) thì vẫn phục vụ từ đĩa; không thì **302 sang URL ký tạm**.
- Không cần đăng nhập (giữ hành vi hiện tại).
- Mẫu in: trước khi in, `storage.toLocalFile(key)` tải về `os.tmpdir()/xk-storage-cache/`, nhớ theo `etag` để không tải lại mỗi lần. Aspose đọc file local này.
- Tải mẫu in (`/system/res/printable/template`): stream từ storage.

### 10.5. Các chỗ ghi file

| Chỗ | Thay đổi |
|---|---|
| `POST /api/v1/upload`, `/api/v2/upload` (ảnh tài xế) | Nén như cũ rồi `storage.put` |
| `POST /system/upload` (ghi chú, thông báo, ảnh checkpoint trên web, ô chọn file) | `storage.put` **ngay trong request này**. `res.notes.write` không còn chuyển file. Sửa lỗi ảnh checkpoint trên web bị 404 |
| Ảnh qua bot Telegram | `storage.put` thay `mv_to_public` |
| Lưu mẫu in | `storage.put('print-templates/<id>.<ext>')`, ghi xong mới trả kết quả |
| Nhập Excel 2 bước | Xem trước: `storage.put('tmp/imports/…')`. Nhập: `storage.toLocalFile`, xong thì xoá |
| elFinder (`/system/elconnector`, `/system/fileman*`) | Khi dùng object storage: trả 409 "Trình quản lý file tắt khi lưu trữ ngoài" |
| `file-input` (ảnh đại diện) | Luôn tải thẳng lên `/system/upload?type=image`, không mở elFinder |

Mọi thao tác ghi đều chờ ghi xong mới ghi DB hoặc trả kết quả.

### 10.6. URL ảnh trong sự kiện gửi Lilog
- Khi tạo bản ghi outbox, `photos[].url` tương đối được ghép thành `{xeca-khovan.public_url}{url}`. URL đã đầy đủ (`http://`, `https://`) giữ nguyên.
- Setting chưa đặt (`-` hoặc rỗng): giữ URL tương đối và ghi log cảnh báo một lần mỗi process.

### 10.7. Đồng bộ dữ liệu cũ
`node scripts/xk/storage-sync.js [--dryrun]`:
- đẩy `public/attachments`, `public/content`, `assets/print-templates` lên provider `file-storage`;
- bỏ qua object đã có cùng kích thước; chạy lại nhiều lần an toàn;
- in số file đẩy, bỏ qua, lỗi.


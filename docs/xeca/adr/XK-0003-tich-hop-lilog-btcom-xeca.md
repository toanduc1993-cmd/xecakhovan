# ADR XK-0003 — Tích hợp Lilog BTCOM ↔ XECA Kho vận

- **Trạng thái:** Proposed (chờ Arch Lead duyệt)
- **Ngày:** 2026-09-28
- **Người duyệt:** Arch Lead

## Bối cảnh

Theo XK-0002, BTCOM chỉ tạo yêu cầu xuất kho/vận chuyển trên Lilog BTCOM. XECA thực thi toàn bộ phần còn lại và báo trạng thái về. Hai hệ thống thuộc hai đơn vị vận hành khác nhau, và không được đọc DB của nhau (Hard rule 1).

## Quyết định

Chỉ dùng hai trong ba pattern cho phép: **REST API** (đồng bộ) + **Message Queue** (Bull, bất đồng bộ, có retry).

### Chiều vào: Lilog BTCOM → XECA

- **Kênh:** `POST /api/v2/kv.request/ingest` (RPC chuẩn của Lilog), xác thực JWT bằng tài khoản dịch vụ `svc-lilog-btcom` có quyền `kv_integration`.
- **Payload:** theo envelope chuẩn, `event_type` ∈ {`transport_request.created`, `transport_request.updated`, `transport_request.cancelled`}. `payload` chứa:
  - `source_id` (id vận đơn Lilog), `source_code`, `inventory_id`, `inventory_code`;
  - `leg` (1 = HN → Kho SN, 2 = Kho SN → bưu điện);
  - `owner`, `pickup`, `drop`, `requested_date`;
  - `lines[]`: `source_line_id`, mã, tên, đơn vị, số lượng, khối lượng; chặng 2 có thêm lô và hạn dùng.
- **Idempotency:**
  - Mỗi sự kiện chỉ được xử lý một lần theo `event_id`, lưu vào bảng `kv_inbox`.
  - Bản ghi yêu cầu vận chuyển là duy nhất theo cặp `(source_system, source_id)`.
  - Nếu bản cập nhật tới sau khi yêu cầu đã qua bước khoá sửa, XECA từ chối bằng `409` kèm trạng thái hiện tại.
- **Kiểm tra dữ liệu:** payload được kiểm bằng schema ajv trước khi vào tầng nghiệp vụ.

### Chiều ra: XECA → Lilog BTCOM

- **Transactional outbox:** mỗi lần chuyển trạng thái, XECA ghi một dòng vào `kv_outbox` **trong cùng transaction** với thay đổi trạng thái. Worker Bull (queue `kv-outbox`) đọc outbox và gửi sang Lilog BTCOM qua **Service Provider** `xeca-lilog-btcom` (`modules/xeca-khovan/providers/lilog-btcom.js`). Cấu hình (`mode`, `url`, `token`, `timeoutMs`) lưu **mã hoá** trong `sys_service_provider`, sửa ở System → Service Providers, **không đặt trong `config/`**. Setting `xeca-khovan.lilog.provider` chọn bản ghi provider nào được dùng. Nếu chưa có bản ghi thì báo lỗi `PROVIDER_NOT_CONFIGURED` rồi retry và vào DLQ, không bao giờ âm thầm coi là đã gửi.
- **Sự kiện gửi đi**, theo envelope chuẩn với `source` = `xeca-khovan`:

  | Sự kiện | Bước |
  |---|---|
  | `transport_request.accepted` | b3, b15 |
  | `transport_request.rejected` | b3, b15 |
  | `transport_request.picked_up` | b7, kèm số thực nhận theo dòng |
  | `transport_request.handed_over` | b9 |
  | `transport_request.stocked_in` | b12, kèm số thực nhập, lô, hạn dùng, chênh lệch theo dòng |
  | `transport_request.shipped` | b17 |
  | `transport_request.delivered` | b18, kèm số thực giao, tên người nhận |
  | `transport_request.completed` | b19, kèm URL ảnh |
  | `transport_request.returned` | b18 ngoại lệ |
  | `lot_change.proposed` | đề xuất đổi lô |
  | `transport_request.driver_accepted` / `driver_released` | b6 chặng 1, khi bật thiết lập (YCBS-03 Gói H) |

- **Retry:** backoff luỹ thừa bắt đầu 60 giây, tối đa 10 lần. Hết lượt thì dòng outbox chuyển sang trạng thái `dead` (DLQ), phát cảnh báo lên nhóm Telegram vận hành và hiện trên màn theo dõi. Có thao tác gửi lại thủ công.
- **Thứ tự:** các sự kiện của cùng một yêu cầu gửi tuần tự theo `seq`. Phía Lilog phải idempotent theo `event_id`.

### Đối soát

Job hằng ngày so trạng thái cuối của yêu cầu phía XECA với trạng thái phiếu kho/vận đơn phía Lilog BTCOM (qua API đọc của Lilog). Lệch thì cảnh báo.

## Phương án bị loại

- **Webhook trực tiếp không qua outbox.** Bị loại vì sự kiện có thể mất khi Lilog gián đoạn đúng lúc commit.
- **Kafka dùng chung với XECA cũ.** Bị loại vì thêm hạ tầng. Lilog đã có Bull/Redis, và Kafka không phải hạ tầng của Lilog BTCOM.
- **Đọc DB lẫn nhau.** Bị loại vì vi phạm Hard rule 1.

## Hệ quả

- Hợp đồng API version hoá bằng `version: v1` trong envelope. Thêm field thì không breaking; đổi hoặc xoá field phải lên `v2` và giữ song song 2 sprint.
- Phía Lilog BTCOM phải bổ sung: provider `xeca` trong `modules/transport/providers`, endpoint nhận sự kiện có idempotency theo `event_id`, và handler gọi `ship`/`receive`/`hold`/`release`. Đây là spec riêng giao cho đội Lilog.
- Trong lúc chờ phía Lilog, bản ghi provider mặc định (tạo khi cài module) để `mode = 'log'`: chỉ ghi log, không gửi đi. Khi Lilog sẵn sàng thì đổi sang `mode = 'http'` và nhập url/token trên UI. Đổi secret không cần redeploy.

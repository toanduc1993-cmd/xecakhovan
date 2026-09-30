# ADR XK-0004 — Mô hình yêu cầu vận chuyển và state machine trong module `xeca-khovan`

- **Trạng thái:** Proposed (chờ Arch Lead duyệt)
- **Ngày:** 2026-09-28
- **Người duyệt:** Arch Lead

## Bối cảnh

Luồng 20 bước cần những thứ `tp.order` của Lilog không có:
- trạng thái chi tiết: 13 trạng thái cho chặng 1, 7 trạng thái cho chặng 2;
- mốc ghi nhận theo bước: người thực hiện, thiết bị, toạ độ, thời điểm thiết bị và thời điểm máy chủ, cờ đồng bộ trễ;
- số thực tế theo dòng, kèm lý do và ảnh;
- bàn giao hai bên bằng mã 6 số;
- xác nhận của thủ kho BTCOM.

`tp.order` còn gắn chặt với module sale (`sale.liability`, `sale.tp.order`), và 7 trạng thái của nó đang được sale, worker và app dùng.

## Quyết định

Tạo các thực thể mới trong module `xeca-khovan`. Tên bảng dùng `snake_case`; PK là UUID. `tp.order` và `tp.trip` không được dùng cho luồng này. Chỉ dùng lại danh mục của transport: tài xế (`tp.driver`) và xe (`tp.vehicle`).

| Model | Bảng | Vai trò |
|---|---|---|
| `kv.request` | `kv_request` | Yêu cầu vận chuyển (bản sao của phiếu kho + vận đơn Lilog BTCOM), 1 bản ghi cho mỗi chặng. Có `leg`, `status`, `version` (optimistic lock), các khoá nguồn |
| `kv.request.line` | `kv_request_line` | Dòng hàng chỉ đọc từ nguồn: mã, tên, đơn vị, số lượng yêu cầu, khối lượng; chặng 2 có thêm lô và hạn dùng |
| `kv.checkpoint` | `kv_checkpoint` | Mốc ghi nhận theo bước (b3…b20). Ghi: người thực hiện, `client_time`, `server_time`, `late_sync`, toạ độ, thiết bị, ảnh, ghi chú, cách xác nhận (PIN/OTP/chữ ký). Chỉ thêm, không sửa |
| `kv.checkpoint.line` | `kv_checkpoint_line` | Số thực tế theo dòng tại mốc, lý do chênh lệch, lô/hạn dùng ghi nhận (b12) |
| `kv.trip` | `kv_trip` | Chuyến giao bưu điện (b16): tài xế, xe, ngày; gom nhiều yêu cầu chặng 2 |
| `kv.handover` | `kv_handover` | Phiên bàn giao hai bên (b8→9, b11→12): mã 6 số, bên giao, bên nhận, trạng thái |
| `kv.outbox` | `kv_outbox` | Sự kiện chờ gửi về Lilog BTCOM (XK-0003) |
| `kv.inbox` | `kv_inbox` | `event_id` đã nhận từ Lilog BTCOM (idempotency) |

### State machine

Chỉ định nghĩa ở **một nơi**: `modules/xeca-khovan/lib/state-machine.js`. Mọi thay đổi `status` đi qua `transition(request, action, ctx)`. Hàm này làm các việc sau:
1. Kiểm tra trạng thái hiện tại cho phép `action`, và người gọi có đúng vai trò.
2. Kiểm tra điều kiện của bước: đủ dòng, ảnh, lý do, geofence…
3. Trong **một transaction**: cập nhật `status` + `version` với điều kiện `version` khớp; ghi `kv.checkpoint`; ghi `kv.outbox`.
4. Nếu `version` lệch thì từ chối, client tải lại và thử lại. Nhờ vậy thao tác đồng bộ trễ của app được kiểm tra điều kiện tại thời điểm máy chủ nhận.

Không có đường nào khác để sửa `status`: model chặn `status` trong `write()`, và không cho phép `UPDATE` trực tiếp.

**Chặng 1** (theo URD mục 5.1, vai trò đã sửa: tài xế XECA thay “tài xế nội bộ BTCOM”):

```
created → waiting_confirm → confirmed ─┬→ scheduled → hn_assigned → hn_accepted → picked_up
                            ↘ rejected   └ (b3 đổi tài xế)                          ↓
picked_up → awaiting_handover → handed_over → in_transit → awaiting_stock_in → stocked_in → closed
                        ↘ handover_rejected (trả về, tách dòng)
```

**Chặng 2** (theo URD mục 5.2):

```
created → waiting_confirm → confirmed(picking) → assigned → shipped → delivered → completed → archived
                   ↘ rejected                                     ↘ returned (trả về kho)
```

Tất cả trạng thái trước bước khoá sửa đều có thể sang `cancelled`, khi nhận `transport_request.cancelled` từ nguồn. Bước khoá sửa là b7 cho chặng 1 và b17 cho chặng 2.

## Phương án bị loại

- **Mở rộng `tp.order` thêm trạng thái.** Bị loại vì sale, worker, shipperapp và các báo cáo đều đọc 7 trạng thái hiện có. Thêm trạng thái sẽ làm hỏng những nơi đó, và `tp.order` còn gắn cứng với module sale.
- **Lưu mốc vào `res.notes` hoặc JSON trên `kv.request`.** Bị loại vì không truy vấn được cho SLA và bảng kê đối soát.

## Hệ quả

- Web vận hành và app tài xế làm màn hình mới trên `kv.*`. Không dùng lại màn vận đơn hay chuyến của transport.
- Bảng kê đối soát (kg nhận tại bến, kg nhập, kg giao, lượt) đọc từ `kv_checkpoint_line` qua materialized view. Không đọc bảng nghiệp vụ trực tiếp.
- Test bắt buộc:
  - mọi chuyển trạng thái hợp lệ và không hợp lệ;
  - xung đột `version`;
  - cách ly theo chủ hàng: người dùng không thuộc `wh.storer.user` của chủ hàng thì không thấy yêu cầu;
  - cách ly theo tài xế: tài xế chỉ thấy việc được gán.

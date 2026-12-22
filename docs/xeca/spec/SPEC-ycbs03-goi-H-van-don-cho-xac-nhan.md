# Đặc tả YCBS-03 – Gói H: Vận đơn chờ đối tác xác nhận (YC3-01)

> **Cập nhật 22/12/2026 — bản "luồng đúng tròn":** bước 4.3 đã đổi — XECA nhận và giữ báo xuất kho từ khi đối tác xác nhận, không chờ tới bước 6; Lilog tự báo khi phiếu xuất đủ. Xem [SPEC-ycbs03-luong-tron-chang-1.md](SPEC-ycbs03-luong-tron-chang-1.md); chỗ nào khác thì theo tài liệu đó.

| Mục | Nội dung |
|---|---|
| Căn cứ | XECA-KV-YCBS-03-XK01 phiên bản 1.2, mục 4 |
| Kho mã | `integ-XECA` (phần chính), `xecakhovan` (nhắc đơn bị từ chối) — nhánh `feature/ycbs03-goi-h-cho-xac-nhan` ở cả hai kho, tách từ `dot-1/ycbs03` |
| Phát hành | Đợt 1 cùng Gói A, J. Gói `integ-xeca` vẫn là **2.0.0** (chưa phát hành) — thêm mục Gói H vào CHANGELOG v2.0.0 |
| Trạng thái | Đã duyệt 01/12/2026 (mục 8) |

Mục tiêu (tài liệu yêu cầu mục 4): vận hành và báo cáo không coi một đơn là đang vận chuyển khi đối tác chưa nhận; thủ kho không xuất
được hàng cho đơn đối tác chưa nhận.

## 1. Kiểm chứng hiện trạng

| Tài liệu ghi | Kết quả | Bằng chứng |
|---|---|---|
| Gói lưu trạng thái phía XECA của từng vận đơn ở `xeca_link.xeca_status` | **Đúng** | `lib/handlers.js` `handleEvent` cập nhật `xeca_status = payload.status` sau mỗi sự kiện; `lib/push.js` ghi theo phản hồi khi gửi (`waiting_confirm` khi tạo / gửi lại, `cancelled` khi huỷ) |
| Gói đã nhận `accepted`, `rejected` | **Đúng, nhưng chỉ ghi lịch sử** | `Handler.accepted()` chỉ ghi lịch sử vận đơn; `rejected()` ghi lịch sử + thông báo người phụ trách kho nguồn. Không lưu thời điểm, lý do vào `xeca_link` |
| Màn "Vận đơn gửi XECA" hiện mã trạng thái thô, không có danh sách riêng | **Đúng** | `views/links.pug` cột "Trạng thái XECA" in `{{r.xeca_status}}`; bộ lọc chỉ có Tất cả / Đang lỗi gửi / Chặng 1 / Chặng 2 |
| "Xuất kho XECA" chưa kiểm đối tác đã xác nhận | **Đúng** | `lib/ship-out.js` `loadLink` chỉ kiểm đã gửi XECA và chặng 1; nút hiện khi `leg === 1 && xeca_request_id` |
| "In tờ khai" | **Chưa kiểm xác nhận** | `models/xeca.link.js` `print_tokhai` chỉ kiểm đã "Xuất kho XECA" (`shipped_report_no > 0`) — gián tiếp bị chặn khi chặn xuất kho, nhưng chưa có kiểm tra riêng |
| XECA gửi lý do khi từ chối | **Đúng** | `xecakhovan` `lib/state-machine.js`: hành động `reject` (b3, b15) bắt buộc lý do (`requireReason`); `lib/transition.js` đưa `reason` của điểm kiểm vào dữ liệu sự kiện |
| Đơn bị từ chối gửi lại / huỷ được | **Đúng (phía XECA)** | `rejected` không nằm trong `LOCKED_FROM`; `ingest.js` nhận `updated` (về "Chờ đối tác xác nhận") và `cancelled`. Kiểm thử tích hợp `it_flow.js` "should reopen rejected requests on update and cancel from source before lock" |
| Hàm huỷ vận đơn có sẵn của Lilog | **Có, nhưng chỉ từ Nháp** | `tp.order.cancel(id)` = `_update_status(DRAFT → CANCELLED)`. Vận đơn bị từ chối đang "Sẵn sàng" → phải `reset_status(id)` (Sẵn sàng → Nháp) trước. Cả hai là hàm có sẵn của Lilog |
| Lô giữ ở chặng 2 được nhả khi huỷ | **Không tự nhả** | Chặng 2 giữ lô bằng `wh.inventory.hold` (`lib/create-request.js` `holdAndReady`). Huỷ vận đơn không đụng phiếu kho; nhả bằng hàm có sẵn `wh.inventory.release(lines)` |
| "Sửa và gửi lại" giữ lô | **Làm được** | `reset_status` không đổi dòng phiếu đã giữ; `continue_request` ("Thử lại") chỉ giữ dòng còn ở trạng thái Mới rồi `ready()` → `push.js` gửi `updated` |
| Màn "Hàng đang đi đường" | **Chưa có trong gói** | `views/` chỉ có `request-new`, `links`, `hubs`, `lot-proposals`. Màn này thuộc đợt 2 (tài liệu yêu cầu mục 14) — ghi quy tắc ở mục 3.6 để gói đó áp dụng |
| Số đếm khác trong mục XECA | **Không có** | Không có số đếm / huy hiệu nào tính theo trạng thái vận đơn XECA |
| `lib/reminders.js` (nhắc đơn bị từ chối) | **Không hợp** | `reminders.js` chỉ nhắc tài xế chưa xem việc (5 / 15 phút). Nhắc theo ngày làm việc, gửi nhóm Telegram chủ hàng, chống gửi lặp đã có ở `lib/sla.js` + bảng `kv_alert` (câu hỏi 5) |

**Kết luận:** làm **trọn trong gói `integ-XECA`** dựa trên `xeca_link`, **không thêm trạng thái vào mô-đun Vận chuyển**, không sửa ngoài
gói: mọi thay đổi vận đơn / phiếu kho đi qua hàm có sẵn của Lilog (`reset_status`, `cancel`, `ready`, `wh.inventory.release`,
`wh.inventory.cancel`). Bảng của gói (`xeca_link`) thêm cột qua migration trong `migrations/` của gói.

## 2. Phân loại vận đơn theo `xeca_status`

Thẻ trên màn hình tính từ `xeca_status` (có sẵn cho cả dữ liệu cũ — không cần vá dữ liệu):

| Thẻ | `xeca_status` |
|---|---|
| Chờ đối tác xác nhận | `waiting_confirm` |
| Đối tác từ chối | `rejected` |
| Đã xác nhận (**mặc định**) | `confirmed` và mọi trạng thái sau (`scheduled` … `archived`) |
| Chưa gửi / đã huỷ (câu hỏi 1) | rỗng (chưa gửi được, đang nháp, lỗi gửi), `cancelled`; **và mọi vận đơn Lilog đã huỷ** (`tp_order.status = 99`) |

Vận đơn Lilog đã huỷ luôn ở thẻ cuối, kể cả khi XECA chưa nhận được sự kiện huỷ (đang gửi lại, `xeca_status` vẫn `rejected` /
`waiting_confirm`) — phát hiện khi chạy thử hai chiều ngày 01/12/2026: nếu tính theo `xeca_status` thì vận đơn đã huỷ vẫn nằm trong thẻ
"Đối tác từ chối" cho tới khi XECA trả lời.

Tên trạng thái tiếng Việt: bảng tên giống `STATUS_TEXT_TPL` của XECA (`xecakhovan/modules/xeca-khovan/lib/state-machine.js`), chép vào
gói (gói không `require` ra ngoài); `{p}` điền tên đối tác của kho trung chuyển (`xeca_hub`), không có thì "đối tác". Kiểm thử so khoá
hai bảng để không lệch.

## 3. Thiết kế phía `integ-XECA`

### 3.1. Bảng `xeca_link` (migration của gói)

`migrations/<thời điểm ms>_integ-xeca-ycbs03-goi-h.js` — chỉ DDL, chạy lại nhiều lần không lỗi:
```sql
ALTER TABLE xeca_link ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;
ALTER TABLE xeca_link ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;
ALTER TABLE xeca_link ADD COLUMN IF NOT EXISTS reject_reason TEXT;
CREATE INDEX IF NOT EXISTS xeca_link_xeca_status_idx ON xeca_link (xeca_status);
```
Model `xeca.link` khai thêm ba cột. Dữ liệu cũ để trống (không vá).

### 3.2. Ghi khi nhận sự kiện (`lib/handlers.js`)

- `accepted`: `accepted_at = occurred_at` của sự kiện (thiếu thì giờ nhận).
- `rejected`: `rejected_at = occurred_at`, `reject_reason = payload.reason`. **Không xoá** khi gửi lại (câu hỏi 4).
- Ghi trong cùng lệnh cập nhật `xeca_link` cuối `handleEvent` (bảng của gói). Giữ nguyên ghi lịch sử vận đơn và thông báo như hiện nay.

### 3.3. Màn "Vận đơn gửi XECA" (`views/links.pug`, `models/xeca.link.js`)

- Bốn thẻ ở mục 2, mỗi thẻ kèm số đếm (một truy vấn đếm theo nhóm, cùng điều kiện với danh sách). Mặc định mở "Đã xác nhận".
  Ghi nhận: danh sách hiện nay dùng `search` mặc định, **không lọc theo chủ hàng** của người dùng (chỉ các nút thao tác kiểm
  `wh.storer.user.has_access`). Gói H giữ nguyên phạm vi này; muốn lọc theo chủ hàng thì xem câu hỏi 8. Bộ lọc chặng / đang lỗi gửi giữ nguyên, áp trong thẻ đang chọn.
- Cột "Trạng thái XECA" hiện tên tiếng Việt; thẻ "Đối tác từ chối" có cột lý do và thời điểm từ chối. Đơn đã gửi lại sau khi bị từ chối
  (đang ở thẻ "Chờ") hiện thêm dòng nhỏ "Lần trước bị từ chối: <lý do>".
- Hàm mới của model: `tab_counts()` (số đếm từng thẻ); `search` dùng điều kiện theo `xeca_status` như mục 2.

### 3.4. Chặn "Xuất kho XECA" và "In tờ khai"

- `lib/ship-out.js` `loadLink` (dùng chung cho xuất kho, nhập lại phần chênh, gửi lại lô): thêm kiểm `xeca_status` thuộc nhóm "Đã xác nhận".
  Sai → lỗi `NOT_CONFIRMED` "Đối tác chưa xác nhận" (đơn bị từ chối: "Đối tác đã từ chối: <lý do>"). Kiểm **trước** mọi tác động lên
  phiếu kho, nên tồn kho không đổi (tiêu chí 4).
- `print_tokhai`: cùng kiểm tra, trước khi gọi XECA.
- Màn hình: nút "Xuất kho XECA" / "In tờ khai" chỉ hiện khi đã xác nhận; máy chủ vẫn kiểm (gọi thẳng hàm cũng bị chặn).

### 3.5. Đơn bị từ chối: "Huỷ" và "Sửa và gửi lại"

Hai nút trên dòng ở thẻ "Đối tác từ chối" (quyền tạo yêu cầu XECA, `integ_xeca_create` — câu hỏi 7):

- **Huỷ** (`xeca.link.cancel_rejected(tp_order, reason)`), chỉ khi `xeca_status = 'rejected'`:
  1. `tp.order.reset_status` (Sẵn sàng → Nháp) rồi `tp.order.cancel` — hàm có sẵn; `push.js` gửi `transport_request.cancelled`, XECA
     huỷ yêu cầu.
  2. Chặng 2: nhả các dòng đang giữ của phiếu bằng `wh.inventory.release` → lô dùng lại được cho lệnh khác (tiêu chí 5).
  3. Phiếu kho: câu hỏi 2.
  4. Ghi lịch sử vận đơn "XECA: huỷ vận đơn bị đối tác từ chối" (người huỷ, lý do).
  Các bước của Lilog tự commit riêng; mỗi bước bỏ qua nếu đã làm (bấm lại sau khi lỗi giữa chừng thì làm tiếp được).
- **Sửa và gửi lại** (`xeca.link.reopen_rejected(tp_order)`), chỉ khi `xeca_status = 'rejected'`: `tp.order.reset_status` (Sẵn sàng →
  Nháp), **giữ lô**, mở form vận đơn của Lilog để sửa. Sửa xong bấm "Thử lại" (có sẵn — `continue_request`: giữ dòng còn thiếu, chuyển
  Sẵn sàng) → `push.js` gửi `transport_request.updated` → XECA đưa đơn về "Chờ đối tác xác nhận" → đơn sang thẻ "Chờ". Câu hỏi 3.

### 3.6. Số đếm và màn hình khác trong mục XECA

- Hiện không có số đếm nào khác. Quy tắc chung đặt ở một hàm của gói (`lib/link-status.js`: nhóm trạng thái, tên tiếng Việt,
  `isConfirmed`) để màn "Hàng đang đi đường" (đợt 2) và các báo cáo sau dùng lại: **không tính** đơn chờ xác nhận và đơn bị từ chối.

### 3.7. Phiên bản, tài liệu

- `package.json` giữ **2.0.0**; CHANGELOG mục v2.0.0 thêm Gói H: migration mới, hai hàm mới, chặn xuất kho / in tờ khai khi chưa xác nhận.
- `HDSD_Lilog_BTCOM_Module_XECA.md`: thêm phần thẻ trạng thái, Huỷ / Sửa và gửi lại.

## 4. Thiết kế phía `xecakhovan`

1. **Sự kiện `rejected` có lý do:** đã đúng (mục 1). Thêm kiểm thử đơn vị: dữ liệu sự kiện của hành động `reject` (chặng 1 và 2) có `reason`.
2. **Nhắc đơn bị từ chối:** thêm quy tắc vào `lib/sla.js` (câu hỏi 5):
   ```
   {id: 'rejected_daily', ..., applies: r => r.status === S.REJECTED, targets: ['btcom'],
    text: 'Đơn bị đối tác từ chối quá 02 ngày làm việc chưa được huỷ hoặc gửi lại — BTCOM xử lý trên Lilog'}
   ```
   Đủ 02 ngày làm việc kể từ lúc từ chối (`meta.status_at`) thì nhắc, sau đó mỗi ngày làm việc một lần trong giờ làm việc
   (07:00–19:00, trừ ngày lễ — `lib/calendar.js`). Mở rộng `evaluate()` cho quy tắc "hằng ngày sau một hạn" (hiện quy tắc hằng ngày
   không có hạn). Thêm `S.REJECTED` vào `SLA_STATUSES`. Chống gửi lặp bằng `kv_alert` (mốc = ngày). Đơn được gửi lại (về "Chờ") hoặc
   huỷ thì không còn ở `rejected` → tự dừng nhắc.
3. Không đổi bảng, không đổi trạng thái, không đổi dữ liệu trao đổi.

## 5. Tệp sẽ sửa

| Kho | Tệp |
|---|---|
| `integ-XECA` | `migrations/<ms>_integ-xeca-ycbs03-goi-h.js` (mới), `models/xeca.link.js`, `lib/handlers.js`, `lib/ship-out.js`, `lib/link-status.js` (mới), `lib/cancel-rejected.js` (mới — Huỷ / Sửa và gửi lại), `views/links.pug`, `CHANGELOG.md`, kiểm thử `test/test_link_status.js` (mới), `test/test_handlers.js`, `test/test_ship_out.js`, `test/test_cancel_rejected.js` (mới) |
| `xecakhovan` | `modules/xeca-khovan/lib/sla.js`, `test/test_sla.js` (hoặc tệp kiểm thử SLA hiện có), `test/test_state_machine.js`; `docs/xeca/HDSD_Lilog_BTCOM_Module_XECA.md`; đặc tả này |

## 6. Kiểm thử và tiêu chí nghiệm thu

Kiểm thử `node:test` ở cả hai kho; chạy hai chiều trên bộ giả lập Lilog (`scripts/lilog-sim.sh`, DB `*_test`):

| Tiêu chí (mục 4.5) | Cách chứng minh |
|---|---|
| 1. Tạo đơn xong: ở thẻ "Chờ", không có ở thẻ mặc định | Giả lập: tạo lệnh chặng 1 và 2 → `tab_counts`, danh sách từng thẻ; ảnh màn hình |
| 2. Đối tác xác nhận trên XECA: trong 60 giây sang "Đã xác nhận" | Giả lập: xác nhận trên web XECA, đo thời điểm `accepted_at` / `updated_at` so với thời điểm bấm |
| 3. Đối tác từ chối: sang "Đối tác từ chối", hiện lý do | Giả lập: từ chối kèm lý do; `reject_reason`, màn hình |
| 4. "Xuất kho XECA" cho đơn chưa xác nhận: bị chặn, tồn kho không đổi | Kiểm thử đơn vị `ship-out` + giả lập: số tồn trước / sau bằng nhau |
| 5. Huỷ đơn chặng 2 bị từ chối: lô được nhả, lệnh khác giữ được lô đó | Giả lập: huỷ → dòng phiếu hết giữ; tạo lệnh khác cùng lô → giữ được; XECA nhận `cancelled` |

Thêm: "Sửa và gửi lại" giữ lô và đưa đơn về thẻ "Chờ"; nhắc Telegram sau 02 ngày làm việc (kiểm thử `sla.evaluate` theo lịch).

## 7. Câu hỏi cần quyết định

1. **Thẻ thứ tư "Chưa gửi / đã huỷ":** tài liệu chỉ nêu ba thẻ; vận đơn nháp, lỗi gửi và đã huỷ không thuộc thẻ nào. Đề xuất thêm thẻ thứ tư
   (không tính vào ba thẻ chính). Hay gộp vào "Tất cả" qua bộ lọc hiện có?
2. **Huỷ thì phiếu kho xử lý thế nào:** đề xuất
   - chặng 1 và chặng 2 tạo bằng "Tạo yêu cầu XECA" (phiếu do gói tạo riêng cho lệnh): huỷ cả phiếu kho bằng `wh.inventory.cancel`;
   - chặng 2 tạo từ phiếu xuất kho có sẵn (b14): chỉ nhả lô, **giữ** phiếu xuất kho (đơn của khách vẫn còn, tạo lệnh giao khác được).
3. **"Sửa và gửi lại":** đề xuất về Nháp + mở form vận đơn của Lilog, sửa xong bấm "Thử lại". Có cần thêm nút "Gửi lại không sửa"
   (khi đối tác từ chối nhầm hoặc đã thoả thuận lại qua điện thoại)?
4. **Lý do từ chối lần trước:** giữ và hiện "Lần trước bị từ chối: …" khi đơn đã gửi lại — đồng ý?
5. **Nơi đặt nhắc 02 ngày làm việc:** `lib/sla.js` (có sẵn giờ làm việc, ngày lễ, nhóm Telegram chủ hàng, chống gửi lặp) thay cho
   `lib/reminders.js` như tài liệu ghi — đồng ý? Chỉ gửi nhóm BTCOM (chủ hàng) như tài liệu, hay thêm nhóm XECA?
6. **Báo ngay khi bị từ chối:** hiện phía Lilog đã thông báo người phụ trách kho nguồn; nhóm Telegram BTCOM **không** nhận tin lúc từ chối
   (chỉ nhận nhắc sau 02 ngày). Có cần báo nhóm BTCOM ngay khi từ chối không?
7. **Quyền cho "Huỷ" / "Sửa và gửi lại":** đề xuất quyền tạo yêu cầu XECA (`integ_xeca_create`), cộng kiểm chủ hàng
   (`wh.storer.user.has_access`, như các nút hiện có) và quyền đổi trạng thái vận đơn của Lilog (hàm `reset_status` / `cancel` tự kiểm).
   Hay chỉ quyền quản lý (`integ_xeca_manage`)?
8. **Phạm vi danh sách "Vận đơn gửi XECA":** hiện ai có quyền xem đều thấy vận đơn của mọi chủ hàng. Giữ nguyên (đề xuất — ngoài phạm vi
   Gói H), hay lọc theo chủ hàng được gán ngay trong gói này?

## 8. Quyết định đã duyệt (01/12/2026)

1. Thêm thẻ thứ tư **"Chưa gửi / đã huỷ"**, không tính vào ba thẻ chính.
2. Huỷ: phiếu do gói tạo riêng cho lệnh ("Tạo yêu cầu XECA", chặng 1 và 2) thì **huỷ cả phiếu kho**; lệnh tạo từ phiếu xuất kho có sẵn
   (b14) thì **chỉ nhả lô, giữ phiếu**.
3. "Sửa và gửi lại" theo đề xuất; thêm nút **"Gửi lại không sửa"**, bắt buộc nhập lý do, ghi lịch sử vận đơn.
4. Giữ và hiện lý do từ chối lần trước.
5. Nhắc đặt trong `lib/sla.js`; gửi nhóm Telegram của chủ hàng (BTCOM) **và** nhóm XECA.
6. **Báo ngay khi bị từ chối:** nhóm BTCOM và nhóm XECA, kèm mã vận đơn, mã yêu cầu, lý do (phía `xecakhovan`).
7. Quyền: `integ_xeca_create`, kiểm chủ hàng, các hàm của Lilog tự kiểm quyền đổi trạng thái.
8. Không lọc danh sách theo chủ hàng trong gói này — xem mục 9.

## 9. Việc để sau

- Danh sách "Vận đơn gửi XECA" lọc theo chủ hàng được gán cho người dùng (`wh.storer.user`): hiện ai có quyền xem đều thấy vận đơn của
  mọi chủ hàng (câu hỏi 8, quyết định giữ nguyên trong Gói H).
- **Sự kiện "tài xế XECA bị gỡ hoặc đổi" (`transport_request.driver_released`) chưa có thao tác nào kích hoạt** (ghi theo yêu cầu
  01/12/2026). Mã gửi và mã nhận đã có, có kiểm thử, nhưng máy trạng thái XECA hiện không có thao tác đưa đơn chặng 1 rời "Tài xế XECA
  đã nhận việc" về trước: phân công lại (`assign_hn`) chỉ làm được ở "Đã có lịch nhận"; tài xế từ chối việc (`decline_hn`) chỉ ở "Đã phân
  công tài xế XECA"; từ "Tài xế XECA đã nhận việc" chỉ có nhận hàng (`pick_up`) và báo chênh lệch khi nhận (`report_pickup_diff`). Khi nào
  thêm thao tác gỡ / đổi tài xế sau bước 6 (vd tài xế ốm, xe hỏng), sự kiện tự gửi theo `lib/driver-events.js` — cần kiểm thử đầu cuối
  lúc đó. Hiện nay muốn đổi tài xế sau bước 6 chỉ có cách Lilog sửa đơn (gửi `transport_request.updated`): XECA đưa đơn về "Chờ đối tác
  xác nhận", Lilog tự xoá thời điểm tài xế nhận việc.
- **Nút gửi lại sự kiện đã dừng (`dead`) trên XECA:** hàm `lib/outbox.js` `resendDead` có từ trước nhưng chưa nơi nào gọi; dòng `dead`
  chỉ gửi lại được bằng câu lệnh trên cơ sở dữ liệu (ghi chú phát hành H.3). Từ Gói H, lỗi 400 / 404 / 410 của Lilog làm sự kiện `dead`
  ngay, nên nhu cầu gửi lại tay có thể tăng.

## 10. Kiểm trên bộ giả lập trước khi viết mã (01/12/2026)

Môi trường: XECA `xk-app-test` (cổng 3413, DB `xeca_khovan_test`), Lilog giả lập `xk-sim-test` (cổng 3417, DB `lilog_sim_test`, gói
`integ-xeca` của nhánh này, chưa có mã Gói H), ảnh dựng từ `dot-1/ycbs03`. Thao tác bằng hàm có sẵn của Lilog (`/system/model/execute`)
và thao tác của Vận hành đối tác trên XECA (`demo.vanhanh-doitac`).

### a) Huỷ trên Lilog vận đơn mà đơn XECA đang "đối tác từ chối" — **ĐẠT, không cần sửa `xecakhovan`**

VD9 / KV2-261201-00125: đối tác từ chối (lý do "kho không đủ xe ngày này") → Lilog `xeca_status = rejected`, `last_seq = 1` →
`tp.order.reset_status` (Sẵn sàng → Nháp) → `tp.order.cancel` (Nháp → Huỷ) → `push.js` gửi `transport_request.cancelled` → XECA:
điểm kiểm `source_cancel: rejected → cancelled`, phiếu PX / tờ khai đang mở bị huỷ theo luồng có sẵn; Lilog `xeca_status = cancelled`,
không có lỗi (`last_error` trống), hộp nhận Lilog chỉ có `rejected: done`. XECA không gửi thêm sự kiện nên `seq` không đổi.

### b) "Sửa và gửi lại", "Gửi lại không sửa" với đơn đã bị từ chối — **ĐẠT, không cần sửa `xecakhovan`**

| Cách | Đơn | Kết quả |
|---|---|---|
| Gửi lại không sửa (`xeca.link.resend` có sẵn → `transport_request.updated`) | VD10 / KV2-261201-00126 | XECA `source_update: rejected → waiting_confirm`; Vận hành đối tác nhận chuông web "BTCOM sửa đơn — đối tác xác nhận lại"; đối tác xác nhận lại → sự kiện seq 1 `rejected`, seq 2 `accepted`, Lilog nhận cả hai (`done`), `last_seq = 2` |
| Sửa và gửi lại (`reset_status` → `tp.order.write` đổi ngày dự kiến + ghi chú, gửi kèm dòng hàng như form Lilog → `continue_request`) | VD12 / KV2-261201-00128 | Như trên; XECA nhận ngày mới (`requested_date` 02/12/2026); dòng phiếu đang giữ **giữ nguyên** (trạng thái 9) suốt quá trình |

Lý do: XECA đánh `seq` theo `kv_outbox` (MAX + 1); thao tác từ Lilog (`updated`, `cancelled`) không ghi `kv_outbox` nên không làm lệch.
Ghi chú: `tp.order.write` bắt buộc có `lines` (form Lilog luôn gửi) — gói không gọi hàm này, người dùng sửa trên form của Lilog.

### c) Chuỗi về Nháp → huỷ → nhả lô: trạng thái khi dừng giữa chừng, cách làm lại an toàn

Chạy từng bước riêng, sau mỗi bước ghi trạng thái vận đơn / phiếu / dòng phiếu / tồn trống ở kho trung chuyển / đơn XECA, rồi chạy lại
chính bước đó:

| Sau bước | C-1: lệnh từ phiếu xuất kho có sẵn (XK15) | C-2: lệnh chặng 2 do gói tạo phiếu (XK23) |
|---|---|---|
| 0. bị từ chối | vận đơn 20, dòng giữ (9), tồn trống 45, XECA `rejected` | như C-1 |
| 1. `reset_status` | vận đơn 1 (Nháp), lô vẫn giữ, XECA vẫn `rejected` (không có sự kiện) | như C-1 |
| 1'. chạy lại khi đã Nháp | **lỗi** "Không thể thay đổi trạng thái" | — |
| 2. `cancel` | vận đơn 99; XECA `cancelled` (≤ vài giây); **lô vẫn giữ** | như C-1 |
| 2'. chạy lại khi đã huỷ | **lỗi** "Không thể thay đổi trạng thái" | — |
| huỷ dòng phiếu khi **chưa** nhả lô | — | **lỗi** "Không thể hủy dòng ở trạng thái hiện tại", không đổi gì |
| 3. `wh.inventory.release` (dòng đang giữ) | dòng 9 → 1 (Mới), tồn trống 45 → 47; phiếu giữ nguyên, tạo lệnh khác từ phiếu được | như C-1 |
| 3'. chạy lại với cùng dòng | không lỗi, không đổi | gọi với danh sách **rỗng**: **lỗi** khoá ngoại `wh_invt_history` |
| 4. `wh.inventory.cancel` (chỉ C-2) | — | dòng 1 → 8 (Huỷ), phiếu → 30 (đã huỷ), tồn trống không đổi |
| 4'. chạy lại | — | **lỗi** "Không thể hủy dòng ở trạng thái hiện tại" |

**Kết luận cho mã (`lib/cancel-rejected.js`):**
- Thứ tự bắt buộc: (1) về Nháp → (2) huỷ vận đơn → (3) nhả dòng đang giữ → (4) (chỉ phiếu do gói tạo) huỷ dòng còn Mới / Chờ xuất.
  Nhả lô **sau** khi huỷ vận đơn: nếu nhả trước mà dừng giữa chừng, vận đơn còn "Sẵn sàng" không giữ lô, bấm "Gửi lại" sẽ gửi đơn không
  có hàng giữ.
- Mỗi bước đọc trạng thái hiện tại và **bỏ qua nếu đã xong** (hàm của Lilog báo lỗi khi chạy lại): (1) chỉ khi vận đơn 20; (2) chỉ khi 1;
  (3) chỉ khi còn dòng trạng thái 9, không gọi với danh sách rỗng; (4) chỉ các dòng 1 / 11.
- Dừng giữa chừng (lỗi mạng, quyền, máy chủ khởi động lại): mỗi hàm của Lilog tự commit, nên trạng thái luôn là một trong các dòng bảng trên.
  Bấm lại "Huỷ" chạy tiếp từ bước còn thiếu. Vận đơn đã huỷ mà còn dòng giữ (dừng sau bước 2) hiện ở thẻ "Chưa gửi / đã huỷ" với cảnh báo
  "Còn giữ lô — bấm Huỷ để nhả" và nút "Huỷ" (tiếp tục bước 3–4). Khoá theo vận đơn (`pg_try_advisory_lock`) để hai lần bấm cùng lúc không
  chạy chồng.
- Dừng sau bước 1 (vận đơn Nháp, XECA vẫn `rejected`): vẫn ở thẻ "Đối tác từ chối", bấm "Huỷ" làm tiếp; hoặc người dùng sửa rồi "Thử lại"
  (= "Sửa và gửi lại").

### Phạm vi `xecakhovan` sau kiểm tra

a và b không cần sửa `xecakhovan`. Phần `xecakhovan` của Gói H chỉ còn quyết định 5 và 6:
- tin Telegram khi đối tác từ chối gửi thêm nhóm BTCOM, kèm mã vận đơn Lilog (`source_code`), mã yêu cầu, lý do (`lib/notifier.js`,
  `lib/transition.js` đưa `reason`, `source_code` vào dữ liệu thông báo);
- quy tắc nhắc `rejected_daily` trong `lib/sla.js` (BTCOM + XECA), tin nhắc cũng kèm mã vận đơn Lilog và lý do (`worker.js` `runSla`).

### Điều chỉnh thiết kế theo quyết định

- "Gửi lại không sửa" (`xeca.link.resend_rejected(tp_order, reason)`): bắt buộc lý do; ghi lịch sử vận đơn "XECA: gửi lại không sửa sau khi
  đối tác từ chối" (người, lý do); xếp gửi như "Gửi lại" có sẵn (`transport_request.updated`), **kèm `reason`** trong dữ liệu sự kiện —
  XECA đã đọc `payload.reason` cho điểm kiểm `source_update` (`ingest.js`), nên đối tác thấy lý do gửi lại. Không đổi lược đồ.

## 11. Quyết định 01/12/2026 lần 2 — bước 4.3 (phương án A) và hai lỗi có sẵn

### 11.1. Vấn đề

Bước bấm thử 4.3: thủ kho kho tổng bấm "Xuất kho XECA" ngay khi đối tác xác nhận (bước 3). Lilog trừ tồn, nhưng XECA chỉ nhận báo xuất
kho khi tài xế XECA đã nhận việc (bước 6, trạng thái `hn_accepted` — `lib/ingest.js` `handleStockShipped`) nên trả `LOCKED`. Bước 4–6
không gửi sự kiện nào sang Lilog, nên Lilog không biết lúc nào được xuất kho.

### 11.2. Phía `xecakhovan`

- Sự kiện mới (`lib/driver-events.js`, gắn vào `lib/transition.js` — vẫn trong giao dịch chuyển trạng thái, ghi `kv_outbox`, lấy `seq`):

  | Sự kiện | Khi | Dữ liệu |
  |---|---|---|
  | `transport_request.driver_accepted` | chặng 1 vào `hn_accepted` (accept_hn, b6) | envelope chuẩn: `status = hn_accepted`, `step = 6`, `actor` = tài xế XECA, `occurred_at` |
  | `transport_request.driver_released` | chặng 1 rời `hn_accepted` về `waiting_confirm` / `confirmed` / `scheduled` / `hn_assigned` mà không qua b7 | envelope chuẩn, `reason` nếu có |

  Hiện máy trạng thái không có thao tác nào đưa đơn rời `hn_accepted` về trước (phân công lại ở b5 chỉ làm được trước b6; từ chối nhận
  việc chỉ ở `hn_assigned`). Quy tắc `driver_released` viết chung để thao tác thêm sau này tự gửi. Lilog sửa đơn / huỷ đơn thì Lilog tự
  xoá thời điểm tài xế nhận việc (11.3).
- Thiết lập `xeca-khovan.lilog.driver_events`, mặc định `false`. Tắt thì không gửi gì mới (như trước).
- Lệnh gửi bù `modules/xeca-khovan/scripts/ycbs03-send-driver-accepted.js` (chạy thử mặc định, `--apply` để ghi, `--yes` trên môi trường
  chính thức, từ chối ghi khi thiết lập đang tắt): đơn chặng 1 đang `hn_accepted`, chưa nhận báo xuất kho, chưa có sự kiện
  `driver_accepted` → thêm một sự kiện vào `kv_outbox` dựng từ điểm kiểm accept_hn gần nhất. Không đổi trạng thái. Chạy lại không gửi trùng.
- **Lỗi có sẵn 1 (XECA gửi lại mãi):** provider `xeca-lilog-btcom` đọc mã HTTP và lỗi Lilog trả. `400`, `404`, `410` là lỗi vĩnh viễn:
  `lib/outbox.js` đánh dấu `dead` ngay, `worker.js` báo nhóm vận hành XECA ngay ("Lilog BTCOM từ chối …, không gửi lại"). `409` (chờ
  bước trước), `422` (lỗi nghiệp vụ người dùng sửa được), `401`, `429`, `5xx`: gửi lại tối đa 24 giờ như cũ. Dòng `dead` không được
  gửi nữa cho tới khi đưa về `pending` bằng tay (chưa có nút — mục 9).

### 11.3. Phía `integ-XECA`

- Migration Gói H (chưa phát hành, bổ sung): `xeca_link.driver_accepted_at` (tài xế XECA nhận việc lúc), `xeca_link.ship_report_error`
  (XECA chưa nhận báo xuất kho — lý do).
- `lib/handlers.js` nhận hai sự kiện mới: `driver_accepted` ghi thời điểm, lịch sử vận đơn; nếu Lilog đã xuất kho trước đó (XECA chưa
  thể có báo xuất kho — XECA chỉ nhận ở b6) thì tự xếp gửi lại báo xuất kho; gửi trùng không hại. `driver_released` xoá thời điểm, lịch sử, thông báo thủ kho. Gửi sửa (`transport_request.updated`) hoặc huỷ
  thành công cũng xoá thời điểm (XECA gỡ tài xế khi đơn bị sửa).
- Thiết lập `integ.xeca.require_driver_accepted`, mặc định `false`.
  - Bật: chặng 1 chưa có tài xế XECA nhận việc thì màn "Vận đơn gửi XECA" không có nút "Xuất kho XECA", hiện "Chờ tài xế XECA nhận việc";
    máy chủ từ chối `ship_out` với `DRIVER_NOT_ACCEPTED` **trước mọi tác động lên tồn kho** (chưa đọc dòng phiếu, chưa gọi `ship`).
  - Tắt: như hiện nay, giữ dòng nhắc "Bấm khi tài xế XECA đã nhận việc".
- **Lệch kho** (Lilog đã trừ tồn, XECA từ chối hoặc chưa nhận báo xuất kho): `lib/push.js` ghi lý do vào `ship_report_error` (không dùng
  `last_error` vì `last_error` bị xoá khi nhận sự kiện khác). Dòng vận đơn hiện cảnh báo đỏ "Đã xuất kho trên Lilog, XECA chưa nhận báo
  xuất kho", lý do, nút "Gửi lại báo xuất kho" (quyền «XECA - Xuất kho, in tờ khai»; `xeca.link.resend_ship_report`). Gửi được thì cảnh
  báo tự mất. XECA nhận lại được khi đơn đã ở b6.
- **Lỗi có sẵn 1:** cổng nhận sự kiện kiểm `source_id` là số nguyên dương trước khi truy vấn; sai hoặc không có trong `xeca_link` thì
  `404 UNKNOWN_ORDER` "Không có vận đơn …" (trước đây mã như `VD-2001` thành NaN, lỗi SQL, trả 500 nên XECA gửi lại mãi).
- **Lỗi có sẵn 2 — nút "Gửi lại"** (`lib/link-status.js` `resendBlock`, dùng cho cả giao diện và máy chủ):
  - chỉ hiện và chỉ chạy khi lần gửi gần nhất bị lỗi (`last_error`; chặng 1 đã xuất kho: báo xuất kho chưa tới XECA);
  - chặng 1 đã xuất kho: chỉ gửi lại báo xuất kho (như trước);
  - đơn đối tác đã xác nhận mà vận đơn còn Sẵn sàng: máy chủ từ chối, vì gửi lại thành `transport_request.updated` — XECA đưa đơn về
    "Chờ đối tác xác nhận" và gỡ tài xế. Lỗi khi nhận sự kiện của XECA do XECA tự gửi lại;
  - vận đơn Lilog đã huỷ mà lệnh huỷ chưa tới XECA: vẫn gửi lại được;
  - đơn bị đối tác từ chối: dùng "Gửi lại không sửa" / "Sửa và gửi lại" (như trước).

### 11.4. Thứ tự bật (ghi chú phát hành)

1. Phát hành XECA Kho vận (thiết lập `xeca-khovan.lilog.driver_events` = `false`).
2. Phát hành gói `integ-xeca` 2.0.0 (chạy migration; thiết lập `integ.xeca.require_driver_accepted` = `false`).
3. Bật `xeca-khovan.lilog.driver_events` = `true` trên XECA; chạy lệnh gửi bù cho đơn chặng 1 đang ở b6.
4. Kiểm Lilog nhận được: màn "Vận đơn gửi XECA" có dòng "Tài xế XECA nhận việc …" ở các đơn đã qua b6; lịch sử vận đơn có
   "XECA: Tài xế XECA đã nhận việc"; XECA không có dòng outbox `dead` loại `driver_accepted`.
5. Bật `integ.xeca.require_driver_accepted` = `true` trên Lilog.

Không đảo bước 2 và 3: gói cũ trả `400` (loại sự kiện lạ) cho sự kiện mới — XECA đánh dấu `dead` và **các sự kiện sau của cùng yêu
cầu bị giữ lại** cho tới khi gửi lại tay (câu lệnh ở ghi chú phát hành H.3; chưa có nút — mục 9).

**Đơn chặng 1 đang chạy lúc bật:**
- chưa tới b6: không cần làm gì — sự kiện tự gửi khi tài xế nhận việc;
- đang ở b6, chưa xuất kho: lệnh gửi bù ở bước 3 gửi `driver_accepted`; nếu bỏ sót, sau bước 5 đơn hiện "Chờ tài xế XECA nhận việc" —
  chạy lại lệnh gửi bù (không gửi trùng);
- đã xuất kho mà XECA đã từ chối báo (lệch kho): migration chép lỗi "BÁO XUẤT KHO: …" sang `ship_report_error`, dòng hiện cảnh báo
  ngay. Đơn đã ở b6: thủ kho bấm "Gửi lại báo xuất kho". Đơn chưa tới b6: khi tài xế nhận việc, Lilog tự gửi lại báo xuất kho.
- trường hợp lỗi "BÁO XUẤT KHO" đã bị xoá khỏi `last_error` (Lilog nhận sự kiện khác của XECA sau đó): dòng không có cảnh báo, nhưng
  khi `driver_accepted` tới (sự kiện thường hoặc lệnh gửi bù) Lilog vẫn tự gửi lại báo xuất kho vì đơn đã xuất kho.

### 11.5. Dọn dữ liệu thử

8 sự kiện cũ trên XECA thử (`VD-2001` seq 1–5, `VD-3001`, `VD-9002`, `VD-APP` — dữ liệu kiểm thử tích hợp cũ) bị gửi lại mãi vì Lilog
trả 500. Sau khi sửa, Lilog trả 404, XECA đánh dấu `dead`. `VD-2001` seq 2–5 chờ seq 1 nên đánh dấu `dead` bằng tay (chỉ trên DB thử).

### 11.6. Kiểm thử

- `xecakhovan`: `test/test_driver_events.js` (chọn sự kiện, đọc thiết lập, gửi bù, lỗi vĩnh viễn, báo ngay); `test/it_flow.js` thêm một ca
  bật / tắt thiết lập (chạy khi được phép chạy kiểm thử tích hợp).
- `integ-XECA`: `test_handlers.js` (mã vận đơn sai → 404 không truy vấn; hai sự kiện mới; tự gửi lại báo xuất kho), `test_ship_out.js`
  (bật chặn trước tồn kho; tắt như cũ), `test_link_status.js` (quy tắc "Gửi lại", cờ dòng), `test_provider.js` (`ship_report_error`,
  xoá tài xế khi gửi sửa / huỷ), `test_worker.js`.
- Đầu cuối trên bộ giả lập: chặng 1 với thiết lập bật và tắt.

## 12. Kéo lên đợt 1 sau bấm thử lần 2 (yêu cầu 01/12/2026): chi tiết đơn hàng trên "Vận đơn gửi XECA" — Gói I mục 4 (YC3-05)

Phát hành cùng Gói H (cùng màn hình, cùng gói 2.0.0); ghi ở đây vì Gói I chưa có đặc tả riêng.

- Bấm vào dòng vận đơn (bốn thẻ, chặng 1 và 2) mở / đóng phần chi tiết ngay dưới dòng. Cột nút không mở chi tiết. Chỉ đọc.
- Quyền: `integ_xeca_view` (như danh sách; không lọc theo chủ hàng — quyết định 8, mục 9).
- Dữ liệu (`lib/order-detail.js`, hàm `xeca.link.order_detail`):
  - dòng hàng theo dòng phiếu kho gắn vận đơn (`tp_order_wh`), bỏ dòng huỷ: mã hàng, tên hàng, đơn vị tính (`res_unit`), số lượng lúc
    tạo lệnh (`tp_order_line.quantity` — dòng phiếu gốc có thể bị tách khi xuất theo vị trí), khối lượng như dữ liệu gửi XECA
    (`tp_order_line.weight`, không có thì kg / đơn vị cơ bản × số cơ bản);
  - chặng 2: lô, hạn dùng, số đang giữ (`wh_inventory_line_out`, quy về đơn vị dòng);
  - chặng 1 đã "Xuất kho XECA": lô, hạn dùng, số đã xuất theo lần báo mới nhất (`xeca_link.shipped_lines`, đã trừ phần nhập lại);
  - dòng tổng số lượng, khối lượng;
  - điểm đến: chặng 1 — kho trung chuyển (đối tác), địa chỉ, người nhận tại bến (`xeca_link.receiver`); chặng 2 — bưu điện (khách hàng
    của phiếu xuất kho), địa chỉ giao, người nhận, số điện thoại (trên vận đơn, gồm giá trị nhập đè).
- Không làm: số kiện (Gói C và phần còn lại của Gói I).
- Kiểm thử: `test/test_order_detail.js`.


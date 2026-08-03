# Prompt — Agent APP (btnet-saleman): Nút "Điểm bán đóng cửa" · Chặn mở điểm mới khi chưa check-out

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **btnet-saleman** (Flutter). **THUẦN APP** — phần BE làm ở prompt 64A.
> Cần BE 64A đã lên (field `outcome`, `close(outcome)`, `open()` chặn IN_PROGRESS) để chạy đúng. Nếu BE chưa xong, vẫn code phần App nhưng test end-to-end sau.

---

Bạn là agent App dự án Đi tuyến (Lilog — App Sale). Không đoán, khảo sát code thật trước khi sửa.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/visit-close-checkout` — xác nhận nhánh.
- KHÔNG commit thẳng prod/dev. KHÔNG tự xóa nhánh.

## Bước 0.1 — Khảo sát (bắt buộc, báo lại trước khi sửa)
- Tìm màn viếng thăm / luồng bước (check-in → tồn → đơn → trưng bày → ghi chú → check-out) và service gọi API `open`/`close`/`save_step`.
- Xác định: nút check-in gọi gì, sau khi chụp ảnh check-in xong màn hiển thị gì; điểm bắt đầu một lượt viếng thăm mới nằm ở đâu (danh sách điểm trong tuyến).
- **Báo lại** tên file/màn/service tìm được trước khi sửa.

---

## Việc A — Nút "Điểm bán đóng cửa"

**Hợp đồng BE (64A):** `close({ visit, outcome: 'store_closed', lat, lng, at })` — bỏ qua bước bắt buộc, **nhưng bắt buộc đã có ảnh check-in**. Lượt này **vẫn tính đã viếng thăm**, không có đơn.

- Sau khi sale **chụp ảnh check-in xong** (đã open visit thành công), hiển thị nút **"Điểm bán đóng cửa"** (rõ ràng, cạnh danh sách bước).
- Bấm nút → xác nhận ngắn ("Xác nhận điểm bán đang đóng cửa? Lượt này sẽ kết thúc, không lên đơn.") → gọi `close` với `outcome:'store_closed'` kèm toạ độ hiện tại.
- Thành công → đóng lượt, quay về danh sách điểm; điểm đó hiển thị trạng thái **đã viếng thăm — đóng cửa** (nhãn phân biệt với lượt thường).
- ⚠️ **Chỉ hiện nút sau khi đã check-in** (đã có ảnh). Chưa check-in thì chưa có gì để đóng.
- ⚠️ Kiểm `ok` của response BE trước khi báo thành công (BE có thể trả 200 kèm `{ok:false}`), **không báo thành công giả**.

**DoD A:** check-in xong hiện nút; bấm → xác nhận → lượt đóng lại với nhãn "đóng cửa"; điểm được tính vào đã viếng thăm; không đòi các bước tồn/đơn/trưng bày.

---

## Việc B — Chặn mở điểm mới khi điểm cũ chưa check-out

**Hợp đồng BE (64A):** `open()` sẽ **ném lỗi** nếu sale còn visit `IN_PROGRESS`, kèm `open_visit_id` + `open_customer_name`.

- **Chủ động (client-side):** khi sale bấm viếng thăm một điểm mà **đang có lượt mở dở** ở điểm khác → App **chặn ngay**, không gọi API vô ích. Báo rõ: *"Cần check-out điểm {tên} trước khi viếng thăm điểm mới."* + nút **điều hướng về điểm đang mở** để sale check-out.
- **Phòng thủ (server-side):** nếu vẫn lọt xuống API và BE trả lỗi chặn → hiển thị đúng thông báo + điều hướng về `open_visit_id`.
- **Đóng cửa** (Việc A) cũng đóng lượt → sau đó mở điểm mới bình thường (không cần thao tác thừa).
- ⚠️ **Không phá luồng offline/retry**: mở lại đúng điểm đang dở (cùng client_uuid) phải vào tiếp được, **không** bị chặn nhầm (BE đã đặt idempotent trước bước chặn — App không tự chặn retry cùng điểm).

**DoD B:** đang mở điểm A, bấm điểm B → bị chặn + chỉ đường về A; check-out (hoặc đóng cửa) A xong → mở B OK; mở lại chính A đang dở vẫn vào tiếp được.

---

## Test + DoD chung
- `flutter analyze` sạch; build chạy trên thiết bị thật.
- Kiểm tay end-to-end (khi BE 64A đã lên): đóng cửa 1 điểm; thử mở điểm mới khi chưa checkout → bị chặn; hoàn tất luồng thường không bị ảnh hưởng.
- Commit tách: `feat(visit): nút Điểm bán đóng cửa`, `feat(visit): chặn mở điểm mới khi chưa check-out`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + **báo rõ file/màn đã sửa** + xác nhận đã kiểm `ok` response (không báo thành công giả) + xác nhận retry cùng điểm không bị chặn nhầm.

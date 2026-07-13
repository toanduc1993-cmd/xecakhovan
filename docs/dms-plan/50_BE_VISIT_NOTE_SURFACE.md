# Prompt — Agent BACKEND (lilog1-prod): Cho ghi chú viếng thăm "sống" — hiện ở 3 chỗ

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **THUẦN BE web admin** — không đụng App.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Việc: **hiển thị ghi chú sale ghi khi viếng thăm** — hiện đang là **dữ liệu chết**.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/visit-note-surface` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Vấn đề (đã xác minh — grep toàn BE)
Sale gõ ghi chú ở **bước 5 viếng thăm** → App lưu → outbox → BE `rt.visit.save_step` → ghi vào bảng **`rt_visit_step`**, cột **`payload`** (JSONB):
```json
{ "text": "…ghi chú…", "competitor_price": [{ "product": "…", "price": 12000 }] }
```
🔴 **Rồi nằm đó vĩnh viễn — KHÔNG một màn hình / báo cáo / export nào đọc nó.**

Chỗ **duy nhất** trong BE đụng tới `rt_visit_step` là `rt.report.js` — và chỉ để **gom ảnh trưng bày** (`step = display_photo`). **Payload của bước `note` không được đọc ở bất kỳ đâu.**

⚠️ **Đừng nhầm 2 thứ tên giống nhau:**
| Tên | Là gì | Ai nhập |
|---|---|---|
| `wh_customer.notes` | Ghi chú **về khách hàng** (hiện ở màn Quản lý điểm bán) | Admin |
| `bt_saleman_checkin.note` | Ghi chú **gửi lúc check-in** | **KHÔNG AI** — App không có ô này ⇒ **luôn rỗng** |
| **`rt_visit_step.payload.text`** | **Ghi chú sale ghi khi viếng thăm** ← **CÁI TA CẦN** | Sale (bước 5) |

## Quyết định user
> Hiện ghi chú ở **3 chỗ**: (1) Báo cáo viếng thăm · (2) Màn **Theo dõi → Check-in điểm bán** · (3) Panel điểm bán → tab **Viếng thăm**.
> **"Giá đối thủ" (`competitor_price`) → ĐỂ SAU.** Lần này **CHỈ lấy `payload.text`**, KHÔNG đụng `competitor_price`.

---

## Việc

### BE-1 · Helper dùng chung — đọc ghi chú theo visit
Viết **một** helper (vd `lib/visit_notes.js`), tránh 3 chỗ mỗi chỗ tự query:
```js
/** { [visitId]: 'nội dung ghi chú' } — đọc rt_visit_step (step='note') → payload.text */
async function notesByVisit(db, visitIds)
```
- Gom **một truy vấn** cho cả danh sách visit (**tránh N+1** — báo cáo có thể vài trăm dòng).
- `payload` có thể là **chuỗi JSON** hoặc **object** (lịch sử ghi không đồng nhất — xem ghi chú trong `save_step`) → **parse an toàn**, hỏng thì trả `''`, **KHÔNG ném lỗi làm vỡ cả báo cáo**.
- **Chỉ lấy `payload.text`.** Bỏ qua `competitor_price` (làm sau).

### BE-2 · Báo cáo viếng thăm chi tiết — thêm cột **Ghi chú**
- Hiện có **13 cột**: STT · Nhân viên · Ngày · Thứ · Mã KH · Tên KH · Nhóm KH · SĐT · Địa chỉ · Check in · Check out · Số giờ · Địa chỉ checkin.
- **Thêm cột 14: "Ghi chú"** (nội dung sale ghi tại điểm bán).
- Áp cho **cả màn xem lẫn file Excel xuất ra** (`export_visit_detail`) — đừng chỉ sửa một bên.

### BE-3 · Màn **Theo dõi → Check-in điểm bán** (`checkin-list.pug`)
- ⚠️ **Cột "Ghi chú" ĐÃ TỒN TẠI** (`td {{r.note}}`) nhưng bind vào **`bt_saleman_checkin.note`** — mà **App không bao giờ gửi trường này** ⇒ cột **luôn rỗng**. Cột hiển thị có sẵn, dữ liệu có sẵn, nhưng **hai đầu không nối**.
- **Sửa `bt.saleman.checkin.detail()`**: join lấy ghi chú thật từ **`rt_visit_step`** (qua visit tương ứng của lần check-in đó) → đổ vào `r.note`.
  - Liên kết check-in ↔ visit: `rt.visit._bridge_checkin()` tạo bản ghi `bt_saleman_checkin` từ visit (theo `client_uuid`) — **dùng đường đó** để map.
  - ⚠️ **Ghi chú được ghi SAU check-in** (bước 5, sau bước 1) → **KHÔNG** copy note vào `bt_saleman_checkin` lúc check-in (lúc đó chưa có gì). Phải **đọc tại thời điểm truy vấn** (join) để luôn lấy được bản mới nhất.
- Nếu không map được → để trống, **KHÔNG ném lỗi**.

### BE-4 · Panel điểm bán → tab **Viếng thăm**
- Mỗi lần ghé hiện thêm **Ghi chú** (cạnh giờ vào/ra, nhân viên).
- Đây là chỗ **tự nhiên nhất** để đọc: mở một KH → thấy sale đã ghi gì qua các lần ghé.
- Ghi chú dài → cắt gọn + cho xem đầy đủ (tooltip/bung).

---

## Test + DoD
- Test `notesByVisit`: gom đúng theo visit; `payload` dạng **chuỗi JSON** và dạng **object** đều đọc được; payload hỏng → trả `''`, **không ném lỗi**; 100 visit → **1 truy vấn** (không N+1).
- 🔺 **Kiểm liên thông (quan trọng nhất):** sale ghi chú trên App → đồng bộ → ghi chú **HIỆN RA ở CẢ 3 chỗ**: Báo cáo viếng thăm (màn + Excel) · Màn Check-in điểm bán · Panel điểm bán tab Viếng thăm.
- Viếng thăm **không có ghi chú** → 3 chỗ đều để trống, **không lỗi**.
- Báo cáo vài trăm dòng → **không chậm rõ rệt** (bằng chứng không N+1).
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit tách: `feat(route): helper đọc ghi chú viếng thăm (notesByVisit)`, `feat(route): cột Ghi chú ở báo cáo viếng thăm + Excel`, `fix(route): màn Check-in điểm bán đổ ghi chú thật từ rt_visit_step`, `feat(route): ghi chú ở tab Viếng thăm của panel điểm bán`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **xác nhận đã kiểm liên thông đủ 3 chỗ** + báo lại cấu trúc `competitor_price` thực tế đang lưu trong DB (để đợt sau thiết kế màn Giá đối thủ).

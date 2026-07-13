# Prompt — Agent BACKEND (lilog1-prod): Vá guard check-in của `update_customer_coords`

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. Làm **TRƯỚC** prompt App `36B`.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Việc: **vá 2 bug** trong guard "đã check-in" của `rt.mobile.update_customer_coords`.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/coords-guard-fix` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Triệu chứng thực tế (user báo)
Sale check-in xong (App hiện "Check-in ✓ · bước 1 hoàn thành", đồng hồ tối thiểu đang chạy) → bấm **"Cập nhật toạ độ điểm bán"** → BE báo lỗi **"Cần check-in tại điểm bán trước khi cập nhật toạ độ"**.

## Nguyên nhân (đã xác minh trong code)
Guard (2) trong `rt.mobile.update_customer_coords` truy vấn **trên SERVER**:
```js
const start = moment().startOf('day').toDate();
const end   = moment().endOf('day').toDate();
const visit = await Visit.first([['saleman','=',this.user.id], ['customer','=',customer],
                                 ['status','<>',9], ['checkin_at','>=',start], ['checkin_at','<=',end]]);
...
if (!checkedIn) throw new Error('Cần check-in tại điểm bán trước khi cập nhật toạ độ');
```

**BUG 1 — Đua với outbox (nguyên nhân chính).** App là **offline-first**: check-in ghi **ở máy** rồi **xếp hàng outbox**. Nếu outbox **chưa đồng bộ xong**, **server chưa hề biết** ca check-in đó → guard chặn oan. App hiển thị đã check-in (dữ liệu local), BE thì chưa thấy gì.

**BUG 2 — Ranh giới ngày theo UTC, không theo giờ VN.** `moment().startOf('day')` = 00:00 **giờ server (UTC)** = **07:00 giờ VN**. Sale check-in **trước 7h sáng** (vd 6h30 VN = 23h30 UTC hôm trước) sẽ **rơi ra ngoài "hôm nay"** của server → **bị chặn oan**. Sale đi tuyến sớm là dính.

---

## Việc

### BE-1 · Sửa BUG 2 — mốc thời gian
- **Đừng dùng "hôm nay theo UTC".** Thay bằng **cửa sổ thời gian gần đây**: chấp nhận check-in trong **N giờ gần nhất** (mặc định **12 giờ**, đọc từ `res.setting` key `route.coords_checkin_window_h` để chỉnh được).
```js
const since = moment().subtract(windowHours, 'hours').toDate();
// điều kiện: checkin_at >= since   (BỎ ràng buộc "cùng ngày")
```
- Cách này **miễn nhiễm múi giờ** (không cần biết server ở UTC hay VN) và vẫn chặt (12h = trong ca làm việc).
- Áp cho **CẢ HAI** nguồn: `rt.visit` **và** `bt_saleman_checkin`.
- **Rà các chỗ khác** trong module có dùng `moment().startOf('day')` cho dữ liệu người dùng → nếu cũng bị lệch múi giờ thì **báo lại** (đừng tự sửa ngoài phạm vi).

### BE-2 · Sửa BUG 1 — phân biệt "chưa check-in" vs "chưa đồng bộ"
BE **không tự sửa được** việc outbox chưa đẩy lên (đó là việc của App — xem `36B`). Việc của BE là **trả lỗi PHÂN BIỆT ĐƯỢC**, để App biết đường xử lý thay vì hiện thông báo sai:

- Nhận thêm tham số **`visit_client_uuid`** (App gửi kèm `client_uuid` của phiên viếng thăm đang mở).
- Nếu **không tìm thấy check-in trên server** NHƯNG App có gửi `visit_client_uuid`:
  → trả **`{ ok: false, reason: 'checkin_not_synced', message: 'Check-in chưa đồng bộ lên máy chủ — vui lòng thử lại sau vài giây' }`**
  → **KHÔNG ném lỗi "Cần check-in tại điểm bán trước"** (thông báo đó **sai sự thật** và làm sale hoang mang).
- Nếu **không có check-in** và **cũng không có `visit_client_uuid`** → mới trả `reason: 'not_checked_in'` với thông báo "Cần check-in tại điểm bán trước khi cập nhật toạ độ".
- Giữ nguyên toàn bộ các guard còn lại (KH thuộc tuyến · GPS đủ chính xác · chặn mock · cảnh báo lệch xa cần `confirm` · `sys_log` cũ→mới · idempotent theo `client_uuid`).

### BE-3 · (Ghi nhận, KHÔNG làm trong lần này)
- Việc **gỡ deadlock geofence** (KH toạ độ sai → ngoài bán kính → không check-in được → không sửa được toạ độ) đang **CHỜ Ý KIẾN USER** → **KHÔNG tự ý làm**. Ghi TODO, đừng động vào logic geofence.
- Nếu phát hiện **check-in ngoài bán kính bị BE chặn cứng trong khi App có ô nhập lý do** (hai bên lệch nhau, có nguy cơ mất check-in offline khi đồng bộ) → **CHỈ BÁO LẠI trong phần tóm tắt**, không tự sửa.

---

## Test + DoD
- Test BUG 2: check-in lúc **06:30 giờ VN** (= 23:30 UTC hôm trước) → `update_customer_coords` **vẫn được chấp nhận** (không bị coi là "hôm qua").
- Test cửa sổ: check-in cách đây **13 giờ** (quá 12h) → **từ chối**; cách đây **2 giờ** → chấp nhận. Ngưỡng đọc được từ `res.setting`.
- Test BUG 1: **không có** check-in trên server + **có** `visit_client_uuid` → trả `reason: 'checkin_not_synced'` (**không** phải `not_checked_in`); không có cả hai → `not_checked_in`.
- Regression: các guard còn lại vẫn chạy (KH ngoài tuyến → chặn; GPS kém → chặn; mock → chặn; lệch xa không `confirm` → `need_confirm`; gửi lại cùng `client_uuid` → không ghi trùng).
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit: `fix(route): guard check-in của update_customer_coords — cửa sổ 12h thay vì ngày UTC`, `feat(route): phân biệt checkin_not_synced vs not_checked_in`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **nêu rõ tên tham số `visit_client_uuid` và các `reason` trả về** để agent App nối đúng + báo lại nếu phát hiện chỗ lệch geofence nêu ở BE-3.

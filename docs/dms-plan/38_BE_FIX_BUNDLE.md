# Prompt — Agent BACKEND (lilog1-prod): GÓI GỘP (thay thế 36A + 37A + phần bắt buộc của 34A)

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**.
> **Gộp 3 việc**: (A) quét sạch bảng tuyến cũ — *bug hàng đợi duyệt rỗng*; (B) vá guard check-in của cập nhật toạ độ; (C) bắt buộc 2 trường Chủ cửa hàng + Nhóm KH.
> ⚠️ File này **THAY THẾ** `36A`, `37A` và **phần "trường bắt buộc" của `34A`** — không cần đọc 3 file đó nữa.
> ✅ Phần **cơ bản** của `34A` (cột Zalo/FB, `segment`, `segments_for_create`, phân giải N1–N4) **ĐÃ LÀM XONG** — **không làm lại**.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Làm **3 phần**. Ưu tiên **PHẦN A trước** (nó là gốc của nhiều lỗi khác).

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/fix-bundle` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

# PHẦN A — 🐛 Quét sạch 5 chỗ còn đọc **bảng tuyến CŨ** (`bt_saleman_route`)

## Bug thực tế
Sale bấm **Sửa KH** trên App → App hiện *"Đã gửi yêu cầu sửa (chờ duyệt)"* → nhưng **hàng đợi phê duyệt web admin RỖNG** (`KH mới / sửa thông tin (chờ duyệt) (0)`).

## Nguyên nhân (đã xác minh trong code)
Đợt hợp nhất nguồn tuyến đã chuyển `today_route`/`routes` sang đọc thẳng **`rt_route_assignment × rt_route_line`** (nguồn sự thật duy nhất). Nhưng **5 chỗ khác VẪN đọc bảng cũ**:

```js
// rt.mobile.js:200 — guard của customer_request_edit
const Route = this.db.getModel('bt.saleman.route');   // ← BẢNG CŨ
const inRoute = await Route.first([['saleman_id','=',this.user.id], ['customer_id','=',arg.customer]]);
if (!inRoute) throw new Error('Khách hàng không thuộc tuyến của bạn');
```
KH **có** trong tuyến theo `rt.*` (nên App hiển thị được) nhưng **bảng cũ không có** (cầu nối `syncBtRoute` là best-effort, **nuốt lỗi**) → BE ném lỗi → **draft KHÔNG được tạo** → hàng đợi rỗng.

## 5 chỗ phải sửa (đã định vị chính xác)
| File:dòng | Chức năng | Hậu quả nếu để nguyên |
|---|---|---|
| `modules/route/models/rt.mobile.js:200` | guard `customer_request_edit` | **Bug user đang báo** |
| `modules/route/models/rt.mobile.js:79` | guard `update_customer_coords` | **Sẽ hỏng y hệt** — không cập nhật được toạ độ |
| `modules/btnet/models/bt.saleman.js:158` | KPI **K2** "tỷ lệ KH active trong tuyến" | Số KPI **sai** |
| `modules/route/models/rt.dashboard.js:168` | Dashboard "điểm bán trong tuyến hôm nay" | Số dashboard **sai** |
| `modules/route/models/rt.customer.ext.js:864` | Panel điểm bán → tab **Tuyến** | **Thiếu tuyến** của KH |

⚠️ **NGOẠI LỆ — KHÔNG sửa:** `modules/route/models/rt.route.line.js:82` (`syncBtRoute`) — chỗ này **GHI** vào bảng cũ (cầu nối), giữ nguyên cho tới khi drop bảng.

## A-1 · Helper dùng chung (đọc từ nguồn sự thật rt.*)
Đặt ở `modules/route/lib/route_membership.js`, tái dùng logic đã có ở `bt.saleman._rt_route_context()`:
```js
isCustomerInSalemanRoute(db, salemanId, customerId, date)  // guard
customersOfSaleman(db, salemanId, date)                    // KPI K2
routeCustomersByDay(db, dayOfWeek)                         // dashboard
routesOfCustomer(db, customerId)                           // panel điểm bán
```
**Nguyên tắc:** đọc `rt_route_assignment` (lọc hiệu lực `from_date`/`to_date`) × `rt_route_line` (`active = true`) × `rt_route` (`active`, `unlimited`, `visit_weekdays`); chiếu ngày bằng `lib/route_bridge` (`daysOf`/`selectLinesForDay`) **y như `today_route` đang làm**.

## A-2 · Thay 5 chỗ sang dùng helper
- ⚠️ **Guard phải NHẤT QUÁN với `today_route`**: nếu App **thấy** KH trong tuyến thì guard **PHẢI cho qua**. Lệch nhau là đẻ ra đúng bug này.
- Guard `customer_request_edit` + `update_customer_coords`: **KHÔNG giới hạn "hôm nay"** — KH thuộc tuyến của sale ở **bất kỳ ngày nào** đều hợp lệ (sale sửa KH của mình, không nhất thiết đúng ngày ghé).

## A-3 · Không để lỗi im lặng
- `syncBtRoute` đang `catch → log.warn → return 0` (nuốt lỗi) — chính thứ khiến bảng cũ lệch mà không ai biết. **Nâng log lên `error`** kèm `routeId`.

---

# PHẦN B — 🐛 Vá guard check-in của `update_customer_coords`

## Bug thực tế
Sale check-in xong (App hiện "Check-in ✓", đồng hồ tối thiểu đang chạy) → bấm **"Cập nhật toạ độ điểm bán"** → BE báo **"Cần check-in tại điểm bán trước khi cập nhật toạ độ"**.

## Nguyên nhân (2 bug chồng nhau)
```js
const start = moment().startOf('day').toDate();   // ← BUG 2
const visit = await Visit.first([['saleman','=',this.user.id], ['customer','=',customer],
                                 ['status','<>',9], ['checkin_at','>=',start], ...]);
if (!checkedIn) throw new Error('Cần check-in tại điểm bán trước khi cập nhật toạ độ');
```
- **BUG 1 — đua với outbox (chính):** App **offline-first**, check-in ghi ở máy rồi **xếp hàng outbox**. Outbox **chưa đồng bộ** → **server chưa biết** ca check-in → chặn oan.
- **BUG 2 — ranh giới ngày theo UTC:** `moment().startOf('day')` = 00:00 **UTC** = **07:00 giờ VN**. Sale check-in **trước 7h sáng** → rơi ra ngoài "hôm nay" của server → **chặn oan**.

## B-1 · Sửa BUG 2 — bỏ "hôm nay", dùng **cửa sổ thời gian**
- Chấp nhận check-in trong **N giờ gần nhất** (mặc định **12 giờ**, đọc `res.setting` key `route.coords_checkin_window_h`):
```js
const since = moment().subtract(windowHours, 'hours').toDate();
// điều kiện: checkin_at >= since   (BỎ ràng buộc "cùng ngày")
```
- **Miễn nhiễm múi giờ** (không cần biết server UTC hay VN). Áp cho **CẢ HAI** nguồn: `rt.visit` **và** `bt_saleman_checkin`.
- Rà các chỗ khác trong module dùng `moment().startOf('day')` cho dữ liệu người dùng → nếu cũng lệch múi giờ thì **BÁO LẠI** (đừng tự sửa ngoài phạm vi).

## B-2 · Sửa BUG 1 — phân biệt "chưa check-in" vs "chưa đồng bộ"
BE không tự đẩy outbox được (việc của App). Việc của BE là **trả lỗi PHÂN BIỆT ĐƯỢC**:
- Nhận thêm tham số **`visit_client_uuid`** (client_uuid của phiên viếng thăm đang mở).
- Không thấy check-in trên server **NHƯNG có** `visit_client_uuid` → trả
  `{ ok:false, reason:'checkin_not_synced', message:'Check-in chưa đồng bộ lên máy chủ — vui lòng thử lại sau vài giây' }`
  → **KHÔNG ném "Cần check-in tại điểm bán trước"** (thông báo đó **sai sự thật**, làm sale hoang mang).
- Không có check-in **và không có** `visit_client_uuid` → `reason:'not_checked_in'` với thông báo cũ.
- Giữ nguyên các guard còn lại (KH thuộc tuyến — **giờ dùng helper PHẦN A** · GPS đủ chính xác · chặn mock · lệch xa cần `confirm` · `sys_log` cũ→mới · idempotent theo `client_uuid`).

---

# PHẦN C — 🔴 Bắt buộc 2 trường: **Chủ cửa hàng** + **Nhóm KH (N1–N4)**

> Phần cơ bản (cột `zalo_phone/zalo_account/facebook_url`, `segment`, `segments_for_create`, phân giải N1–N4 → nhóm thực) **ĐÃ XONG**. Chỉ còn **thêm ràng buộc bắt buộc**.

## Quyết định (user chốt)
| Đường | `contact_name` (Chủ cửa hàng) | `segment` (Nhóm KH N1–N4) |
|---|---|---|
| App **tạo** KH (`create_customer`) | ✅ **BẮT BUỘC** | ✅ **BẮT BUỘC** |
| App **sửa** KH (`customer_request_edit`) | ✅ **BẮT BUỘC** | ✅ **BẮT BUỘC** |
| Web admin **thêm/sửa** (`create_full` / `save_full`) | ✅ **BẮT BUỘC** | ✅ **BẮT BUỘC** |
| **Import Excel** (`import_points`) | ❌ **MIỄN TRỪ** | ❌ **MIỄN TRỪ** |

## C-1 · Kiểm ở luồng TẠO
- `create_customer` / `create_full`: thiếu → lỗi rõ tiếng Việt: `Vui lòng nhập Chủ cửa hàng` · `Vui lòng chọn Nhóm KH (N1–N4)`.

## C-2 · ⚠️ Kiểm ở luồng SỬA — CÁI BẪY LỚN NHẤT
`save_full` **chỉ nhận trường THAY ĐỔI**. Vì vậy **TUYỆT ĐỐI KHÔNG kiểm kiểu "changes có chứa 2 trường này không"** — làm vậy sẽ **chặn oan** KH đã có đủ thông tin mà sale chỉ sửa mỗi SĐT.

**Quy tắc đúng — kiểm SAU KHI ÁP `changes`, KH có đủ 2 trường không:**
- KH **đã có** sẵn + `changes` không đụng tới → **HỢP LỆ**, cho lưu.
- KH **chưa có** + `changes` cũng không cung cấp → **CHẶN**, lỗi rõ.

## C-3 · Chặn NGAY lúc sale gửi
- Kiểm ở **`customer_request_edit`** (lúc sale bấm gửi), **KHÔNG chỉ kiểm ở `approve()`**. Nếu chỉ chặn khi duyệt → sale gửi xong tưởng OK, mấy hôm sau ASM mới báo lỗi → quá muộn, khó hiểu.

## C-4 · Import Excel PHẢI MIỄN TRỪ
- File DMS cũ **không có 2 cột này**; bắt buộc sẽ **làm vỡ toàn bộ luồng import** hiện có. Nếu logic kiểm nằm ở hàm dùng chung → phải có **cờ bỏ qua** cho `import_points`.

---

## ⛔ KHÔNG làm trong lần này
- **KHÔNG đụng logic geofence / bán kính check-in.** Việc gỡ deadlock (KH toạ độ sai → ngoài bán kính → không check-in được → không sửa được toạ độ) **đang chờ ý kiến user**. Ghi TODO.
- Nếu phát hiện **check-in ngoài bán kính bị BE chặn cứng trong khi App có ô nhập lý do** (hai bên lệch, nguy cơ mất check-in offline khi đồng bộ) → **CHỈ BÁO LẠI**, không tự sửa.

## Test + DoD
**Phần A:**
- **Tái hiện bug:** KH có trong `rt_route_line` (active) của tuyến sale nhưng **KHÔNG có** trong `bt_saleman_route` → `customer_request_edit` **PHẢI tạo draft thành công**.
- `update_customer_coords`: KH tương tự → **qua guard** (hết lỗi "Khách hàng không thuộc tuyến của bạn").
- **Nhất quán:** KH nào `today_route` trả về → `isCustomerInSalemanRoute()` **phải trả true**.
- Guard vẫn chặn đúng: KH KHÔNG thuộc tuyến sale nào → vẫn ném lỗi.
- KPI K2 / dashboard / panel Tuyến: số khớp `rt_route_line`.
- **Kiểm liên thông:** App gửi yêu cầu sửa KH → mở `/admin/route/approvals` → **yêu cầu HIỆN RA**.

**Phần B:**
- Check-in lúc **06:30 giờ VN** (= 23:30 UTC hôm trước) → cập nhật toạ độ **vẫn được chấp nhận**.
- Check-in cách đây **13 giờ** → từ chối; **2 giờ** → chấp nhận (ngưỡng đọc từ `res.setting`).
- Không có check-in trên server + **có** `visit_client_uuid` → `reason:'checkin_not_synced'` (**không** phải `not_checked_in`).
- Regression: GPS kém → chặn; mock → chặn; lệch xa không `confirm` → `need_confirm`; gửi lại cùng `client_uuid` → không ghi trùng.

**Phần C:**
- Tạo KH thiếu `contact_name` → lỗi rõ; thiếu `segment` → lỗi rõ (cả `create_customer` lẫn `create_full`).
- 🔺 **Test chống chặn oan:** KH **đã có** `contact_name`+`segment` → sửa **mỗi SĐT** (changes không chứa 2 trường đó) → **PHẢI LƯU ĐƯỢC**.
- KH **chưa có** `segment` → sửa mà không cung cấp → **CHẶN** với lỗi rõ.
- `customer_request_edit` chặn **ngay lúc sale gửi**, không phải chờ `approve()`.
- 🔺 **Test import MIỄN TRỪ:** `import_points` với file **không có** cột Chủ cửa hàng / Nhóm KH → **vẫn import thành công**.

**Chung:**
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit tách: `fix(route): guard tuyến đọc từ rt.* thay vì bt_saleman_route`, `fix(route): KPI K2 + dashboard + panel điểm bán đọc tuyến từ rt.*`, `fix(route): guard check-in update_customer_coords — cửa sổ 12h + checkin_not_synced`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **xác nhận `grep -rn "getModel('bt.saleman.route')" modules/` chỉ còn DUY NHẤT chỗ GHI ở `rt.route.line.js`** + nêu rõ tên tham số `visit_client_uuid` và các `reason` để agent App nối đúng.

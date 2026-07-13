# Prompt — Agent BACKEND (lilog1-prod): Quét sạch 5 chỗ còn đọc bảng tuyến CŨ (`bt_saleman_route`)

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **BUG NGHIÊM TRỌNG — làm sớm.**

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Việc: **hoàn tất việc hợp nhất nguồn tuyến** — quét sạch các chỗ còn đọc bảng cũ.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/single-source-leftover` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## 🐛 BUG THỰC TẾ (user báo)
Sale bấm **Sửa KH** trên App → App hiện *"Đã gửi yêu cầu sửa (chờ duyệt)"* → nhưng **hàng đợi phê duyệt trên web admin RỖNG** (`KH mới / sửa thông tin (chờ duyệt) (0)`).

## Nguyên nhân (đã xác minh)
Đợt hợp nhất nguồn tuyến trước đây chuyển `today_route`/`routes` sang đọc thẳng **`rt_route_assignment × rt_route_line`** (nguồn sự thật duy nhất). Nhưng **5 chỗ khác VẪN đọc bảng cũ `bt_saleman_route`**:

```js
// rt.mobile.js:200 — guard của customer_request_edit
const Route = this.db.getModel('bt.saleman.route');   // ← BẢNG CŨ
const inRoute = await Route.first([['saleman_id','=',this.user.id], ['customer_id','=',arg.customer]]);
if (!inRoute) throw new Error('Khách hàng không thuộc tuyến của bạn');
```

KH **có** trong tuyến theo `rt.*` (nên App hiển thị được) nhưng **bảng cũ không có** (cầu nối `syncBtRoute` là best-effort, **nuốt lỗi**) → BE ném lỗi → **draft KHÔNG được tạo** → hàng đợi duyệt rỗng.

## 5 chỗ phải sửa (đã định vị chính xác)
| File:dòng | Chức năng | Hậu quả nếu để nguyên |
|---|---|---|
| `modules/route/models/rt.mobile.js:200` | guard `customer_request_edit` | **Bug user đang báo** — không gửi được yêu cầu sửa |
| `modules/route/models/rt.mobile.js:79` | guard `update_customer_coords` ("KH thuộc tuyến") | **Sẽ hỏng y hệt** — không cập nhật được toạ độ |
| `modules/btnet/models/bt.saleman.js:158` | KPI **K2** "tỷ lệ KH active trong tuyến" | Số KPI **sai** |
| `modules/route/models/rt.dashboard.js:168` | Dashboard "điểm bán trong tuyến hôm nay" | Số dashboard **sai** |
| `modules/route/models/rt.customer.ext.js:864` | Panel điểm bán → tab **Tuyến** | **Thiếu tuyến** của KH |

⚠️ **NGOẠI LỆ — KHÔNG sửa:** `modules/route/models/rt.route.line.js:82` (`syncBtRoute`) — chỗ này **GHI** vào bảng cũ (cầu nối), giữ nguyên cho tới khi làm B5 (drop bảng).

---

## Việc

### BE-1 · Viết helper DÙNG CHUNG (đọc từ nguồn sự thật rt.*)
Đặt trong `modules/route/lib/` (vd `route_membership.js`), tái dùng logic đã có ở `bt.saleman._rt_route_context()`:

```js
/** KH có thuộc tuyến của sale không (theo rt.* — nguồn sự thật). */
async function isCustomerInSalemanRoute(db, salemanId, customerId, date)

/** Tất cả customerId thuộc tuyến của 1 sale (dùng cho KPI K2). */
async function customersOfSaleman(db, salemanId, date)

/** Map saleman → Set(customerId) theo ngày (dùng cho dashboard). */
async function routeCustomersByDay(db, dayOfWeek)

/** Các tuyến (mã/tên + NV) mà 1 KH thuộc về (dùng cho panel điểm bán). */
async function routesOfCustomer(db, customerId)
```
**Nguyên tắc:** đọc `rt_route_assignment` (lọc hiệu lực `from_date`/`to_date`) × `rt_route_line` (`active = true`) × `rt_route` (`active`, `unlimited`, `visit_weekdays`), chiếu ngày bằng `lib/route_bridge` (`daysOf`/`selectLinesForDay`) như `today_route` đang làm.

### BE-2 · Thay 5 chỗ trên sang dùng helper
- ⚠️ **Kiểm tra tuyến phải NHẤT QUÁN với `today_route`**: nếu App **thấy** KH trong tuyến hôm nay thì guard **PHẢI cho qua**. Lệch nhau là sinh đúng bug này.
- Guard `customer_request_edit` + `update_customer_coords`: dùng `isCustomerInSalemanRoute()`. **Không giới hạn "hôm nay"** — KH thuộc **bất kỳ ngày nào** trong tuyến của sale đều hợp lệ (sale sửa KH của mình, không nhất thiết đúng ngày ghé).
- KPI K2 / dashboard / panel điểm bán: dùng các helper tương ứng.

### BE-3 · KHÔNG để lỗi im lặng nữa
- Cầu nối `syncBtRoute` đang `catch → log.warn → return 0` (nuốt lỗi) → chính là thứ khiến bảng cũ lệch mà không ai biết. **Nâng mức log lên `error`** kèm `routeId` để còn truy được. (Chưa gỡ hẳn — chờ B5.)

---

## Test + DoD
- **Test tái hiện bug:** KH **có** trong `rt_route_line` (active) của tuyến sale nhưng **KHÔNG có** trong `bt_saleman_route` → `customer_request_edit` **PHẢI tạo draft thành công** (trước khi sửa thì ném lỗi).
- Test `update_customer_coords`: KH tương tự → **PHẢI qua guard** (không còn "Khách hàng không thuộc tuyến của bạn").
- **Test nhất quán:** KH nào `today_route` trả về → `isCustomerInSalemanRoute()` **phải trả true**.
- Test KPI K2 / dashboard / panel Tuyến: đọc đúng từ rt.*, số khớp với `rt_route_line`.
- Test guard vẫn chặn đúng: KH **KHÔNG** thuộc tuyến sale nào → vẫn ném "Khách hàng không thuộc tuyến của bạn".
- **Kiểm liên thông (quan trọng):** App gửi yêu cầu sửa KH → mở **`/admin/route/approvals`** → **yêu cầu HIỆN RA** trong "KH mới / sửa thông tin (chờ duyệt)".
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit: `fix(route): guard tuyến đọc từ rt.* thay vì bt_saleman_route (sửa bug không tạo được draft)`, `fix(route): KPI K2 + dashboard + panel điểm bán đọc tuyến từ rt.*`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **xác nhận `grep -rn "getModel('bt.saleman.route')" modules/` chỉ còn DUY NHẤT chỗ GHI ở `rt.route.line.js` (syncBtRoute)**.

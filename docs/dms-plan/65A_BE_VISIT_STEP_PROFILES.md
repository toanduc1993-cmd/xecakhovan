# Prompt — Agent BACKEND (lilog1-prod): Cấu hình bước viếng thăm CHUNG (hiện/ẩn · bắt buộc · thứ tự) + màn admin + sync

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **THUẦN BE**. Đọc `docs/dms-plan/65_DESIGN_VISIT_STEP_PROFILES.md` trước.
> Phạm vi: **một cấu hình chung cho MỌI khách hàng** (chưa phân theo loại KH — đã hoãn). App tiêu thụ ở 65B.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). **Không đoán, khảo sát code thật.**

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/visit-steps-config` — xác nhận nhánh.
- KHÔNG commit thẳng prod/dev. KHÔNG tự xoá nhánh.

## Bước 0.1 — Khảo sát (báo lại TRƯỚC khi sửa)
- `route.required_steps`: đọc/dựng ở `modules/route/lib/settings.js` (`buildRules`, default `["checkin","checkout"]`).
- Rules gửi App: `rt.mobile._rules()` (bootstrap + delta).
- Màn cấu hình mẫu cùng kiểu 1-setting: `controller.visit_time`/`visit_time_save` + view `settings/visit-time`; menu ở `index.js` (`rt-settings-group`).
- Catalog bước hợp lệ (khớp App): `checkin · order · display_photo · stock_check · note · checkout`.

---

## Việc 1 — Mô hình dữ liệu cấu hình bước

### 1A · Setting `route.visit_steps`
- Thêm vào `DEFAULT_SETTINGS` (`lib/settings.js`), datatype `json`. Cấu trúc: **mảng có thứ tự** `[{step, present, required}]` (xem 65_DESIGN). Mặc định = 6 bước, present tất cả, required = giống hành vi hiện tại (`checkin, display_photo, stock_check, checkout` bắt buộc; `order, note` tuỳ chọn) — **KHÔNG đổi trải nghiệm khi chưa ai cấu hình**.

### 1B · Helper chuẩn hoá (dùng chung đọc + ghi)
- Chuẩn hoá một mảng `visit_steps`: **ép `checkin` và `checkout` luôn `present:true, required:true`**; loại `step` lạ; khử trùng; `required:true` mà `present:false` → set `present:true` (bước bắt buộc phải hiện). Giữ thứ tự người dùng đặt (checkin đầu, checkout cuối nếu người dùng vô tình xê dịch — **ép checkout về cuối**).

### 1C · `buildRules` — phơi `visit_steps`, giữ tương thích
- `buildRules` trả thêm `visit_steps` (parse an toàn qua helper 1B; hỏng → dựng từ `required_steps`).
- **GIỮ `required_steps`** đồng bộ 2 chiều: khi có `visit_steps`, `required_steps` = các `step` có `present && required` (đúng thứ tự). Khi chưa có `visit_steps`, dựng `visit_steps` từ `required_steps` (present tất cả bước mặc định, required theo `required_steps`). Không để hai nguồn mâu thuẫn.

---

## Việc 2 — Màn cấu hình "Các bước viếng thăm"

- Thêm `controller.visit_steps` (GET) + `visit_steps_save` (POST), route `/settings/visit-steps`, menu `rt-settings-group` text **"Các bước viếng thăm"**, quyền `MANAGE` — **bám đúng khuôn `visit_time`**.
- UI: bảng 6 bước. Mỗi dòng: tên bước · checkbox **Hiện** · checkbox **Bắt buộc** · **thứ tự** (ô số, hoặc nút lên/xuống — không cần drag phức tạp).
- ⚠️ `checkin` và `checkout`: **checkbox Hiện + Bắt buộc khoá (disabled, luôn tick)**, ghi rõ "bắt buộc, không thể tắt".
- Validate server (không tin client): ép checkin/checkout; `required ⇒ present`; step hợp lệ. Lưu qua helper 1B.
- ⚠️ **Kiểm `res.body.ok`** trước khi báo thành công (BE trả 200 kèm `{ok:false}` — tránh báo thành công giả, lỗi cũ ở màn Phê duyệt).

---

## Việc 3 — Sync rules mang `visit_steps`
- `_rules()` đã gọi `buildRules` → tự có `visit_steps` sau 1C. **Xác nhận** payload sync **bootstrap + delta** đều chứa cả `visit_steps` lẫn `required_steps`.

---

## Test + DoD
- 🔺 `buildRules` hai chiều: có `visit_steps` → `required_steps` = `present && required`; chỉ có `required_steps` → dựng `visit_steps` mặc định đúng. Không lệch.
- 🔺 Helper chuẩn hoá: input tắt `checkin`/`checkout` → **ép lại** present+required; `required` mà `present:false` → present=true; step lạ bị loại; checkout luôn cuối.
- Màn cấu hình: đổi hiện/bắt buộc/thứ tự → đọc lại đúng; checkin/checkout không tắt được; lưu kiểm `ok`.
- **Không phá luồng cũ**: chưa cấu hình → `visit_steps` mặc định = trải nghiệm y hệt hiện tại.
- Sync bootstrap + delta có `visit_steps` + `required_steps`.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Commit tách theo Việc. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + xác nhận (1) required_steps vẫn tương thích App cũ, (2) sync mang visit_steps, (3) checkin/checkout khoá cứng.

---

## KẾT QUẢ BE (2026-08-19, nhánh `route/visit-steps-config`, base `prod` 254fc2b7)

**Quyết định lệch prompt (báo rõ):** default `visit_steps` KHÔNG seed cứng "display_photo/stock_check bắt buộc" mà **dựng từ `route.required_steps` hiện hành** (code default = `["checkin","checkout"]`, F9/QD-16 pilot; DB prod nếu đã tuỳ chỉnh thì theo DB). Lý do: `install()` seed setting `write_only` (chỉ insert khi thiếu) — seed cứng sẽ đổi hành vi nếu DB đã tuỳ chỉnh `required_steps`. Setting `route.visit_steps` seed `_value:''` = "chưa cấu hình". → **Trải nghiệm y hệt hiện tại cho tới khi admin lưu màn cấu hình.**

| Việc | Commit | Nội dung |
|---|---|---|
| 1 | 65A.1 | `lib/settings.js`: `VISIT_STEP_CATALOG` (6 bước, không `sync`), `LOCKED_STEPS`, `normalizeVisitSteps` (loại step lạ, khử trùng, required⇒present, checkin/checkout ép present+required, bù step thiếu dạng ẩn, checkin đầu · checkout cuối, giữ thứ tự user), `visitStepsFromRequired`, `requiredFromVisitSteps`; `buildRules` trả `visit_steps` + `required_steps` DẪN XUẤT (có visit_steps) / dựng ngược (chưa có). 13 test. |
| 2 | 65A.2 | `controller.visit_steps` / `visit_steps_save`, view `visit-steps.pug` (bảng 6 bước, checkbox Hiện/Bắt buộc, nút ▲▼, checkin/checkout disabled + badge "bắt buộc, không thể tắt", JS required⇒present), route `/settings/visit-steps`, menu "Các bước viếng thăm" (MANAGE). Server ghi cả `route.visit_steps` + `route.required_steps` dẫn xuất. Input hỏng → `?err=` không ghi. 7 test. |
| 3 | 65A.3 | Test sync: bootstrap + delta `rules` mang `visit_steps` + `required_steps` (không cần đổi code — `_rules()` dùng chung `buildRules`). 3 test. |

**Xác nhận:** (1) `required_steps` vẫn có trong rules, dẫn xuất từ visit_steps → App cũ + `rt.visit.close` tương thích; (2) sync bootstrap + delta mang `visit_steps`; (3) checkin/checkout khoá cứng ở cả helper (đọc/ghi) lẫn UI.
**Test:** route + btnet 712/712 pass; `npm run lint` 0 error (12 warning có sẵn ngoài phạm vi).
**Chưa làm (ngoài scope):** phân bộ bước theo loại KH (hoãn theo 65_DESIGN); App tiêu thụ ở 65B.

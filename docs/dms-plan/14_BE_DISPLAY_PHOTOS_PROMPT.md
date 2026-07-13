# Prompt — Agent BACKEND: Cấu hình động loại ảnh trưng bày (chạy TRƯỚC App)

> Copy khối dưới dán vào Claude Code tại project **lilog1-prod**.

---

Bạn là agent Backend dự án Đi tuyến (Lilog, nhánh DMS). Thêm cấu hình động cho danh sách "loại ảnh trưng bày" để App đọc qua rules. KHÔNG đổi schema lưu trữ.

## 0. Đọc & xác nhận
- Đọc `docs/dms-plan/13_DISPLAY_PHOTOS_GUIDE.md` (PHẦN BE). Xác nhận `git branch --show-current` = DMS.
- Nền: `rt.visit/save_step` lưu `payload` (JSONB) → ảnh phân loại `photos_by_type` được App nhúng trong payload, đã đủ chỗ lưu, KHÔNG cần migration.

## Việc 1 — Thêm setting `route.display_photo_types`
- File `modules/route/lib/settings.js`, thêm vào `DEFAULT_SETTINGS`:
```js
{ id: 'route.display_photo_types', name: 'Loại ảnh trưng bày cần chụp', datatype: 'json',
  _value: JSON.stringify([
    { key:'storefront',       label:'Ảnh trước cửa điểm bán (biển hiệu, toàn cảnh)', required:true },
    { key:'before_display',   label:'Ảnh trước khi trưng bày',                       required:true },
    { key:'after_display',    label:'Ảnh sau khi trưng bày',                         required:true },
    { key:'inventory_record', label:'Ảnh biên bản kiểm kê hàng hóa',                 required:true },
  ]) },
```

## Việc 2 — Đưa vào `buildRules`
- Trong `buildRules(...)` (cùng file) thêm field:
```js
display_photo_types: parseJson(get('route.display_photo_types'), []),
```
- Đảm bảo field này nằm trong object `rules` trả về của `sync_bootstrap` và `sync_delta` (rules đi qua `lib/sync.js buildBootstrap`). KHÔNG cần sửa App-facing gì khác — App đọc qua `rules.rawJson`.

## Việc 3 — Màn admin quản lý loại ảnh (menu "Cài đặt" của module) — theo guide PHẦN B4
- Route: `rt.get('rt-display-photos', '/settings/display-photos', controller.display_photos)` + `rt.post('rt-display-photos-save', '/settings/display-photos', controller.display_photos_save)`.
- Menu: thêm `{ parent:'rt-settings-group', id:'rt-display-photos', url:'rt-display-photos', text:'Loại ảnh viếng thăm', p:p.MANAGE }` vào `nav.register(...)` (nhóm **Cài đặt** đã có sẵn).
- Controller `display_photos` (render form từ `res.setting` `route.display_photo_types`) + `display_photos_save` (parse `types_json`, validate key a-z0-9_/không trùng/không rỗng, ghi đè `Setting.write` — KHÔNG write_only). Xem code mẫu B4.3.
- View `modules/route/views/display-photos.pug`: bảng key/label/bắt buộc + thêm/xoá dòng + hidden `types_json` (xem B4.4). Banner "Đã lưu" khi `?saved=1`.

## Việc 4 — Test + tài liệu
- `modules/route/test/test_lib.js` (buildRules): xác nhận `rules.display_photo_types` đúng 4 phần tử mặc định + override từ raw setting.
- Test controller `display_photos_save`: bỏ dòng rỗng, chặn key trùng/sai định dạng, ghi đúng `res.setting`.
- Cập nhật `REVIEW_BE.md` §2.11: `rules` nay có `display_photo_types`; shape `save_step(step='display_photo').payload = { note, photos_by_type:{<key>:<file_id>} }`.

## (KHÔNG làm trừ khi được yêu cầu)
- B2 (server kiểm bắt buộc đủ ảnh trong save_step) và B3 (báo cáo theo loại ảnh) — để sau.

## DoD
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh; `npm run lint` sạch; `npm run dev` lên menu "Cài đặt → Loại ảnh viếng thăm" sửa/lưu được.
- Commit: `feat(route): cấu hình động display_photo_types trong rules (B1)` + `feat(route): màn admin Loại ảnh viếng thăm (B4)` lên nhánh DMS.
- Kết thúc: xác nhận (1) `sync_bootstrap` trả `rules.display_photo_types`; (2) sửa ở menu Cài đặt → lưu vào `res.setting` → App nhận qua sync.

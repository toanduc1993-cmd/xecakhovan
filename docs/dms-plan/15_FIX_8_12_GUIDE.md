# Hướng dẫn xử lý phản hồi test #8–#12 (module "Quản lý đi tuyến")

> Nguồn: `Phan_tich_phan_hoi_test_DMS_chi_Van.docx`. Nhánh DMS. Chủ yếu BE; #12 có thêm phần App.
> Nguyên tắc: dữ liệu cần thiết đều đã có sẵn trong model — phần lớn là **thêm cột/định dạng** + **1 màn setting** + **1 ràng buộc check-out**.

---

## #8 — Lịch sử thay đổi tuyến: thời gian tiếng Việt
**Hiện trạng:** `views/audit.pug` in `td= log.created_at` dạng thô (ISO/UTC).
**Sửa (BE):**
- `controller.js → ctrl.audit`: map logs, thêm trường đã format giờ VN (UTC+7, VN không có DST nên `utcOffset(7)` là đủ — không cần moment-timezone):
```js
const moment = require('moment');
const logs = (await Log.search([['category','LIKE','route']], { orderBy:'created_at DESC', limit:200 }))
  .map(l => ({ ...l, created_at_vi: moment(l.created_at).utcOffset(7).format('DD/MM/YYYY HH:mm:ss') }));
res.render('route:audit', { logs });
```
- `views/audit.pug`: đổi `td= log.created_at` → `td= log.created_at_vi`. Rà các nhãn cột cho thuần Việt.
- **Áp dụng tương tự** mọi chỗ in datetime thô server-side trong module (vd assignment/timesheet nếu còn).
**Test:** controller trả `created_at_vi` đúng định dạng.

---

## #9 — Quản lý điểm bán: lịch sử tạo/sửa/người cập nhật
**Hiện trạng:** `rt.customer.ext.points()` dựng `rows` theo `columns`; chưa có ngày tạo/sửa/người cập nhật.
**Sửa (BE):**
- `models/rt.customer.ext.js`:
  - Trong `points()` query đã có `wh.customer` (`*` gồm `created_at`,`updated_at`). Trong `buildPointRows(...)` thêm khoá:
    - `'Ngày tạo'`: format VN `created_at`.
    - `'Cập nhật'`: format VN `updated_at`.
    - `'Người cập nhật'`: nếu `wh.customer` có cột `updated_by` → dùng; nếu không → lấy từ `sys.log` (bản ghi mới nhất `category` liên quan customer + `objectid=id`) theo lô. *(Nếu join sys_log nặng, đợt này để "—" và bổ sung sau.)*
- `views/points.pug`: thêm vào mảng Vue `columns` các tên `'Ngày tạo'`, `'Cập nhật'`, `'Người cập nhật'` (đúng tên khoá ở `buildPointRows`).
**Test:** `points()` trả rows có các khoá mới, định dạng VN.

---

## #10 — Trạng thái Active/Lock  → **GẦN NHƯ ĐÃ ĐẠT**
**Hiện trạng:** danh sách Điểm bán ĐÃ có cột **'Trạng thái'** (trong `columns`) + form sửa có `status` (Đang hoạt động/Ngừng hoạt động).
**Việc còn lại (nhỏ):** đảm bảo giá trị cột hiển thị chữ rõ ("Đang hoạt động"/"Ngừng hoạt động" thay vì active/inactive). Không cần thêm cột mới. → Có thể gộp khi làm #9/#11.

---

## #11 — Quản lý điểm bán: viếng thăm gần nhất + định vị
**Hiện trạng:** chưa hiển thị; dữ liệu CÓ (`bt_saleman_checkin`/`rt_visit`.checkin_at; `res.address`.lat/lng).
**Sửa (BE):**
- `models/rt.customer.ext.js → points()`:
  - Thêm field lat/lng vào query address (`'address.lat','address.lng'`).
  - Thêm 1 truy vấn theo lô `custIds`: lần check-in gần nhất mỗi KH (MAX `checkin_at` từ `bt_saleman_checkin` GROUP BY `customer_id`).
  - `buildPointRows`: thêm khoá `'Lần thăm gần nhất'` (format VN hoặc "Chưa thăm") và `'Định vị'` (`lat, lng` hoặc link bản đồ; trống nếu thiếu toạ độ).
- `views/points.pug`: thêm `'Lần thăm gần nhất'`, `'Định vị'` vào `columns` (cân nhắc render link bản đồ ở cột Định vị).
**Test:** KH có/không check-in → cột hiển thị đúng.

---

## #12 — Thời gian viếng thăm tối thiểu (MÀN SETTING + ép check-out)
**Hiện trạng:** setting `route.min_minutes_at_point` (=3) ĐÃ có nhưng **KHÔNG được áp ở `rt.visit/close`**; chưa có màn cho user tự cài.

### 12A · Màn Setting trong menu "Cài đặt" (bám pattern B4 display-photos)
- **Setting mới** (`lib/settings.js → DEFAULT_SETTINGS`): cờ chế độ áp dụng
```js
{ id:'route.min_visit_enforce', name:'Khi chưa đủ thời gian tối thiểu lúc check-out', datatype:'string', _value:'warn' }, // 'warn' | 'block'
```
  và đưa vào `buildRules`: `min_visit_enforce: String(get('route.min_visit_enforce')||'warn')`. (`min_minutes_at_point` đã có trong rules.)
- **Route** (`index.js`): `rt.get('rt-visit-time','/settings/visit-time',controller.visit_time)` + `rt.post('rt-visit-time-save','/settings/visit-time',controller.visit_time_save)`.
- **Menu** (`nav.register`, nhóm Cài đặt): `{ parent:'rt-settings-group', id:'rt-visit-time', url:'rt-visit-time', text:'Thời gian viếng thăm', p:p.MANAGE }`.
- **Controller** (`controller.js`):
```js
ctrl.visit_time = async function (req, res) {
    const S = req.db.getModel('res.setting', { user: req.user });
    res.render('route:visit-time', {
        min: parseInt(await S.readStr('route.min_minutes_at_point'), 10) || 0,
        max: parseInt(await S.readStr('route.max_minutes_at_point'), 10) || 0,
        enforce: (await S.readStr('route.min_visit_enforce')) || 'warn',
        saved: req.query.saved === '1',
    });
};
ctrl.visit_time_save = async function (req, res) {
    const min = Math.max(0, parseInt(req.body.min, 10) || 0);
    const max = Math.max(0, parseInt(req.body.max, 10) || 0);
    if (max && min > max) throw new Error('Thời gian tối thiểu không được lớn hơn tối đa');
    const enforce = req.body.enforce === 'block' ? 'block' : 'warn';
    const S = req.db.getModel('res.setting', { user: req.user });
    await S.write({ id:'route.min_minutes_at_point', _value:String(min), category:'route', module:'route', datatype:'number', name:'Thời gian tối thiểu tại điểm (phút)' });
    await S.write({ id:'route.max_minutes_at_point', _value:String(max), category:'route', module:'route', datatype:'number', name:'Thời gian tối đa tại điểm (phút)' });
    await S.write({ id:'route.min_visit_enforce', _value:enforce, category:'route', module:'route', datatype:'string', name:'Chế độ ép thời gian tối thiểu' });
    res.redirect(root.prefix + '/settings/visit-time?saved=1');
};
```
- **View** `views/visit-time.pug`: form 3 trường — Thời gian tối thiểu (số, phút), Thời gian tối đa (số, phút), và lựa chọn **"Khi chưa đủ tối thiểu lúc check-out"**: ⦿ Chỉ cảnh báo (warn) / ⦿ Chặn check-out (block). Banner "Đã lưu" khi `?saved=1`. (Layout giống `display-photos.pug`.)

### 12B · Ép ở BE `rt.visit/close`
- Trong `models/rt.visit.js → close()`, sau khi tính `duration`:
```js
const min = rules.min_minutes_at_point || 0;
const enforce = rules.min_visit_enforce || 'warn';
if (min > 0 && duration < min) {
    if (enforce === 'block') {
        throw new Error(`Chưa đủ thời gian tối thiểu tại điểm (${duration}/${min} phút). Vui lòng ở lại đủ thời gian rồi check-out.`);
    }
    // warn: vẫn đóng nhưng đính cảnh báo
    var under_min = true;
}
// ... write như cũ; trả thêm khi warn:
return { id: rec.id, status: this.STATUS.DONE, duration_minutes: duration,
         ...(typeof under_min !== 'undefined' ? { warning: 'under_min', min_minutes: min } : {}) };
```
- **Test:** duration < min + block → throw, KHÔNG đóng; + warn → đóng kèm `warning:'under_min'`; duration ≥ min → đóng bình thường.

### 12C · App (sau khi BE thêm `min_visit_enforce` vào rules)
- Đọc `min_minutes_at_point` + `min_visit_enforce` từ rules (qua `rawJson`).
- Tại bước Check-out (`visit_flow`): tính `elapsed = now − checkin_at`.
  - **block:** disable nút "Check-out" tới khi `elapsed ≥ min`, hiện đếm ngược "Còn N phút mới được check-out".
  - **warn:** cho check-out, nhưng nếu `elapsed < min` → dialog xác nhận "Bạn mới ở điểm X phút (< Y). Vẫn check-out?".
- Xử lý phản hồi BE: nếu `close` trả lỗi (block) → hiện thông báo, giữ viếng thăm mở; nếu `result.warning=='under_min'` → toast cảnh báo.

---

## Thứ tự & DoD
- **BE đợt này:** #8, #9, #11, #12 (12A setting + 12B close). #10 chỉ refine nhãn (gộp vào #9/#11).
- **App:** #12C — làm sau khi BE đưa `min_visit_enforce` vào rules.
- **DoD BE:** `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch + `npm run dev` lên: audit hiển thị giờ VN, Điểm bán có cột mới, menu **Cài đặt → Thời gian viếng thăm** lưu được, check-out bị chặn/cảnh báo đúng chế độ.
- **DoD App:** `flutter analyze`/`flutter test` xanh; test thiết bị: block disable nút + đếm ngược, warn hiện dialog.
- **Ước lượng:** BE ~1–1.5 ngày; App (#12C) ~0.5 ngày.

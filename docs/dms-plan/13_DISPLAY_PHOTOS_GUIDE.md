# Hướng dẫn điều chỉnh: Bước "Chụp trưng bày" — phân loại ảnh + xem lại/chụp lại

> Phạm vi: App (chính) + BE (tuỳ chọn). Nhánh DMS. Liên quan F9 (bước viếng thăm), QD-09 (camera-only).
> Yêu cầu nghiệp vụ: ở bước chụp trưng bày, chia thành **4 loại ảnh cần chụp**; sau khi chụp, **hiển thị ảnh để user xem lại, có thể chụp lại**.

## 0. Bối cảnh code hiện tại

- App: `lib/screens/visit/steps/display_step.dart` — hiện cho thêm N ảnh (camera) + 1 ghi chú, không phân loại, không xem lại/chụp lại. Lưu qua `VisitService.saveStep(step: displayPhoto, photoContext: 'display')`.
- App outbox: `lib/sync/outbox_enqueuer.dart` + `outbox_dispatcher.dart`. **Quan trọng:** `_resolveValue` resolve `@file:<uuid>` → `file_id` thật **đệ quy trong cả Map/List của payload** (`outbox_dispatcher.dart:159-189`). → Có thể nhúng map ảnh-theo-loại vào `payload` mà vẫn được resolve đúng.
- BE: `rt.visit/save_step` (`modules/route/models/rt.visit.js`) lưu `payload` (JSONB) + `photos` (JSONB). Cột linh hoạt → **không cần đổi schema để lưu ảnh phân loại**.

## 1. Bốn loại ảnh (chuẩn nghiệp vụ)

| key | Nhãn hiển thị | Bắt buộc |
|---|---|---|
| `storefront` | Ảnh trước cửa điểm bán (biển hiệu, toàn cảnh bên ngoài) | ✔ |
| `before_display` | Ảnh trước khi trưng bày | ✔ |
| `after_display` | Ảnh sau khi trưng bày | ✔ |
| `inventory_record` | Ảnh chụp biên bản kiểm kê hàng hóa tại điểm bán | ✔ |

---

# PHẦN APP (việc chính)

## A1. Định nghĩa loại ảnh — LẤY ĐỘNG TỪ BE (không hardcode)

> **Quyết định: cấu hình động từ BE** (để sau đổi danh sách không phải phát hành app). **KHÔNG cần migration drift** vì bảng `rules` đã có sẵn cột `rawJson` lưu nguyên object rules (`sync_service.dart:` ghi `rawJson: Value(jsonEncode(rules))`).

- **File mới:** `lib/models/display_photo_type.dart`
```dart
class DisplayPhotoType {
  final String key; final String label; final bool required;
  const DisplayPhotoType(this.key, this.label, {this.required = true});
  factory DisplayPhotoType.fromJson(Map<String, dynamic> j) => DisplayPhotoType(
        j['key'] as String, (j['label'] ?? j['key']) as String,
        required: (j['required'] as bool?) ?? true);
}
// fallback khi rules chưa có (offline lần đầu / BE chưa cấu hình)
const kDefaultDisplayPhotoTypes = <DisplayPhotoType>[
  DisplayPhotoType('storefront', 'Ảnh trước cửa điểm bán (biển hiệu, toàn cảnh)'),
  DisplayPhotoType('before_display', 'Ảnh trước khi trưng bày'),
  DisplayPhotoType('after_display', 'Ảnh sau khi trưng bày'),
  DisplayPhotoType('inventory_record', 'Ảnh biên bản kiểm kê hàng hóa'),
];
```
- **Đọc từ rules** (thêm vào `VisitService`, đọc `rawJson` — KHÔNG cần cột mới):
```dart
Future<List<DisplayPhotoType>> displayPhotoTypes() async {
  final rule = await _db.select(_db.ruleSet).getSingleOrNull();
  if (rule == null) return kDefaultDisplayPhotoTypes;
  try {
    final raw = jsonDecode(rule.rawJson) as Map<String, dynamic>;
    final list = raw['display_photo_types'];
    if (list is List && list.isNotEmpty) {
      return list.map((e) => DisplayPhotoType.fromJson(
          Map<String, dynamic>.from(e as Map))).toList();
    }
  } catch (_) {}
  return kDefaultDisplayPhotoTypes;
}
```
> `display_step` gọi `displayPhotoTypes()` lúc init để dựng các thẻ động (thay vì hardcode). Fallback đảm bảo app vẫn chạy khi rules chưa kịp đồng bộ.

## A2. Viết lại `display_step.dart`
- State: `final Map<String, String> _photoByType = {};` (key loại → đường dẫn ảnh local đã chụp).
- Mỗi loại render 1 **thẻ (card)**:
  - Nhãn loại + chip "Bắt buộc".
  - **Chưa có ảnh:** nút "📷 Chụp ảnh" → `_picker.pickImage(source: ImageSource.camera, imageQuality: 90)` (CHỈ camera — giữ QD-09, KHÔNG `ImageSource.gallery`).
  - **Đã có ảnh (xem lại):** hiển thị **thumbnail** `Image.file(File(path))` ngay trên thẻ; nút "Chụp lại" (mở camera ghi đè) + chạm thumbnail để mở **xem full màn hình** (`InteractiveViewer` + `Image.file`), trong đó cũng có nút "Chụp lại".
- Giữ ô "Ghi chú trưng bày" (tuỳ chọn).
- Nút **"Lưu trưng bày"**: chỉ bật khi **đủ ảnh các loại bắt buộc**; nếu thiếu, disable và hiện dòng nhắc "Còn thiếu: <nhãn các loại chưa chụp>".

Khung gợi ý cho 1 thẻ:
```dart
Widget _typeCard(DisplayPhotoType t) {
  final path = _photoByType[t.key];
  return Card(child: Padding(padding: const EdgeInsets.all(12), child: Column(
    crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [Expanded(child: Text(t.label, style: const TextStyle(fontWeight: FontWeight.w600))),
        if (t.required) const Chip(label: Text('Bắt buộc'))]),
      const SizedBox(height: 8),
      if (path == null)
        OutlinedButton.icon(onPressed: () => _capture(t.key),
          icon: const Icon(Icons.photo_camera), label: const Text('Chụp ảnh'))
      else Row(children: [
        GestureDetector(onTap: () => _viewFull(t.key),
          child: ClipRRect(borderRadius: BorderRadius.circular(8),
            child: Image.file(File(path), width: 84, height: 84, fit: BoxFit.cover))),
        const SizedBox(width: 12),
        TextButton.icon(onPressed: () => _capture(t.key),
          icon: const Icon(Icons.refresh), label: const Text('Chụp lại')),
      ]),
    ])));
}

Future<void> _capture(String key) async {
  final x = await _picker.pickImage(source: ImageSource.camera, imageQuality: 90);
  if (x != null && mounted) setState(() => _photoByType[key] = x.path);
}
```
> Lưu ý: dùng đúng `File` (import `dart:io`). Nếu app có bước nén ảnh trước upload, nén tại thời điểm `_capture` cho nhất quán với check-in.

## A3. Lưu — `VisitService`
Thêm method (hoặc mở rộng `saveStep`) gửi ảnh **theo loại** trong `payload`, tái dùng plumbing outbox hiện có:
```dart
Future<void> saveDisplayPhotos({
  required String visitUuid,
  required Map<String, String> photoByType, // key -> local path (đã nén)
  String note = '',
}) async {
  final byType = <String, String>{};
  final flat = <String>[];
  for (final e in photoByType.entries) {
    final up = await _enqueuer.enqueueUpload(localPath: e.value, context: 'display');
    final ref = OutboxEnqueuer.fileRef(up); // '@file:<uuid>'
    byType[e.key] = ref; flat.add(ref);
  }
  await _enqueuer.enqueue(
    type: 'visit.save_step', // dùng ĐÚNG type mà saveStep hiện đang dùng
    payload: {
      'visit': OutboxEnqueuer.ref(visitUuid), // '@ref:<visit uuid>'
      'step': VisitStep.displayPhoto.value,    // 'display_photo'
      'payload': {'note': note, 'photos_by_type': byType},
      if (flat.isNotEmpty) 'photo_ids': flat,  // giữ mảng phẳng cho tương thích cột photos
    },
  );
}
```
- `byType` chứa `@file:<uuid>` → dispatcher tự thay thành `file_id` thật (đã xác minh resolver đệ quy vào Map). Khi tới BE, `payload.photos_by_type = {storefront:'rt/2026/06/...jpg', ...}`.
- **Đối chiếu type/shape với `saveStep` hiện tại** (`visit_service.dart:156-195`): dùng cùng `type` string và cùng cách tham chiếu `visit` (`@ref`) + `step`. Chỉ KHÁC ở chỗ thêm `payload.photos_by_type`.

## A4. Test
- Widget test `display_step`: (a) nút "Lưu" disable khi thiếu loại bắt buộc; (b) sau `_capture` hiển thị thumbnail + có nút "Chụp lại"; (c) chỉ dùng `ImageSource.camera`.
- Service test: `saveDisplayPhotos` enqueue đúng số upload + payload có `photos_by_type` với `@file:` refs theo từng key.

---

# PHẦN BE

## B0. Lưu trữ — KHÔNG cần đổi
`rt.visit/save_step` đã `JSON.stringify(toJsonObject(arg.payload))` vào cột `payload` JSONB → `photos_by_type` được lưu nguyên vẹn; `photo_ids` vẫn vào cột `photos`. **Không cần migration/đổi model.**

## B1. (BẮT BUỘC — đã chốt) Cấu hình danh sách loại ảnh động
Để đổi danh sách loại ảnh mà không phải phát hành app:
- `modules/route/lib/settings.js` → thêm vào `DEFAULT_SETTINGS`:
```js
{ id: 'route.display_photo_types', name: 'Loại ảnh trưng bày cần chụp', datatype: 'json',
  _value: JSON.stringify([
    { key:'storefront', label:'Ảnh trước cửa điểm bán (biển hiệu, toàn cảnh)', required:true },
    { key:'before_display', label:'Ảnh trước khi trưng bày', required:true },
    { key:'after_display', label:'Ảnh sau khi trưng bày', required:true },
    { key:'inventory_record', label:'Ảnh biên bản kiểm kê hàng hóa', required:true },
  ]) },
```
- Trong `buildRules(...)` thêm: `display_photo_types: parseJson(get('route.display_photo_types'), [])`.
  → tự động vào `rules` của `sync_bootstrap`/`sync_delta` (App đọc qua `rawJson`, không cần cột drift mới).
- Cập nhật test `modules/route/test/test_lib.js` (buildRules) để xác nhận có `display_photo_types`.

## B4. (LÀM) Màn admin quản lý loại ảnh trưng bày — menu "Cài đặt" của module

> Thay vì sửa JSON thô ở trang settings hệ thống, dựng form thân thiện NGAY trong module "Quản lý đi tuyến", dưới nhóm menu **Cài đặt** (`rt-settings-group` đã có sẵn). Ghi vào cùng setting `route.display_photo_types` (B1) → App tự nhận qua sync.

**B4.1 · Route** (`modules/route/index.js`, cạnh các `rt.get(...)` khác):
```js
rt.get('rt-display-photos', '/settings/display-photos', controller.display_photos);
rt.post('rt-display-photos-save', '/settings/display-photos', controller.display_photos_save);
```

**B4.2 · Menu** — thêm vào `nav.register([...])`, trong nhóm `rt-settings-group` (quyền MANAGE vì là cấu hình):
```js
{ parent: 'rt-settings-group', id: 'rt-display-photos', url: 'rt-display-photos', text: 'Loại ảnh viếng thăm', p: p.MANAGE },
```

**B4.3 · Controller** (`modules/route/controller.js`):
```js
ctrl.display_photos = async function (req, res) {
    const Setting = req.db.getModel('res.setting', { user: req.user });
    let types = [];
    try { types = JSON.parse((await Setting.readStr('route.display_photo_types')) || '[]'); } catch (e) {}
    res.render('route:display-photos', { types, saved: req.query.saved === '1' });
};
ctrl.display_photos_save = async function (req, res) {
    let rows = [];
    try { rows = JSON.parse(req.body.types_json || '[]'); } catch (e) { throw new Error('Dữ liệu không hợp lệ'); }
    const seen = new Set(); const out = [];
    for (const r of rows) {
        const key = String(r.key || '').trim().toLowerCase();
        const label = String(r.label || '').trim();
        if (!key || !label) continue;
        if (!/^[a-z0-9_]+$/.test(key)) throw new Error(`Key không hợp lệ (chỉ a-z,0-9,_): ${key}`);
        if (seen.has(key)) throw new Error(`Key trùng: ${key}`);
        seen.add(key);
        out.push({ key, label, required: !!r.required });
    }
    const Setting = req.db.getModel('res.setting', { user: req.user });
    // ghi đè (KHÔNG write_only) → cập nhật giá trị sống; base Model tự ghi sys_log (audit)
    await Setting.write({ id: 'route.display_photo_types', _value: JSON.stringify(out),
        category: 'route', module: 'route', datatype: 'json', name: 'Loại ảnh trưng bày cần chụp' });
    res.redirect(root.prefix + '/settings/display-photos?saved=1');
};
```
> Quyền: chặn theo `p.MANAGE` (giống các action quản trị khác — nếu module có middleware kiểm quyền theo page thì gắn vào, hoặc kiểm `req.user` trong controller).

**B4.4 · View** `modules/route/views/display-photos.pug` (bám layout chung như `timesheet.pug`): bảng các loại + thêm/xoá dòng; submit gói JSON vào hidden `types_json`:
```pug
form(method="post" action=`${prefix}/settings/display-photos` onsubmit="return collect()")
  table.table#tbl
    thead: tr
      th Key (mã, không dấu)
      th Nhãn hiển thị
      th.text-center Bắt buộc
      th
    tbody
      each t in types
        tr
          td: input.form-control(name="key" value=t.key)
          td: input.form-control(name="label" value=t.label)
          td.text-center: input(type="checkbox" name="required" checked=t.required)
          td: button.btn.btn-link.text-danger(type="button" onclick="this.closest('tr').remove()") Xoá
  button.btn.btn-secondary(type="button" onclick="addRow()") + Thêm loại ảnh
  input(type="hidden" name="types_json" id="types_json")
  button.btn.btn-primary(type="submit") Lưu cấu hình
script.
  function addRow(){ /* clone 1 hàng input rỗng vào #tbl tbody */ }
  function collect(){
    const rows=[...document.querySelectorAll('#tbl tbody tr')].map(tr=>({
      key: tr.querySelector('[name=key]').value,
      label: tr.querySelector('[name=label]').value,
      required: tr.querySelector('[name=required]').checked }));
    document.getElementById('types_json').value=JSON.stringify(rows); return true;
  }
```
> Hiển thị banner "Đã lưu" khi `saved`. Thứ tự dòng = thứ tự loại ảnh hiển thị trên App. (Tuỳ chọn: nút kéo sắp xếp.)

**B4.5 · Test:** test controller `display_photos_save` — parse hợp lệ, bỏ dòng rỗng, chặn key trùng/sai định dạng, ghi đúng `res.setting`.

## B2. (Tuỳ chọn) Server kiểm bắt buộc đủ ảnh
Trong `rt.visit/save_step`, nếu `arg.step === 'display_photo'` và setting bật, kiểm `payload.photos_by_type` có đủ key `required` → thiếu thì `throw new Error('Thiếu ảnh: ...')`. *(Chỉ làm nếu muốn chặn ở server; mặc định App đã ép.)*

## B3. (Tuỳ chọn) Báo cáo theo loại ảnh
Báo cáo/viếng thăm có thể đọc `payload.photos_by_type` để hiển thị đúng "ảnh trước/sau trưng bày…". Không cần làm ngay.

---

## Tóm tắt quyết định (ĐÃ CHỐT: cấu hình động từ BE)
- **BE (B1 — làm trước):** thêm setting `route.display_photo_types` + đưa vào `buildRules` → trả trong `rules` của sync. (B2/B3 server-validate / báo cáo: tuỳ chọn, để sau.) Lưu trữ `save_step` KHÔNG đổi (JSONB).
- **App (A1–A4):** đọc danh sách loại ảnh động từ `rules.rawJson` (KHÔNG migration drift); UI mỗi loại 1 thẻ, chụp xong xem lại + chụp lại, camera-only; nút Lưu chỉ bật khi đủ loại bắt buộc; lưu `payload.photos_by_type`.
- **Hợp đồng dữ liệu mới:** `rules.display_photo_types = [{key,label,required}]`; `save_step(step='display_photo').payload = { note, photos_by_type: { <key>: <file_id> } }` + `photo_ids: [<file_id>...]`. Cập nhật REVIEW_BE §2.11 + addendum khi triển khai.
- **Thứ tự:** BE (B1) trước → App đọc rules. **Ước lượng:** BE ~0.5 ngày; App ~0.5–1 ngày.

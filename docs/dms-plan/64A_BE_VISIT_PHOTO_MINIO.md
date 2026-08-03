# Prompt — Agent BACKEND (lilog1-prod): Ảnh viếng thăm lên MinIO · Lịch sử ảnh theo điểm + export · Điểm bán đóng cửa · Chặn check-out · Lightbox

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **THUẦN BE web admin + endpoint mobile** — phần UI App làm ở prompt 64B.
> Làm theo thứ tự **Việc 1 → 5**. Mỗi việc commit tách.

---

Bạn là agent Backend dự án Đi tuyến (Lilog).

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/visit-photo-minio` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Hiện trạng (đã xác minh — KHÔNG cần rà lại)

| Thứ | Nơi / cách hiện tại |
|---|---|
| Ảnh **sản phẩm** | ✅ MinIO — `modules/system/providers/minio.js` (ADR-0003), qua `modules/product/lib/image_storage.js` |
| Ảnh **viếng thăm / check-in** | ❌ Ổ đĩa local — `rt.mobile.upload` (`modules/route/models/rt.mobile.js:378`) dùng `fs.writeFileSync` ghi vào `public/{yyyy}/{mm}/{uuid}.jpg`, trả `file_id` dạng đường dẫn tương đối |
| Ảnh trưng bày | `rt.visit.step` step=`display_photo`, cột `photos` (JSONB mảng file_id) |
| Ghép URL ảnh | `modules/route/lib/reports.js` — `photoIdOf()` + `photoUrl()`: **URL tuyệt đối (`http(s)://…`) giữ nguyên**, còn lại ghép `photo_base` + file_id |
| Hiển thị ảnh (web) | `attendance.pug`, `checkin-list.pug`, `reports.pug`, `points.pug` — đều `a(:href="photo(fid)", target="_blank")` bọc `img` |
| `rt.visit.close()` | Bắt buộc đủ bước: `missingRequiredSteps(rules.required_steps, savedSteps)` → thiếu thì ném lỗi |
| `rt.visit.open()` | Chỉ chặn trùng `client_uuid`. **KHÔNG** chặn khi sale còn viếng thăm đang mở |
| STATUS | `OPEN:0 · IN_PROGRESS:1 · DONE:2 · CANCELED:9` |
| Độ phủ | đếm **DISTINCT customer** có viếng thăm (xem module KPI/báo cáo) |

---

## Việc 1 — Ảnh viếng thăm ghi vào MinIO (ảnh mới), giữ nguyên ảnh cũ

Sửa `rt.mobile.upload` (`rt.mobile.js`):
- Sau khi nén ảnh (Jimp, giữ nguyên logic resize/quality hiện có), **nếu MinIO đã cấu hình** → `putObject` với **prefix `visits/`**, trả `file_id` = **URL public đầy đủ** (`provider.publicUrl(key)`).
  - Tái dùng provider/`image_storage` sẵn có, **đừng viết client MinIO mới**.
- **Nếu MinIO CHƯA cấu hình** → fallback ghi ổ đĩa **y như hiện tại** (không đổi hành vi khi chưa bật MinIO).
- ⚠️ **KHÔNG cần sửa `reports.js`/view để hiển thị**: `photoIdOf`/`photoUrl` đã giữ nguyên URL tuyệt đối, nên ảnh MinIO (URL đầy đủ) hiện đúng; ảnh cũ (đường dẫn tương đối) vẫn ghép `photo_base` như cũ. **Hai cơ chế sống song song.**
- **KHÔNG di trú ảnh cũ.** Ảnh cũ nằm ổ đĩa, đọc theo đường cũ. (User đã chốt: ảnh mới vào MinIO, giữ ảnh cũ.)

**DoD Việc 1:** upload khi có MinIO → file lên bucket đúng prefix `visits/`, `file_id` là URL đầy đủ, ảnh hiện đúng ở báo cáo/panel; tắt cấu hình MinIO → vẫn ghi local chạy như cũ; ảnh cũ vẫn hiển thị bình thường.

---

## Việc 2 — Ảnh ở lịch sử điểm bán (panel) + export ảnh theo điểm

### 2A · Tab Viếng thăm của panel điểm bán (`points.pug`)
- Mỗi lượt ghé hiển thị **ảnh check-in** (`rt_visit.checkin_photo`) + **ảnh trưng bày** (`rt.visit.step` step=`display_photo`, cột `photos`), cạnh giờ vào/ra + nhân viên.
- Gom ảnh theo visit **một truy vấn** (tránh N+1) — tái dùng mẫu `_display_photos(visitIds)` ở `rt.report.js`.
- Ảnh dùng **lightbox** ở Việc 5 (không mở tab mới).

### 2B · Export ảnh theo điểm bán
- Endpoint mới (vd `ctrl.export_point_photos`, quyền như báo cáo viếng thăm) → **file .zip** chứa ảnh của điểm bán đó.
- Cấu trúc trong zip: theo **từng lượt ghé**, đặt tên rõ: `{yyyy-mm-dd}_{ma_KH}_{loai}_{n}.jpg` (loai = `checkin`/`trung_bay`).
- Ảnh nguồn có thể là **URL MinIO** (tải về bằng HTTP) **hoặc file ổ đĩa** (đọc trực tiếp) — xử lý **cả hai**, ảnh nào lỗi thì bỏ qua + ghi log, KHÔNG làm hỏng cả file zip.
- Nút **"Tải ảnh điểm bán"** trong panel điểm bán → gọi endpoint, tải zip.

**DoD Việc 2:** panel điểm bán hiện ảnh check-in + trưng bày theo từng lượt; export zip có đủ ảnh (cả ảnh MinIO lẫn ảnh cũ ổ đĩa), tên file đúng quy ước, ảnh lỗi không làm hỏng zip.

---

## Việc 3 — Kết cục "Điểm bán đóng cửa" (BE)

Sale đến nơi, chụp ảnh check-in, nhưng cửa hàng đóng → không lên đơn/kiểm tồn/trưng bày được.

### 3A · Field `outcome` cho `rt.visit`
```js
outcome: { datatype: DATATYPES.STRING, label: 'Kết cục viếng thăm' }, // 'normal' | 'store_closed'
```
- Mặc định `normal`.

### 3B · `close()` cho phép đóng cửa — bỏ qua bước bắt buộc
- Thêm nhánh: khi `arg.outcome === 'store_closed'` → **BỎ QUA** kiểm `missingRequiredSteps` (đóng cửa thì không có tồn/đơn/trưng bày là đúng).
- Vẫn ghi `checkout_at`, `duration_minutes`, `status = DONE`, và **`outcome = 'store_closed'`**.
- **Bắt buộc phải có ảnh check-in** mới cho đóng cửa (đây là bằng chứng đã đến). Không có → chặn.
- Ràng buộc thời gian tối thiểu (`min_minutes_at_point`) **KHÔNG áp** cho lượt đóng cửa.

### 3C · Độ phủ + báo cáo
- ⚠️ **Lượt đóng cửa VẪN TÍNH là đã viếng thăm** (độ phủ đếm DISTINCT customer có visit → giữ nguyên, `store_closed` vẫn là một visit hợp lệ). **KHÔNG loại nó khỏi độ phủ.**
- **KHÔNG tính đơn** cho lượt này (không có đơn là đương nhiên).
- Báo cáo viếng thăm + panel: **hiển thị rõ** lượt "Điểm bán đóng cửa" (badge/nhãn), để quản lý phân biệt với lượt bình thường.

**DoD Việc 3:** đóng cửa tạo visit `DONE` + `outcome=store_closed`, không đòi bước bắt buộc, bắt buộc có ảnh check-in; độ phủ vẫn đếm lượt này; báo cáo hiện nhãn đóng cửa; lượt thường không bị ảnh hưởng.

---

## Việc 4 — Chặn cứng: phải check-out điểm trước mới mở điểm sau (BE)

Trong `rt.visit.open()`, **trước khi tạo visit mới** (sau bước idempotent `client_uuid`):
- Kiểm sale hiện đăng nhập có visit nào `status = IN_PROGRESS` không (`saleman = this.user.id`).
- Có → **ném lỗi rõ ràng, kèm tên điểm đang mở**: vd `Cần check-out điểm "{tên KH}" trước khi viếng thăm điểm mới.` + trả kèm `open_visit_id` + `open_customer_name` để App điều hướng.
- ⚠️ **Idempotent phải đặt TRƯỚC**: nếu `client_uuid` trùng một visit đang mở của **chính điểm đó** → trả lại visit cũ như hiện tại, **KHÔNG** coi là vi phạm (đây là retry, không phải mở điểm khác).
- Lượt **đóng cửa** (Việc 3) cũng đóng visit (`DONE`) → sau khi đóng cửa, sale mở điểm khác được bình thường.

**DoD Việc 4:** đang có 1 visit IN_PROGRESS → mở điểm khác bị chặn, báo đúng tên điểm đang mở; check-out (hoặc đóng cửa) điểm cũ xong → mở điểm mới OK; retry cùng client_uuid không bị chặn nhầm.

---

## Việc 5 — Xem ảnh bằng lightbox (popup tại trang), bỏ mở tab mới

Hiện bấm ảnh là `target="_blank"` → nhảy tab. Đổi thành **lightbox dùng chung**.
- Viết **một** mixin/partial dùng chung (vd `modules/route/views/lib/lightbox` hoặc mixin Vue) — **đừng mỗi màn tự chế một kiểu**.
- Hành vi: bấm ảnh → overlay tối phủ trang, hiện ảnh phóng to giữa màn; bấm nền hoặc phím **Esc** → đóng; ảnh lỗi → thông báo nhẹ, không vỡ trang.
- Áp cho **cả 4 màn**: `attendance.pug`, `checkin-list.pug`, `reports.pug`, `points.pug` (tab Viếng thăm ở Việc 2A).
- Bỏ `target="_blank"` ở các link ảnh; **giữ nguyên** các link KHÔNG phải ảnh (Google Maps, đơn hàng, công nợ… vẫn mở tab như cũ).
- Giữ `@error="onImgErr"` (xử lý ảnh hỏng) đang có.

**DoD Việc 5:** bấm ảnh ở cả 4 màn → mở popup tại trang, không nhảy tab; Esc/bấm nền đóng được; link không phải ảnh vẫn mở tab bình thường.

---

## Test + DoD chung
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- Thêm test: `upload` chọn đúng backend (MinIO khi cấu hình / local khi không); `close({outcome:'store_closed'})` bỏ qua bước bắt buộc nhưng đòi ảnh check-in; `open()` chặn khi có IN_PROGRESS và cho qua khi retry cùng uuid.
- `npm run dev` kiểm tay: upload 1 ảnh → vào bucket; panel điểm bán hiện ảnh + tải zip; đóng cửa 1 điểm; mở điểm mới khi chưa checkout → bị chặn; bấm ảnh → popup.
- Commit tách theo từng Việc. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + xác nhận: (1) ảnh cũ vẫn hiển thị sau khi bật MinIO, (2) độ phủ vẫn đếm lượt đóng cửa, (3) mixin lightbox dùng chung cho cả 4 màn.

# DMS – Realign theo Tech Spec lãnh đạo (Pilot Phú Thọ T6/2026)

> Đặt trong cả 2 repo. Bổ sung/đè lên kế hoạch `00–05` cho **phạm vi pilot**. Mục tiêu: feature parity với DMS + KPI K1–K5, cutover **01/07/2026**.
> Nguồn yêu cầu: `btnet-saleman-tech-spec-v1.docx` (Liberico, 02/06/2026).

## 1. Nguyên tắc hoà giải (đã thống nhất)

1. **Spec lãnh đạo = phạm vi ưu tiên cho pilot.** Kế hoạch `rt.*` (module "Quản lý đi tuyến") trở thành tầm nhìn dài hạn, **giữ nguyên trên nhánh DMS** nhưng KHÔNG nằm trong pilot.
2. **Adapter, không vứt code.** Endpoint App gọi theo spec là **`bt.saleman/*`** (module `btnet` sẵn có); bên trong **tái dùng logic + lib đã viết cho `rt.*`** (haversine, freq, time, settings…).
3. **Theo đúng shape spec ở các điểm "load-bearing"** cho KPI và migration: bảng `bt_saleman_checkin`, `bt_saleman_route`, và **mở rộng `wh_customer`**. Đây là nơi K5/K4/F5 đọc dữ liệu.
4. **Bỏ workflow duyệt khi tạo KH** (spec cần tạo nhanh để tính K4). `rt.customer.draft` để dành hậu pilot.
5. **Gác over-scope sau pilot** (xem mục 5): 7 bước, chấm công ca, khảo sát, ngoại tuyến, giám sát real-time, eRouting/Goong, sinh trắc học, web admin dựng tuyến, duyệt KH.
6. **Chuẩn test:** Unit ≥60% + API integration ≥40% (Liberico Engineering Standard).

## 2. Quyết định kiến trúc (ĐÃ CHỐT 02/06/2026)

> D1–D5 theo khuyến nghị. **D6: giữ bản đồ. D7: giữ chấm công ca (bổ sung ngoài spec lãnh đạo).**

| # | Quyết định | Chốt |
|---|---|---|
| D1 | Endpoint pilot đặt ở đâu | `bt.saleman/*` trong `modules/btnet/models/bt.saleman.js`, delegate sang lib chung với `route` |
| D2 | Bảng check-in | Dùng **`bt_saleman_checkin`** theo spec (K5 + ASM report + migration đọc bảng này). `rt.visit` để dành hậu pilot |
| D3 | Dữ liệu KH mới | **Mở rộng `wh_customer`** (`nhom_member`, `member_sub_type`, `created_by_saleman`, `tier`), **tạo trực tiếp không duyệt** |
| D4 | Nguồn tuyến | **Import từ DMS** vào `bt_saleman_route`; KHÔNG dùng web admin dựng tuyến cho pilot |
| D5 | KPI | Build mới `bt.saleman/kpi_report` (K1–K5 có trọng số + verdict) |
| D6 | Bản đồ | **GIỮ bản đồ trong pilot** ✅ (chốt): hiển thị điểm bán/tuyến trên bản đồ **Goong** (qua `maplibre_gl` — đã có trong pubspec). Chỉ đường deeplink Google Maps. *Lưu ý: tối ưu lộ trình eRouting vẫn gác sau pilot — chỉ giữ phần hiển thị bản đồ.* |
| D7 | Chấm công ca | **GIỮ trong pilot** ✅ (yêu cầu bổ sung, NGOÀI spec lãnh đạo). **Tái dùng `rt.attendance` đã build+test — KHÔNG rebuild.** App đã gọi sẵn `rt.attendance/*`, chỉ cần hiện lại màn chấm công. Xem Epic R-BE-7 / R-APP-7 |
| D8 | Tên module BE | **Đổi tên hiển thị → "Quản lý đi tuyến"** ✅ (id `route`, namespace `rt.*` GIỮ NGUYÊN). Cập nhật `index.js` + `auth.js` + `README.md` + `test/test_scaffold.js` |
| D9 | Ảnh khi check-in điểm bán | **BẮT BUỘC chụp ảnh** mới cho mỗi lần check-in; **chỉ chụp bằng camera, KHÔNG cho chọn ảnh từ thư viện/máy**. BE từ chối check-in nếu thiếu ảnh hoặc ảnh quá cũ (chống ảnh chụp sẵn) |

---

# PHẦN A — BACKEND (repo `lilog1-prod`, nhánh DMS)

> Bám `modules/btnet/models/bt.saleman.js`. Tái dùng lib trong `modules/route/lib/`. Mọi shape API theo spec lãnh đạo (đã trích trong mục 6).

## Epic R-BE-1 — F1 GPS Check-in  (P0 · hạn 07/06)
- **R-BE-1.1** · Migration tạo bảng `bt_saleman_checkin` đúng schema spec (saleman_id, customer_id, lat/lng DECIMAL(10,7), accuracy_m, `checkin_type` default 'customer', note, checkin_at, synced_at) + index `(saleman_id, checkin_at)`.
- **R-BE-1.2** · Method `bt.saleman/checkin`: validate; tính `distance_m` = haversine(GPS gửi, `res.address.lat/lng` của KH) — tái dùng hàm haversine đã có ở logic `rt.visit/open`; insert; **idempotent theo `client_uuid`**; nhận `checkin_type = customer | vnpost_xa`. Trả `{id, customer_id, distance_m, checkin_at}`.
- **R-BE-1.2b** · **(D9) Ảnh bắt buộc:** `photo_id` là **required** trong body — từ chối check-in nếu thiếu (`{ok:false}`). Nhận thêm `photo_taken_at`; **từ chối nếu ảnh quá cũ** (lệch > `route.checkin_photo_max_age_sec`, mặc định 180s, so với thời điểm check-in) → chống ảnh chụp sẵn/chọn từ thư viện. Lưu `photo_id` (cột ảnh) vào `bt_saleman_checkin`.
- **R-BE-1.2c** · Thêm settings: `route.checkin_photo_required=true`, `route.checkin_photo_max_age_sec=180`, `route.checkin_camera_only=true` (cờ App đọc để ép camera). Bổ sung cột `photo_id`/`photo_taken_at` vào migration `bt_saleman_checkin`.
- **R-BE-1.3** · Lịch sử check-in: thêm vào `bt.saleman/read_order`-style hoặc method `bt.saleman/checkin_history` trả 5 lần gần nhất theo KH (cho CustomerDetailScreen).
- **DoD:** test AC1–AC5 (đặc biệt AC5: K5 đếm đúng `checkin_type=vnpost_xa`/tháng) + **test từ chối check-in thiếu ảnh / ảnh quá cũ**; lint sạch.

## Epic R-BE-2 — F2 Route View  (P0 · hạn 20/06)
- **R-BE-2.0** · Migration `bt_saleman_route` (saleman_id, customer_id, day_of_week, sequence) — nguồn tuyến cho today_route (nạp bởi F5). *(Ghi chú: spec F2 nói "không cần schema mới" nhưng F5 lại insert vào `bt_saleman_route` → ta dùng bảng này làm chuẩn.)*
- **R-BE-2.1** · `bt.saleman/today_route`: trả đúng shape spec (`route_name`, `day_of_week`, `customers[]` gồm `tier`, `last_order_date`, `last_order_value`, `checkin_today`, `order_today`, `sequence`, …). Lọc theo `bt_saleman_route` của CVKD + thứ hôm nay. Tái dùng ý tưởng từ `rt.mobile/today_route` nhưng reshape.
- **R-BE-2.2** · `bt.saleman/routes`: list tuyến T2–T7 của CVKD + `customer_count` mỗi ngày.
- **R-BE-2.3** · Helper `tier` A/B/C từ lịch sử doanh số (ngưỡng cấu hình); dùng chung cho F2 + F4.
- **DoD:** test AC1–AC5 (đếm KH theo ngày, checkin_today/order_today realtime, sequence không shuffle).

## Epic R-BE-3 — F3 KPI K1–K5  (P1 · hạn 20/06)  ← *việc mới thực sự thiếu*
- **R-BE-3.1** · `bt.saleman/kpi_report` (body `[{start_date,end_date}]`): tính đúng theo spec
  - K1 (35%): SUM `sale.order.total_cost` của tôi, status≠cancelled, trong kỳ ÷ target.
  - K2 (20%): COUNT DISTINCT KH có ≥1 đơn / tổng KH trong tuyến.
  - K3 (15%): COUNT đơn combo / tổng đơn của tôi.
  - K4 (15%): COUNT KH `created_by_saleman=me` có first_order trong kỳ ÷ target.
  - K5 (15%): COUNT DISTINCT `customer_id` từ `bt_saleman_checkin` WHERE `checkin_type=vnpost_xa` trong kỳ.
  - `total_score = ΣKi×weight`; `verdict`: ≥100 Outstanding · 85–99 Good · 70–84 Satisfactory · <70 Below.
- **R-BE-3.2** · ASM view (AC5): cho tài khoản ASM xem KPI của mọi CVKD trong tuyến mình (lọc theo phân cấp/quyền).
- **DoD:** test công thức + ranh giới verdict; cross-check thủ công vs DMS.

## Epic R-BE-4 — F4 Tạo KH + nhóm N1–N4  (P1 · hạn 20/06)
- **R-BE-4.1** · Migration mở rộng `wh_customer`: `nhom_member VARCHAR(5)`, `member_sub_type VARCHAR(20)`, `created_by_saleman INTEGER` (FK res_users). *(Cân nhắc cache `tier` hoặc tính động.)*
- **R-BE-4.2** · `bt.saleman/create_customer`: **tạo trực tiếp, không duyệt**; set `created_by_saleman=me`; lưu `nhom_member`/`member_sub_type`; sinh `code`; trả `{id, code, name}`. (Bỏ luồng `rt.customer.draft` cho pilot.)
- **R-BE-4.3** · Mở rộng response `bt.saleman/customers`: thêm `nhom_member`, `member_sub_type`, `tier`; hỗ trợ filter (Tất cả / N3 GT / N4 / Rượu).
- **DoD:** test AC1–AC5 (tạo→hiện ngay, K4 nhận diện, filter, created_by đúng, validate phone/duplicate).

## Epic R-BE-5 — F5 Migration DMS → btnet-saleman  (P2 · hạn 30/06)  ← *kéo lên sớm, thay E-BE-10*
- **R-BE-5.1** · Script map DMS customers → `wh_customer.nhom_member` (theo SQL spec: VINmart/AEON/MM→N1, NPP→N2, còn lại→N3) cho KH active trong `dms_lilog_customer`.
- **R-BE-5.2** · Import route assignments `dms_visit_group` → `bt_saleman_route` (employee_id, customer_id, visit_day, sequence). Đối soát kỳ vọng **1.743**.
- **R-BE-5.3** · Verify counts + dry-run + idempotent (chạy lại không nhân đôi) + báo cáo lệch. Buffer DMS read-only tới 01/08 (rollback ≤5 phút).
- **DoD:** import dữ liệu mẫu khớp count; tài liệu rollback.

## Epic R-BE-7 — Chấm công ca (BỔ SUNG, ngoài spec lãnh đạo · D7)  (P1 · 20/06)
> Tái dùng `rt.attendance` (check_in / check_out / leave) ĐÃ build + test — **KHÔNG viết lại**. Chỉ đảm bảo phơi API + un-park.
- **R-BE-7.1** · Xác nhận `rt.attendance/check_in|check_out|leave` chạy đúng (đã có test): check-in/out ca kèm vị trí + selfie, tính `worked_minutes`, idempotent theo `client_uuid`, báo nghỉ. *(Tuỳ chọn: thêm alias mỏng `bt.saleman/attendance_*` nếu muốn nhất quán tên — không bắt buộc vì App đã gọi `rt.attendance/*`.)*
- **R-BE-7.2** · Ảnh selfie qua `rt.mobile/upload` (context=selfie) — đã có.
- **R-BE-7.3** · (Tuỳ chọn) Báo cáo chấm công đơn giản cho ASM theo kỳ (timesheet).
- **DoD:** test luồng check-in → check-out tính đúng `worked_minutes`; gửi trùng `client_uuid` → 1 bản ghi.

## Epic R-BE-9 — Viếng thăm 7 bước vào pilot (F9 · QD-16)  (P1 · 25/06)
> `rt.visit`/`rt.visit.step` ĐÃ build + test — chỉ tích hợp, KHÔNG viết lại.
- **R-BE-9.1** · **Bridge check-in:** khi `rt.visit/open` thành công, ghi đồng thời 1 bản ghi `bt_saleman_checkin` (kèm `checkin_type`, `photo_id`, cùng `client_uuid` — idempotent) + lưu liên kết visit↔checkin. K5/`checkin_today`/dashboard giữ MỘT nguồn (`bt_saleman_checkin`); K5 đếm DISTINCT customer nên không double-count.
- **R-BE-9.2** · Áp QD-09 vào `rt.visit/open`: `photo_id` bắt buộc + `photo_taken_at` ≤ `route.checkin_photo_max_age_sec` (tái dùng validator của `bt.saleman/checkin`).
- **R-BE-9.3** · Setting `route.required_steps` mặc định pilot = `["checkin","checkout"]`; `rt.visit/close` chỉ ép các bước trong setting; `sync_bootstrap.rules` trả đúng giá trị này cho App.
- **DoD:** test open tạo đủ 2 bản ghi; từ chối thiếu ảnh/ảnh cũ; close thiếu bước bắt buộc bị chặn, bước tuỳ chọn bỏ qua được.

## Epic R-BE-6 — Test & chuẩn chất lượng
- Bổ sung test ở `modules/btnet/test/` (hoặc `modules/route/test/`) cho 5 endpoint mới; đạt API integration ≥40%; lint sạch.

---

# PHẦN B — APP (repo `btnet-saleman`, nhánh DMS)

> **Quan trọng:** App hiện đang gọi `rt.*`. Pilot chuyển 5 feature sang gọi **`bt.saleman/*`**. Giữ lại lớp offline/outbox đã có để tái dùng cho hàng đợi check-in.

## Epic R-APP-0 — Repoint endpoint + dọn scope
- **R-APP-0.1** · Trỏ service của 5 feature pilot từ `rt.*` sang `bt.saleman/*` theo contract mục 6. Các màn hình over-scope (visit 7 bước, survey, offroute) **ẩn khỏi điều hướng pilot** (không xoá code). **Màn chấm công ca được GIỮ — xem R-APP-7.**
- **R-APP-0.2** · Tái dùng `lib/sync/outbox_*` cho hàng đợi check-in offline.

## Epic R-APP-1 — F1 GPS Check-in  (P0 · 07/06)
- **R-APP-1.1** · Packages: `geolocator`, `permission_handler` đã có (bản mới hơn spec — giữ bản hiện tại, ghi chú cho Tech Lead).
- **R-APP-1.2** · `CustomerDetailScreen`: nút "📍 Check-in tại đây"; xin quyền vị trí; lấy GPS (lat/lng/accuracy, loading 2–3s); chọn `checkin_type` (KH thường / **GĐ bưu điện xã** → vnpost_xa); POST `bt.saleman/checkin`; toast thành công.
- **R-APP-1.2b** · **(D9) Ảnh bắt buộc, chỉ camera:** trước khi check-in, **bắt buộc chụp ảnh điểm bán bằng camera** — `_picker.pickImage(source: ImageSource.camera)`. **KHÔNG hiển thị tuỳ chọn chọn ảnh từ thư viện/máy** (không dùng `ImageSource.gallery`). Nút "Check-in" **disabled tới khi đã có ảnh chụp**. Upload ảnh vừa chụp qua `upload_service` (context=`checkin`) → lấy `photo_id`, gửi kèm `photo_taken_at` (thời điểm chụp) vào `bt.saleman/checkin`. *(Lưu ý: "không upload từ máy" = không cho chọn file/gallery; việc gửi ảnh vừa chụp lên server vẫn diễn ra bình thường.)*
- **R-APP-1.3** · Edge cases: accuracy>100m → dialog "vẫn check-in?"; mất mạng → outbox queue sync sau (ảnh chụp lưu local + outbox, upload khi có mạng); cho check-in lặp trong 30 phút.
- **R-APP-1.4** · Lịch sử check-in (5 gần nhất) trong CustomerDetailScreen.
- **DoD:** widget test CheckIn + airplane-mode test; chạy thử iOS/Android.

## Epic R-APP-2 — F2 Route View "Hôm nay"  (P0 · 20/06)
- **R-APP-2.1** · Thêm tab **"Hôm nay"** (index 0) vào BottomNav; `RouteScreen`: header [Thứ X — Tên tuyến — N KH]; card KH (tên/địa chỉ/đơn gần nhất/tier + nút Check-in + Tạo đơn); swipe→visited; màu trạng thái (trắng/xanh nhạt/xanh đậm); progress bar X/Y. Gọi `bt.saleman/today_route`.
- **R-APP-2.2** · `RouteListScreen` từ Settings → "Tuyến của tôi"; gọi `bt.saleman/routes`.
- **R-APP-2.3** · **Bản đồ tuyến (D6 — giữ bản đồ):** view bản đồ Goong (`maplibre_gl`, đã có trong pubspec) vẽ các điểm bán hôm nay theo `sequence`; tap điểm → chỉ đường Google Maps qua `url_launcher` deeplink; đánh dấu điểm đã/chưa thăm. Tái dùng `route_map_screen.dart` đã dựng. Cần **Goong Maptiles key** trong AppConfig.
- **DoD:** test từng ngày; checkin/order cập nhật realtime; sequence đúng; bản đồ render điểm + mở chỉ đường được.

## Epic R-APP-3 — F3 KPI Dashboard  (P1 · 20/06)
- **R-APP-3.1** · Redesign `ReportScreen` 2 section: (1) 5 KPI card K1–K5 (value vs target, progress %, trọng số, score đóng góp) + total score + verdict badge; (2) giữ revenue summary cũ. Gọi `bt.saleman/kpi_report`.
- **DoD:** card khớp DMS; công thức total_score đúng; verdict đúng ranh giới.

## Epic R-APP-4 — F4 Tạo KH + tagging  (P1 · 20/06)
- **R-APP-4.1** · `CustomerListScreen`: FAB "+" → `CustomerCreateScreen` (tên/SĐT/địa chỉ required, dropdown nhóm N3 GT/N4 Sỉ/N4 Horeca/N4 Affiliate/N3 Rượu, ghi chú); nút "Lưu & Tạo đơn ngay". Gọi `bt.saleman/create_customer`.
- **R-APP-4.2** · `Customer` model thêm `nhomMember`, `memberSubType`, `tier`; filter chip (Tất cả/N3 GT/N4/Rượu) trên list.
- **R-APP-4.3** · Validate: format phone, required, cảnh báo trùng SĐT.
- **DoD:** test AC1–AC5.

## Epic R-APP-7 — Chấm công ca (BỔ SUNG · D7)  (P1 · 20/06)
> Màn `attendance_screen` ĐÃ có sẵn và đã gọi `rt.attendance/*` — **un-hide, đừng dựng lại**.
- **R-APP-7.1** · Hiện lại lối vào "Chấm công" (menu/Home); check-in/out ca kèm GPS + selfie (`rt.mobile/upload`); báo nghỉ.
- **R-APP-7.2** · Offline qua outbox đã có; idempotent theo `client_uuid`.
- **DoD:** check-in/out tạo bản ghi + đồng bộ; chạy thử thiết bị (GPS + ảnh).

## Epic R-APP-8 — Tracking nền (un-park, phục vụ dashboard giám sát)  (P2 · D-Q3)
> Đã chốt dashboard BE dùng vị trí real-time (08_BE_DASHBOARD_TIMESHEET, Q3). `rt.track/push` đã có ở code — **un-park + bật gửi định kỳ**.
- **R-APP-8.1** · Khi ca đang mở (đã check-in chấm công), gửi vị trí định kỳ (vd mỗi 1–2 phút hoặc theo quãng đường) qua `rt.track/push` (batch); dừng khi check-out.
- **R-APP-8.2** · Tối ưu pin (giãn tần suất khi đứng yên) + **xin quyền vị trí nền** + thông báo rõ cho NV (quyền riêng tư).
- **DoD:** server nhận track khi đang ca; dừng sau check-out; test tiêu hao hợp lý.

## Epic R-APP-9 — Viếng thăm 7 bước vào pilot (F9 · QD-16)  (P1 · 25/06)
> `visit_flow_screen` + các bước ĐÃ build — un-hide + tích hợp, KHÔNG dựng lại.
- **R-APP-9.1** · Un-hide luồng viếng thăm; nút "Check-in" tại điểm bán (Route View / CustomerDetail) mở **visit_flow 7 bước** — trở thành lối vào DUY NHẤT khi thăm điểm (thay check-in nhanh).
- **R-APP-9.2** · Bước check-in trong luồng áp camera-only + ảnh bắt buộc (tái dùng logic D9 của `customer_checkin_card`); gửi `photo_taken_at`.
- **R-APP-9.3** · Đọc `required_steps` từ `rules` (sync bootstrap); bước ngoài required hiển thị nút **"Bỏ qua"**; chặn check-out khi thiếu bước bắt buộc.
- **R-APP-9.4** · Giữ thứ tự outbox `open → steps → order → close` (đã có); màn tổng kết khi close.
- **DoD:** widget test ép bước bắt buộc + skip bước tuỳ chọn; test offline; chạy thử thiết bị.

## Epic R-APP-5 — Hỗ trợ cutover (F5)
- **R-APP-5.1** · Kiểm App chạy đúng trên dữ liệu đã migrate (tuyến/nhóm/tier hiển thị đúng); checklist E2E happy path: login→route→checkin→order.

## Epic R-APP-6 — Test
- Unit ≥60% (service check-in/route/kpi/customer), widget test các màn mới, API integration ≥40%.

---

## 5. Danh sách GÁC sau pilot (giữ code, không nằm trong T6)
`rt.survey` khảo sát động · `rt.offroute` ngoại tuyến · `rt.alert` cảnh báo/heatmap · **eRouting/tối ưu lộ trình (Goong Distance Matrix)** · sinh trắc học · web admin dựng tuyến · workflow duyệt KH/`rt.customer.draft`.

> *(Đã đưa VÀO pilot: `rt.attendance` (D7/QD-08) · `rt.track/push` (Q3/QD-14) · **`rt.visit` 7 bước (QD-16, F9 — xem R-BE-9/R-APP-9)**.)*

> *(Chấm công ca `rt.attendance` ĐÃ chuyển vào pilot theo D7 — không còn nằm trong danh sách gác.)*

> **Lưu ý:** *hiển thị bản đồ* (Goong/`maplibre_gl`) ĐƯỢC GIỮ trong pilot (D6) — chỉ gác phần *thuật toán tối ưu thứ tự* (eRouting).

## 6. Contract addendum — endpoint pilot (đè App-facing cho pilot)

> Shape chuẩn theo spec lãnh đạo. App build theo đây thay cho `rt.*` ở 5 feature pilot.

| # | Endpoint | Method | Ghi chú shape |
|---|---|---|---|
| 1 | `bt.saleman/checkin` | POST | body `{customer_id,lat,lng,accuracy,checkin_type,note,timestamp,client_uuid,`**`photo_id (BẮT BUỘC), photo_taken_at`**`}` → `{id,customer_id,distance_m,checkin_at}`. **BE từ chối nếu thiếu `photo_id` hoặc ảnh quá cũ (D9).** Ảnh phải chụp bằng camera lúc check-in |
| 2 | `bt.saleman/checkin_history` | POST | `[{customer_id,limit:5}]` → list check-in gần nhất |
| 3 | `bt.saleman/today_route` | POST/GET | → `{route_name,day_of_week,customers[],total,visited}` (xem F2) |
| 4 | `bt.saleman/routes` | POST | → `[{id,name,customer_count}]` |
| 5 | `bt.saleman/kpi_report` | POST | `[{start_date,end_date}]` → `{k1..k5,total_score,verdict}` (xem F3) |
| 6 | `bt.saleman/create_customer` | POST | `{name,contact_number,address_raw,nhom_member,member_sub_type,notes}` → `{id,code,name}` |
| 7 | `bt.saleman/customers` (extend) | POST | thêm `nhom_member,member_sub_type,tier` + filter |

## 7. Thứ tự chạy & cột mốc

```
P0 (07/06): R-BE-1 (checkin) + R-APP-1     ──►  demo check-in + K5 nguồn
P0 (20/06): R-BE-2 (route) + R-APP-2 ; R-BE-4 + R-APP-4 (KH/tagging)
P1 (20/06): R-BE-3 (KPI) + R-APP-3 ; R-BE-7 + R-APP-7 (chấm công ca — bổ sung, un-park)
P2 (30/06): R-BE-5 (migration 1.743) + R-APP-5 ; pilot 3 tuần
01/07     : Full cutover DMS → btnet-saleman
```

> Sau mỗi Epic: BE `npm test`+`npm run lint`; App `flutter test`+`flutter analyze`; commit theo convention lên nhánh DMS.

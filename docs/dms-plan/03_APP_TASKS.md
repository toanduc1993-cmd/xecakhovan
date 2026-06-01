# DMS – App Tasks · Flutter `btnet_saleman`

> Repo: `btnet-saleman` · Nhánh: **DMS** · Bám pattern: `lib/services/api_client.dart`, `lib/config/app_config.dart`, cấu trúc `lib/services|models|screens`.
> Đọc `00_OVERVIEW.md` + `01_API_CONTRACT.md` (đặt cùng `docs/dms-plan/`) trước. Mỗi task: Mục tiêu · File · Việc · DoD.

## Task 0 — Khởi tạo nhánh (mọi App agent kiểm tra trước)
```bash
git checkout -b DMS && git push -u origin DMS
git branch --show-current   # phải in: DMS
```

---

# EPIC E-APP-1 — Nền tảng: packages, quyền, biometric  ·  Agent APP-A1

### T-APP-1.1 · Bổ sung dependencies
- **File:** `pubspec.yaml`
- **Việc:** thêm: `geolocator`, **Goong Maps SDK cho Flutter** (dựa trên `mapbox_gl` + tile/style Goong — *Quyết định 2*), `image_picker`, `local_auth`, `drift` + `sqlite3_flutter_libs` + `path_provider`, `connectivity_plus`, `permission_handler`, `url_launcher`, `uuid`. Cấu hình Goong API key (style URL + key) trong `AppConfig` theo môi trường. Cập nhật `android/app/src/main/AndroidManifest.xml` (quyền vị trí nền/camera) và `ios/Runner/Info.plist` (NSLocation*, NSCamera, FaceID).
- **DoD:** `flutter pub get` + `flutter analyze` sạch; app build chạy 2 nền tảng.

### T-APP-1.2 · Service quyền & vị trí
- **File:** `lib/services/permission_service.dart`, `lib/services/location_service.dart`
- **Việc:** xin quyền vị trí/camera; lấy vị trí hiện tại + stream vị trí nền (foreground service Android); cờ chống mock-location.
- **DoD:** lấy được toạ độ thật trên máy; xử lý từ chối quyền.

### T-APP-1.3 · Đăng nhập sinh trắc học (B1)
- **File:** `lib/screens/login/login_screen.dart`, `lib/services/auth_service.dart`, `lib/services/biometric_service.dart`
- **Việc:** sau lần đăng nhập đầu (JWT), cho bật FaceID/vân tay (`local_auth`) để mở khoá phiên; lưu token an toàn.
- **DoD:** mở app lần sau xác thực bằng sinh trắc học.

---

# EPIC E-APP-2 — Offline DB & Sync engine  ·  Agent APP-A1  (xương sống — ưu tiên cao)

### T-APP-2.1 · Định nghĩa CSDL offline
- **File:** `lib/db/app_db.dart` (drift) + bảng mirror: `routes`, `route_lines`, `customers`, `products`, `surveys`, `rules`, và bảng nghiệp vụ local: `visits`, `visit_steps`, `attendance`, `orders_local`, `survey_answers`, `outbox`, `sync_meta`.
- **Việc:** thiết kế schema khớp `01_API_CONTRACT`; bảng `outbox(client_uuid, type, payload, status, created_at, server_id)`.
- **DoD:** mở/migrate DB local; CRUD cơ bản test.

### T-APP-2.2 · Bootstrap đồng bộ (`sync_bootstrap`)
- **File:** `lib/sync/sync_service.dart`
- **Việc:** sau đăng nhập, gọi `rt.mobile/sync_bootstrap`, lưu toàn bộ vào DB local; lưu `sync_token`.
- **DoD:** offline vẫn xem được tuyến/KH/SP đã tải.

### T-APP-2.3 · Delta & Outbox (`sync_delta` + đẩy thao tác)
- **File:** `lib/sync/sync_service.dart`, `lib/sync/outbox_worker.dart`
- **Việc:** lắng nghe `connectivity_plus`; khi có mạng: (a) đẩy outbox đúng thứ tự phụ thuộc (§11 contract) với `client_uuid` idempotency, cập nhật `server_id`; (b) gọi `sync_delta` cập nhật thay đổi + `approvals`. Backoff khi lỗi.
- **DoD:** tạo thao tác offline → bật mạng → tự đẩy lên, không trùng; xử lý xung đột cơ bản.

---

# EPIC E-APP-3 — Lịch đi tuyến hôm nay  ·  Agent APP-A2  (phụ thuộc E-APP-2)

### T-APP-3.1 · Màn hình "Đi tuyến hôm nay" (B2)
- **File:** `lib/screens/route/today_route_screen.dart`, `lib/services/route_service.dart`
- **Việc:** gọi `rt.mobile/today_route` (fallback DB local); danh sách điểm theo thứ tự, trạng thái đã/chưa thăm, khoảng cách; tìm điểm gần nhất.
- **DoD:** hiển thị đúng lịch ngày; hoạt động offline.

### T-APP-3.2 · Báo cáo đầu ngày (B2)
- **File:** `lib/screens/route/day_briefing_screen.dart`
- **Việc:** `rt.mobile/day_briefing` — KPI mục tiêu, khuyến mãi hot, thông báo.
- **DoD:** render 3 khối.

### T-APP-3.3 · Bản đồ tuyến + chỉ đường
- **File:** `lib/screens/route/route_map_screen.dart`
- **Việc:** vẽ điểm bán trên **bản đồ Goong** (*Quyết định 2*); nút chỉ đường mở **Google Maps** qua `url_launcher` deeplink; hiển thị thứ tự tối ưu (sequence từ `today_route`).
- **DoD:** thấy điểm trên tile Goong + mở chỉ đường Google Maps được.

---

# EPIC E-APP-4 — Chấm công GPS + Track nền  ·  Agent APP-A2

### T-APP-4.1 · Chấm công (B3)
- **File:** `lib/screens/attendance/attendance_screen.dart`, `lib/services/attendance_service.dart`
- **Việc:** check-in/out ca kèm vị trí + selfie (`image_picker`); báo nghỉ/xin nghỉ. Offline → outbox.
- **DoD:** check-in/out tạo bản ghi + đồng bộ; selfie upload đúng.

### T-APP-4.2 · Upload ảnh (`rt.mobile/upload` — endpoint riêng)  ← *(Quyết định 1)*
- **File:** `lib/services/upload_service.dart`
- **Việc:** nén ảnh phía client trước khi gửi; upload multipart tới **`rt.mobile/upload`** kèm `context` (`selfie`/`display`/`signboard`/`license`/`note`) + `ref`=client_uuid; nhận `file_id` (xem Contract §7). Offline: lưu ảnh local + outbox type=`upload`, đẩy ảnh trước payload nghiệp vụ rồi điền `file_id`.
- **DoD:** ảnh offline đẩy lên khi có mạng, gắn đúng `file_id`; ảnh được nén ≤ giới hạn.

### T-APP-4.3 · Gửi vị trí nền (`rt.track/push`)
- **File:** `lib/services/tracking_service.dart`
- **Việc:** khi đang trong ca, thu thập vị trí nền, gom batch (mỗi 1–2 phút/N điểm) gửi `rt.track/push`; tối ưu pin.
- **DoD:** server nhận được track khi đang ca; dừng khi check-out.

---

# EPIC E-APP-5 — Quy trình viếng thăm 7 bước (B4)  ·  Agent APP-A3  (phụ thuộc E-APP-2)

### T-APP-5.1 · Khung điều phối 7 bước
- **File:** `lib/screens/visit/visit_flow_screen.dart`, `lib/services/visit_service.dart`
- **Việc:** state machine: check-in → kiểm tồn → chụp trưng bày → ghi chú → lên đơn → check-out → đồng bộ; ép `required_steps` theo `rules`.
- **DoD:** đi hết luồng; chặn close khi thiếu bước bắt buộc.

### T-APP-5.2 · Bước Check-in (kiểm bán kính)
- **File:** `lib/screens/visit/steps/checkin_step.dart`
- **Việc:** lấy GPS + ảnh; gọi `rt.visit/open`; nếu `in_radius=false` xử lý theo rule (cảnh báo/chặn/cho ghi lý do).
- **DoD:** mở viếng thăm; hiển thị khoảng cách.

### T-APP-5.3 · Bước Kiểm tồn / Trưng bày / Ghi chú
- **File:** `lib/screens/visit/steps/stock_step.dart`, `display_step.dart`, `note_step.dart`
- **Việc:** kiểm tồn (nhập tay; Voice/AI để Epic AI); chụp trưng bày (+chỗ cho chấm điểm AI sau); ghi chú + giá đối thủ. Mỗi bước `rt.visit/save_step`.
- **DoD:** lưu được từng bước, offline OK.

### T-APP-5.4 · Bước Check-out + đồng bộ
- **File:** `lib/screens/visit/steps/checkout_step.dart`
- **Việc:** `rt.visit/close`; đẩy đồng bộ; tổng kết viếng thăm.
- **DoD:** đóng viếng thăm + duration hiển thị.

---

# EPIC E-APP-6 — Đơn hàng tại điểm bán (B6)  ·  Agent APP-A3

### T-APP-6.1 · Tạo đơn online + offline
- **File:** mở rộng `lib/screens/order/create_order_screen.dart`, `lib/services/order_service.dart`
- **Việc:** dùng `bt.saleman/preview` + `create_order` (đã có) trong ngữ cảnh viếng thăm; gắn `Idempotency-Key=client_uuid`; offline → outbox + tồn snapshot; áp khuyến mãi tự động (BE trả).
- **DoD:** tạo đơn offline đẩy lên không trùng; liên kết vào visit (step `order`).

### T-APP-6.2 · Lịch sử & trạng thái đơn
- **Việc:** mở rộng `order_list`/`order_details` lọc theo khách/viếng thăm; trạng thái xử lý.
- **DoD:** xem được đơn theo điểm bán.

---

# EPIC E-APP-7 — Khảo sát & thị trường (B7)  ·  Agent APP-A3  (phụ thuộc BE E-BE-4.6)

### T-APP-7.1 · Render form khảo sát động
- **File:** `lib/screens/survey/survey_screen.dart`, `lib/services/survey_service.dart`
- **Việc:** `rt.survey/forms` → render động theo field schema (number/text/select/photo/bool); `rt.survey/submit` (offline OK); ghi tồn thị trường + giá đối thủ + ảnh trưng bày.
- **DoD:** nộp khảo sát động; offline đồng bộ sau.

---

# EPIC E-APP-8 — Khách hàng & Đi ngoại tuyến  ·  Agent APP-A4

### T-APP-8.1 · Hồ sơ khách hàng 360° (B5)
- **File:** mở rộng `lib/screens/customer/customer_detail_screen.dart`
- **Việc:** `rt.mobile/customer_360` — lịch sử đơn, công nợ, ghi chú, viếng thăm gần đây.
- **DoD:** xem hồ sơ tổng hợp 1 khách.

### T-APP-8.2 · Phát triển KH mới + sửa chờ duyệt (B5)
- **File:** `lib/screens/customer/customer_create_screen.dart`
- **Việc:** chụp biển hiệu + ĐKKD, ghim GPS hiện tại; `rt.mobile/customer_draft_create` (chờ duyệt); sửa thông tin → `customer_request_edit`. (AI bóc tách ĐKKD ở Epic AI — tạm nhập tay.)
- **DoD:** tạo KH mới chờ duyệt; thấy trạng thái duyệt qua delta.

### T-APP-8.3 · Đi ngoại tuyến (B8)
- **File:** `lib/screens/offroute/offroute_screen.dart`, `lib/services/offroute_service.dart`
- **Việc:** gửi `rt.offroute/request` kèm lý do; xem trạng thái duyệt; chặn/cho đặt đơn theo `order_allowed`/cấu hình.
- **DoD:** gửi yêu cầu + nhận kết quả duyệt; chính sách đơn đúng cấu hình.

---

# EPIC E-APP-9 — Báo cáo cá nhân & cuối ngày (B9)  ·  Agent APP-A2

### T-APP-9.1 · KPI hôm nay & cuối ngày
- **File:** mở rộng `lib/screens/report/report_screen.dart`
- **Việc:** `rt.mobile/daily_kpi` — doanh số, số điểm thăm, đơn, độ phủ; so mục tiêu–thực tế; lịch sử di chuyển (track GPS trong ngày); gửi báo cáo cuối ngày tự động.
- **DoD:** hiển thị KPI + so sánh; gửi báo cáo cuối ngày.

---

# EPIC E-AI-1 — AI (làm sau cùng)  ·  Agent AI
- **App:** Voice order/ghi chú (speech-to-text), chụp trưng bày → nhận diện SKU/chấm điểm, chụp ĐKKD → bóc tách điền form KH mới. Đều có nút "nhập tay" fallback.
- **DoD:** thay thế được thao tác nhập tay tương ứng; không chặn luồng khi AI lỗi.

---

## Thứ tự chạy agent App
1. **APP-A1**: E-APP-1 → E-APP-2 (nền tảng + offline/sync) — **xương sống, làm trước**. Phần packages (E-APP-1) chạy được song song ngay cả khi BE chưa xong.
2. **APP-A2**: E-APP-3 → E-APP-4 → E-APP-9 (đi tuyến, chấm công, KPI). Bắt đầu khi BE sync API (E-BE-3/4) sẵn sàng.
3. **APP-A3**: E-APP-5 → E-APP-6 → E-APP-7 (viếng thăm, đơn, khảo sát).
4. **APP-A4**: E-APP-8 (KH mới, ngoại tuyến) — cần BE E-BE-8.
5. **AI**: E-AI-1 sau cùng.

> Sau mỗi Epic: `flutter analyze` + `flutter test` + commit `feat(app-<scope>): <epic>` lên nhánh DMS.
> Khi BE chưa xong endpoint: build theo `01_API_CONTRACT.md` và mock response để không bị chặn.

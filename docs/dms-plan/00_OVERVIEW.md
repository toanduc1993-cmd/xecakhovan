# DMS – Tính năng "Đi tuyến" · Kế hoạch tổng thể (Giai đoạn 1)

> Tài liệu điều phối chung cho **2 hệ thống**: Backend **Lilog** (`lilog1-prod`) và App Sale **Flutter** (`btnet-saleman`).
> Đọc file này trước, sau đó đọc `01_API_CONTRACT.md` (hợp đồng dùng chung), rồi tới file task của hệ thống bạn phụ trách:
> - BE: `02_BE_TASKS.md`
> - App: `03_APP_TASKS.md`

---

## 1. Mục tiêu & nguyên tắc

Xây dựng tính năng đi tuyến cho lực lượng Sale: phân tuyến, lịch viếng thăm, chấm công GPS, quy trình viếng thăm 7 bước, hoạt động offline, giám sát thời gian thực và báo cáo — theo tài liệu nghiệp vụ `Tính năng đi tuyến (App + Backend).docx`.

Nguyên tắc xuyên suốt:

1. **Hợp đồng API trước (contract-first).** App và BE build song song dựa trên `01_API_CONTRACT.md`. Không đổi shape API mà không cập nhật file contract + báo cho phía còn lại.
2. **Offline-first ở App.** Mọi thao tác hiện trường (check-in, viếng thăm, đơn, khảo sát) phải tạo được khi mất mạng và đồng bộ sau, chống trùng bằng `client_uuid` + idempotency-key.
3. **Server là nguồn sự thật.** Kiểm bán kính check-in, quyền, trạng thái duyệt đều xác thực lại ở BE; không tin tuyệt đối dữ liệu client.
4. **Tách lõi khỏi AI.** Voice order, nhận diện SKU, bóc tách ĐKKD là Epic độc lập, làm sau cùng, có thể thay nhập tay.

### Quyết định đã chốt (01/06/2026)

| # | Quyết định | Hệ quả trong plan |
|---|---|---|
| 1 | **Upload ảnh:** dùng **endpoint riêng** `rt.mobile/upload` (không dùng upload chung), có nén ảnh + gắn metadata visit/customer | Contract §7 + task T-BE-4.7 + T-APP-4.2 |
| 2 | **Bản đồ:** dùng **Goong** cho cả tối ưu lộ trình (BE) lẫn hiển thị (App). Chỉ đường vẫn deeplink Google Maps qua `url_launcher` | §3 + E-BE-6.2, E-BE-8.1 + T-APP-1.1, T-APP-3.3 |
| 3 | **Báo cáo:** **đưa hẳn về Lilog** (Lilog là nguồn sự thật). **Bổ sung** khả năng import dữ liệu lịch sử từ DMS `dms.btcom.vn` **sau khi tính năng hoàn thiện** | E-BE-9 (báo cáo tại Lilog) + Epic mới **E-BE-10** (import DMS, phase cuối) |

---

## 2. Chiến lược nhánh (branch) & merge

| Repo | Nhánh nền | Nhánh làm việc | Người merge |
|---|---|---|---|
| `lilog1-prod` (BE) | `main`/`master` hiện tại | **`DMS`** | Tech Lead |
| `btnet-saleman` (App) | `main`/`master` hiện tại | **`DMS`** | Tech Lead |

Quy ước:

- **Task 0 bắt buộc của mỗi hệ thống:** tạo nhánh `DMS` từ nhánh nền.
  ```bash
  git checkout -b DMS        # tạo & chuyển sang nhánh DMS
  git push -u origin DMS     # đẩy nhánh lên remote
  ```
- Tất cả agent commit lên nhánh `DMS` của repo tương ứng. **Không** commit thẳng lên `main`.
- Commit message theo Conventional Commits, có prefix scope: `feat(route): ...`, `feat(visit): ...`, `feat(app-sync): ...`, `fix(...)`, `test(...)`, `docs(...)`.
- Mỗi Epic = ít nhất 1 PR nội bộ (hoặc 1 nhóm commit có thể review độc lập). Tech Lead review & merge `DMS` → `main` khi nghiệm thu.
- **Không sửa chéo repo trong cùng 1 task.** Một task chỉ thuộc 1 hệ thống.

---

## 3. Kiến trúc tổng thể

```
┌─────────────────────────┐         HTTPS /api/v1 (JWT)         ┌──────────────────────────────┐
│  App Sale (Flutter)     │  ───────────────────────────────►  │  Backend Lilog (Node.js)     │
│                         │                                     │                              │
│  UI: đi tuyến/viếng     │   POST /api/v1/:model/:method       │  Module mới: "Quản lý đi tuyến" │
│  thăm/chấm công         │                                     │  (modules/route, prefix rt.) │
│                         │   ◄───────────────────────────────  │                              │
│  Offline DB (drift)     │   {ok, message, result}             │  + Web Admin (Pug) cho QL    │
│  + Sync engine (outbox) │                                     │  + Giám sát real-time        │
└─────────────────────────┘                                     └──────────────────────────────┘
```

### 3.1. BE — module mới "Quản lý đi tuyến"

- **Thư mục:** `modules/route/`
- **Tên hiển thị:** `Quản lý đi tuyến` · **id module:** `route` · **prefix web:** `/admin/route`
- **Namespace model:** tiền tố **`rt.`** (route) — KHÔNG dùng `tp.` (transport/giao hàng) hay `dms.` (đã thuộc integ-dms).
- **Khuôn mẫu copy:** học theo `modules/btnet/` (cấu trúc `index.js`, `auth.js`, `models/`, `views/`, `filters.js`).
- **Phơi API cho App:** dùng cơ chế sẵn có `POST /api/v1/:model/:method` (xác thực JWT). Thêm method vào model & whitelist là tự động có endpoint.
- **Tái sử dụng:** `res.address.lat/lng`, `transport/lib/directions.js` (Goong Distance Matrix), `sale.promo` (khuyến mãi), `bt.target` (KPI), `sys_log` (audit), Bull queue (job nền), multer (ảnh), idempotency-key API.

### 3.2. App — lớp mới

- `lib/db/` — CSDL offline (drift/sqflite), schema mirror dữ liệu tuyến.
- `lib/sync/` — sync engine: bootstrap, delta, outbox (hàng đợi thao tác offline).
- `lib/services/` — bổ sung service gọi các endpoint mới (giữ pattern `api_client`).
- `lib/screens/route, attendance, visit, survey, offroute/` — màn hình nghiệp vụ mới.
- Bổ sung package: `geolocator`, **Goong Maps SDK cho Flutter** (dựa trên Mapbox GL — render tile Goong), `image_picker`, `local_auth`, `drift`, `connectivity_plus`, `permission_handler`, `url_launcher` (deeplink chỉ đường Google Maps), `path_provider`, `uuid`.

---

## 4. Danh sách model BE (rt.*) — bản đồ nhanh

| Model | Bảng | Vai trò |
|---|---|---|
| `rt.route` | `rt_route` | Tuyến viếng thăm (header): mã, tên, địa bàn, trạng thái |
| `rt.route.line` | `rt_route_line` | Điểm bán trong tuyến + tần suất F1/F2/F4/F8 + thứ trong tuần |
| `rt.route.assignment` | `rt_route_assignment` | Gán nhân viên/ca cho tuyến |
| `rt.visit` | `rt_visit` | Lượt viếng thăm: check-in/out, toạ độ, trạng thái |
| `rt.visit.step` | `rt_visit_step` | Dữ liệu từng bước trong quy trình 7 bước (JSONB) |
| `rt.attendance` | `rt_attendance` | Chấm công ca: check-in/out + selfie, báo nghỉ |
| `rt.track` | `rt_track` | Điểm GPS theo thời gian (giám sát + lịch sử) |
| `rt.offroute` | `rt_offroute` | Yêu cầu đi ngoại tuyến + trạng thái duyệt |
| `rt.survey` | `rt_survey` | Form khảo sát động (header + fields JSONB) |
| `rt.survey.answer` | `rt_survey_answer` | Kết quả khảo sát / tồn thị trường / giá đối thủ |
| `rt.customer.draft` | `rt_customer_draft` | Điểm bán mới do sale phát triển (chờ duyệt) |
| `rt.alert` | `rt_alert` | Cảnh báo giám sát (sinh tự động) |
| `rt.mobile` | (không bảng) | Model "service" phơi API tổng hợp cho App (sync, today_route, kpi…) |
| Cấu hình | `res.setting` | Quy tắc đi tuyến (bán kính, bước bắt buộc, thời gian, ngoại tuyến) |

> Chi tiết schema từng model nằm trong `02_BE_TASKS.md`.

---

## 5. Phân vai agent (roster)

> Mỗi "agent" là 1 phiên Claude Code chạy độc lập trên repo tương ứng. Có thể chạy tuần tự hoặc song song theo dependency graph ở mục 7.

### Backend (`lilog1-prod`, nhánh DMS)

| Agent | Phạm vi | Epic phụ trách |
|---|---|---|
| **BE-A1** Foundation/Data | Scaffold module `route`, auth, toàn bộ model `rt.*` + migrations | E-BE-1, E-BE-2 |
| **BE-A2** Mobile API | `rt.mobile`, `rt.visit`, `rt.attendance`, sync, offline-order, KPI | E-BE-3, E-BE-4, E-BE-7 |
| **BE-A3** Web Admin & Routing | UI Pug quản lý tuyến, phân tuyến, import/export Excel, eRouting (Goong), duyệt | E-BE-5, E-BE-8 |
| **BE-A4** Giám sát & Báo cáo | Ingest `rt.track`, dashboard real-time, cảnh báo, heatmap, báo cáo | E-BE-6, E-BE-9 |

### App (`btnet-saleman`, nhánh DMS)

| Agent | Phạm vi | Epic phụ trách |
|---|---|---|
| **APP-A1** Foundation/Offline | Packages, offline DB, sync engine (bootstrap/delta/outbox), biometric login | E-APP-1, E-APP-2 |
| **APP-A2** Đi tuyến & Chấm công | Lịch hôm nay, bản đồ/chỉ đường, chấm công GPS, KPI cuối ngày | E-APP-3, E-APP-4, E-APP-9 |
| **APP-A3** Viếng thăm & Đơn | Quy trình 7 bước, đơn offline, khảo sát động | E-APP-5, E-APP-6, E-APP-7 |
| **APP-A4** Khách hàng & Ngoại tuyến | Hồ sơ 360°, phát triển KH mới, sửa chờ duyệt, đi ngoại tuyến | E-APP-8 |
| **AI (sau)** | Voice/SKU/ĐKKD (cả App + BE) | E-AI-1 (tách riêng) |

---

## 6. Phân kỳ (phase) & cột mốc

| Đợt | Mục tiêu nghiệm thu | Epic BE | Epic APP |
|---|---|---|---|
| **P1 – Khung & đồng bộ** | Có module + model + đăng nhập sinh trắc học + tải/đồng bộ dữ liệu tuyến | E-BE-1,2,3 (sync) | E-APP-1,2 |
| **P2 – Vận hành đi tuyến (MVP)** | Đi tuyến hôm nay, chấm công GPS, viếng thăm 7 bước, đơn offline | E-BE-4,7 | E-APP-3,4,5,6 |
| **P3 – Cấu hình & phê duyệt** | Quy tắc đi tuyến, ngoại tuyến, KH mới, khảo sát | E-BE-5,8 | E-APP-7,8 |
| **P4 – Tối ưu & giám sát** | eRouting (Goong), dashboard real-time, heatmap, báo cáo tại Lilog, KPI cuối ngày | E-BE-6,9 | E-APP-9 |
| **P5 – Hoàn thiện** | Import dữ liệu lịch sử từ DMS (sau khi tính năng hoàn thiện) + AI (tuỳ chọn) | E-BE-10, E-AI-1 | E-AI-1 |

**MVP = hết P2.** Có thể demo vận hành thực tế sau P2.

---

## 7. Đồ thị phụ thuộc (chạy agent theo thứ tự này)

```
P1   BE-A1 (module+model+migrate)  ─┬─►  BE-A2 (sync API)  ─────────────────┐
                                    │                                       │
     [API_CONTRACT chốt] ──────────┘                                       ▼
                                                                   APP-A1 (offline+sync)
                                                                           │
P2   BE-A2 (visit/attendance/order) ───────────────────────────────►  APP-A2/A3 (đi tuyến,
                                                                       chấm công, viếng thăm, đơn)
P3   BE-A3 (admin+duyệt) ───────────────────────────────────────►  APP-A4 (KH mới, ngoại tuyến)
     BE-A2 (survey API) ─────────────────────────────────────────►  APP-A3 (khảo sát)
P4   BE-A4 (track/dashboard/report) ◄── nhận track từ ──── APP-A2 (gửi GPS nền) + APP-A9 (KPI)
P5   E-AI-1 (App + BE) — sau cùng
```

Quy tắc khởi động: **BE-A1 và API_CONTRACT phải xong trước** mọi việc App liên quan đồng bộ. App có thể bắt đầu E-APP-1 (packages, khung offline) song song ngay từ đầu vì không phụ thuộc API.

---

## 8. Quy ước chung (ground rules cho mọi agent)

- **Đọc trước khi viết:** mỗi agent đọc `00_OVERVIEW.md` + `01_API_CONTRACT.md` + file task của mình trước khi code.
- **Bám pattern repo:** BE bám `modules/btnet/`; App bám cấu trúc `lib/services` + `api_client.dart` hiện có. Không tự ý đổi style/kiến trúc nền.
- **Migration BE:** mọi thay đổi schema qua `npm run migrate:create -- --name <desc>` rồi `npm run migrate`. Không sửa DB tay.
- **Test:** BE thêm test vào `modules/route/test/test_*.js` (chạy `npm test`). App thêm test ở `test/`. Mỗi Epic phải có test cho luồng chính.
- **Lint:** BE chạy `npm run lint` (thêm path module mới vào script lint nếu cần). App chạy `flutter analyze`.
- **i18n/locale:** chuỗi hiển thị web admin theo cơ chế `locales/` hiện có.
- **Audit:** thao tác thay đổi tuyến/nhân sự ghi `sys_log` (xem README BE).
- **Bảo mật:** không log token/ảnh selfie ra console ở prod; ảnh lưu qua hạ tầng upload hiện có.
- **Definition of Done (DoD) mỗi task:** (1) code chạy, (2) có test luồng chính pass, (3) lint sạch, (4) cập nhật `01_API_CONTRACT.md` nếu đụng API, (5) commit lên nhánh `DMS` đúng convention.

---

## 9. Cách giao việc cho agent trong Claude Code (VS Code)

Gợi ý prompt khởi động cho từng agent (thay `<...>`):

```
Bạn là <BE-A1>. Repo hiện tại đang ở nhánh DMS.
Đọc docs/dms-plan/00_OVERVIEW.md, docs/dms-plan/01_API_CONTRACT.md,
và docs/dms-plan/02_BE_TASKS.md (mục Epic <E-BE-1>).
Thực hiện lần lượt các task trong Epic, bám pattern modules/btnet/.
Sau mỗi task: chạy npm test + npm run lint, rồi commit theo convention.
Dừng lại báo cáo khi hết Epic hoặc gặp quyết định cần Tech Lead.
```

Với App, thay bằng `03_APP_TASKS.md` và `flutter analyze` + `flutter test`.

> **Lưu ý vận hành:** chạy BE-A1 trước. Khi BE-A2 hoàn tất nhóm sync, mới khởi động các agent App phụ thuộc API. Các Epic không phụ thuộc nhau (vd APP-A1 phần packages/offline) có thể chạy song song ở phiên khác.

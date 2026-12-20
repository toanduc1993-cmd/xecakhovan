# SPEC — App tài xế XECA Kho vận v1

- **Ngày:** 2026-09-29 · **Trạng thái:** Draft (chờ Arch Lead)
- **Căn cứ:** URD 20 bước (các bước của tài xế), `SPEC-xeca-khovan-v1.md` (API `kv.request.act`), quyết định 28–29/09
- **Repo:** `/workspace/projects/xeca/iptech/xeca-driver-app`, clone từ `btnet-member-app` (giữ remote `upstream`)

## 1. Phạm vi

**v1 (pha 1)** — tài xế làm được toàn bộ phần việc của mình khi **có mạng**:

| Chặng | Vai trò | Bước |
|---|---|---|
| 1 | Tài xế Sao Nghệ | 4 chốt lịch; 9 nhận/từ chối tại bến; 10 bắt đầu vận chuyển; 11 yêu cầu nhập kho |
| 1 | Tài xế XECA | 6 nhận/từ chối việc; 7 nhận hàng tại kho tổng (có thủ kho xác nhận); 8 yêu cầu bàn giao (hiện mã 6 số) |
| 2 | Tài xế Sao Nghệ (tài xế của chuyến) | 17 xuất kho; 18 giao bưu điện; 19 hoàn tất (ảnh biên bản + ảnh hàng) |

**Ngoài v1** (pha 2):
- ký tên trên màn hình (cần thêm package);
- quét QR.

**Không có trong app:** thao tác của vận hành (b3, b5, b12, b15–16, b20). Các thao tác này làm trên web XECA.

## 2. Nền tảng (lấy từ btnet-member-app)

| Thành phần | Giữ / đổi |
|---|---|
| `ApiClient` (v2, envelope `{data, error, meta}`, refresh token single-flight, log dev) | Giữ. Bổ sung `ApiException.details` (lý do guard từ chối) và `upload()` multipart |
| `TokenStorage` (flutter_secure_storage), `SessionManager`, `DeviceInfoService`, `AppInfo`, `EnvBadge`, theme | Giữ. Đổi nhãn, header `X-App-Client: xeca-driver` |
| `VersionGate` (buộc cập nhật) | **Hoãn sang pha 2.** App gốc gọi API phiên bản của BTNET, XECA chưa có API tương ứng. Cơ chế vốn fail-open nên không ảnh hưởng v1 |
| `AppConfig` | Đổi URL: PROD / STAGING / LAB của **XECA Kho vận**. LAB đổi được bằng `--dart-define=DEV_BASE_URL=...` |
| Riverpod | Giữ |
| Màn catalog, giỏ, công nợ, ví, khuyến mãi, banner, biometric | Bỏ |
| Ảnh: luồng chụp + nén + upload (từ shipperapp) | Viết lại theo `ApiClient` v2. Upload `POST /api/v2/upload` (field `files`, trả mảng `{url}`) |

**Định danh:**
- `applicationId` / bundle id: **`vn.xeca.khovan.driver`**
- Tên app: **"XECA Tài xế"**
- Version `1.0.0+1`

**Dependency mới (cần duyệt):**
- `image_picker` — chụp ảnh, đã dùng trong shipperapp;
- `geolocator` — toạ độ cho `ctx.lat/lng`, geofence b8/b11, bắt buộc ở b18.

## 3. Backend bổ sung (XECA)

| # | Việc | Ghi chú |
|---|---|---|
| B1 | `kv.request.me()` | Trả `{username, name, party_id, is_driver, is_ops}` cho app hiển thị và chọn tab. Quyền `kv_view` |
| B2 | `kv.request.my_jobs(filter)` | Trả yêu cầu mà tài xế được gán (qua `access.js`, phạm vi driver), kèm `actions` khả dụng cho từng yêu cầu. `filter`: `active` / `done`. Giới hạn 100 |
| B3 | `POST /api/v2/logout` `{refreshToken, device}` | Huỷ phiên (refresh token) của đúng cặp người dùng + máy. Chỉ xoá khi token khớp; luôn trả `ok` để không lộ phiên nào đang tồn tại. Dùng cho §4.6 |

Các API có sẵn:
- `kv.request.detail(id)`: dòng hàng, mốc bước, vai trò, `actions`;
- `kv.request.act(id, action, input, ctx)`;
- `/api/v2/upload`.

## 4. Màn hình

### 4.1. Đăng nhập
- Username + mật khẩu (tài khoản do XECA cấp, role có `kv_driver`).
- Lỗi thì hiện thông điệp tiếng Việt.
- Chọn môi trường (chỉ bản debug), giống member app.

### 4.2. Việc của tôi (trang chủ)
- **Tab "Đang làm" / "Đã xong"**. Kéo xuống để làm mới; tự làm mới khi quay lại app.
- **Mỗi thẻ gồm:**
  - mã yêu cầu, chặng (1: Kho tổng → Kho SN / 2: Kho SN → Bưu điện), trạng thái (màu);
  - điểm lấy → điểm giao;
  - thời điểm quan trọng: giờ nhận tại bến (chặng 1), ngày giao (chặng 2);
  - **nút hành động chính** nếu có việc cần làm (ví dụ "Chốt lịch", "Nhận hàng").
- Không có việc nào thì hiện trạng thái rỗng thân thiện.

### 4.3. Chi tiết yêu cầu
- **Đầu trang:** mã, trạng thái, chặng, điểm lấy/giao (bấm để mở bản đồ), người liên hệ.
- **Danh mục hàng:** mã, tên, đơn vị, số lượng yêu cầu. Chặng 2 hiện thêm lô và hạn dùng. Kèm số đã ghi ở các bước trước (b7 / b9 / b17) nếu có.
- **Mã bàn giao 6 số** (chữ lớn): chỉ hiện với tài xế XECA ở trạng thái "Chờ Sao Nghệ nhận tại bến".
- **Nhật ký các bước:** thời gian, người làm, ghi chú, ảnh (bấm xem to).
- **Thanh nút dưới cùng:** chỉ hiện action server trả về trong `actions` mà thuộc vai trò tài xế. Server là nguồn duy nhất quyết định nút nào hiện.

### 4.4. Form thao tác (một màn dùng chung, cấu hình theo action)

> **Yêu cầu bổ sung số 01 — giai đoạn 1 (26/10/2026, chưa hiện thực):** buộc cập nhật, ngoại tuyến không mất dữ liệu, ảnh ≤ 10 tấm 1.600 px; b7 ảnh tờ khai và báo chênh lệch; khối Người nhận tại bến; mã bàn giao kiểm được khi ngoại tuyến; b17 nhận phiếu, b18 giao lại. Xem [SPEC-ycbs01-giai-doan-1](SPEC-ycbs01-giai-doan-1.md).

| Action | Bước | Trường nhập | Bắt buộc phía app (server vẫn kiểm lại) |
|---|---|---|---|
| `schedule` | 4 | Ngày + giờ có mặt tại bến; lý do (không bắt buộc) | Chỉ bắt buộc chọn ngày giờ. Ô chọn ngày: 7 ngày trước → 60 ngày sau, gợi ý ngày mong muốn của đơn. Từ 20/12/2026 (bản 1.1.1+8) bỏ "giờ ≥ hiện tại + 4h" |
| `accept_hn` | 6 | — | Hộp xác nhận |
| `decline_hn` | 6 | Lý do | Có lý do |
| `pick_up` | 7 | Số thực nhận từng dòng (mặc định = yêu cầu), lý do nếu lệch; ảnh lô hàng (≥ 1, `goods`); **tên thủ kho** + **ảnh phiếu xuất có chữ ký thủ kho** (`receipt`), `confirm_method = signature` | Đủ dòng, ảnh, tên thủ kho |
| `request_handover` | 8 | GPS tự lấy; lý do nếu ngoài bán kính | — |
| `receive_handover` | 9 | Số nhận từng dòng (≤ b7), lý do và ảnh nếu lệch; ô **mã bàn giao 6 số** (tuỳ chọn khi có mạng) | Lệch thì phải có ảnh |
| `refuse_handover` | 9 | Lý do + ảnh | Có cả hai |
| `start_transit` | 10 | — | Hộp xác nhận |
| `request_stock_in` | 11 | GPS; lý do nếu ngoài bán kính | — |
| `ship` | 17 | Số xuất từng dòng: **phải đúng số lệnh** (chỉ hiển thị để đối chiếu). Nút "Báo lệch" hướng dẫn báo vận hành | Đúng số |
| `deliver` | 18 | Số giao từng dòng (≤ b17), lý do nếu thiếu; **tên người nhận VNPOST**; GPS (bắt buộc) | Có tên, có toạ độ |
| `complete` | 19 | Ảnh phiếu giao đã ký (`receipt`, ≥ 1) + ảnh hàng tại điểm giao (`goods`, ≥ 1) | Đủ hai loại |

**Hành vi chung:**
- **`ctx` tự điền:** `op_id` (UUID sinh 1 lần cho mỗi lần mở form, để bấm gửi 2 lần không bị ghi đôi), `client_time`, `lat` / `lng` (nếu lấy được), `device`, `expected_version`.
- **Ảnh:** chụp bằng camera (không lấy thư viện ảnh ở b7, b9, b19). Upload ngay khi chụp, có trạng thái đang tải và thử lại. Ảnh nén ≤ 1920 px (server cũng nén lại).
- **Khi server trả lỗi:**
  - `VALIDATION`: hiện danh sách `details`, giữ nguyên dữ liệu đã nhập;
  - `VERSION_CONFLICT`: báo "Yêu cầu vừa thay đổi", tải lại chi tiết;
  - `INVALID_TRANSITION`: báo và quay về chi tiết.
- **Thành công:** toast, quay về chi tiết, làm mới.

### 4.5. Tài khoản
- Tên, username, phiên bản app, môi trường.
- Nút đăng xuất.

### 4.6. Nhiều tài khoản trên một máy
Mục đích: người test (và máy dùng chung) chuyển nhanh giữa tài xế XECA và tài xế Sao Nghệ mà không đăng xuất. **Không** có cơ chế một tài khoản tự đổi vai trò — mỗi bước vẫn ghi đúng người thật làm.

**Bật/tắt:**
- Bật ở LAB, STAGING.
- PROD tắt, trừ khi build với `--dart-define=MULTI_ACCOUNT=true`. Khi tắt, đăng nhập tài khoản mới sẽ thay tài khoản cũ như trước.

**Lưu trữ:**
- Tối đa 5 tài khoản. Mỗi tài khoản lưu `token`, `refreshToken`, `exp` và hồ sơ (`username`, tên, loại tài xế) trong `flutter_secure_storage`. **Không lưu mật khẩu.**
- Tài khoản có refresh token bị từ chối vẫn nằm trong danh sách, đánh dấu "cần đăng nhập lại".

**Chuyển tài khoản:**
- Bấm vào tên trên thanh tiêu đề "Việc của tôi" → danh sách tài khoản (tên, nhãn loại tài xế, trạng thái) → chọn để chuyển; "Thêm tài khoản" mở màn đăng nhập.
- Chuyển xong về "Việc của tôi" của tài khoản mới. Dữ liệu đang hiển thị (danh sách, chi tiết, form) được bỏ và tải lại theo tài khoản mới.
- Request của tài khoản cũ còn đang chạy khi chuyển: kết quả bị bỏ, không hiển thị.
- Làm mới token luôn ghi token mới vào **đúng tài khoản sở hữu nó**, kể cả khi đang chuyển tài khoản giữa chừng.

**Nhận diện:**
- Thanh tiêu đề các màn Việc của tôi, Chi tiết, Form luôn hiện tài khoản đang dùng và nhãn màu: XECA (xanh) / Sao Nghệ (cam).
- Form thao tác ghi rõ "Thực hiện với tư cách <username>" ngay trên nút gửi.

**Gợi ý chuyển:**
- Ở màn Chi tiết, nếu tài khoản đang dùng không có thao tác nào mà tài khoản khác đã lưu có, hiện nút "Chuyển sang <username> để <thao tác>".
- App hỏi thử từng tài khoản đã lưu bằng `kv.request.detail` với token của tài khoản đó.

**Gỡ và đổi môi trường:**
- "Gỡ tài khoản" gọi B3 để huỷ phiên trên server rồi xoá khỏi máy. Nếu gỡ tài khoản đang dùng, app chuyển sang tài khoản còn lại (hoặc về đăng nhập).
- "Đăng xuất tất cả" gỡ mọi tài khoản.
- Đổi môi trường (LAB/STAGING/PROD) sẽ gỡ mọi tài khoản trước, vì token không dùng được ở môi trường khác.

### 4.7. Thông báo đẩy (FCM)
- **Dependency:** `firebase_core`, `firebase_messaging`. Duyệt 2026-09-29.
- **Cấu hình Firebase qua `--dart-define`:**
  - biến: `FIREBASE_PROJECT_ID`, `FIREBASE_SENDER_ID`, `FIREBASE_API_KEY`, `FIREBASE_ANDROID_APP_ID`, `FIREBASE_IOS_APP_ID`;
  - khởi tạo bằng `FirebaseOptions`, **không commit** `google-services.json` / `GoogleService-Info.plist`;
  - thiếu biến thì tắt push, app vẫn chạy.
- **Đăng ký token:**
  - Xin quyền thông báo sau khi đăng nhập.
  - Gọi `kv.device.register` cho **mọi tài khoản đã lưu còn phiên** (§4.6). Làm lại khi token đổi, khi thêm tài khoản và khi mở app.
  - Gỡ tài khoản hoặc đăng xuất thì gọi `unregister` bằng tài khoản đó trước khi xoá phiên.
- **Nhận thông báo:**
  - **App đang mở:** hiện thanh báo trong app, có nút "Xem", và làm mới "Việc của tôi".
  - **App nền / đã tắt:** hệ điều hành hiện thông báo. Bấm vào thì mở Chi tiết yêu cầu.
  - Nếu `username` trong thông báo khác tài khoản đang dùng: chuyển sang tài khoản đó trước (§4.6), hoặc mở màn đăng nhập nếu tài khoản cần đăng nhập lại.
- **Android:** quyền `POST_NOTIFICATIONS` (Android 13+).
- **iOS:**
  - bật Push Notifications + Background Modes → Remote notifications;
  - APNs key tải lên Firebase console (việc của người quản trị Firebase).

### 4.8. Mạng yếu và ngoại tuyến (URD 8.1)
**Trạng thái mạng** đo bằng kết quả gọi server, không dùng package theo dõi kết nối:

| Trạng thái | Điều kiện | Hiển thị |
|---|---|---|
| Trực tuyến | Yêu cầu gần nhất có phản hồi trong 10 giây | Không hiện gì |
| Mạng yếu | Quá 10 giây không phản hồi, hoặc lỗi 2 lần liên tiếp | Băng vàng "Mạng yếu – đang đồng bộ (n)" |
| Ngoại tuyến | Lỗi kết nối, hoặc mạng yếu kéo dài quá 60 giây | Băng đỏ "Ngoại tuyến – thao tác sẽ đồng bộ khi có mạng (n)" |

**Dữ liệu tải sẵn:**
- Mỗi lần tải "Việc của tôi" thành công, app lưu danh sách và **chi tiết các việc đang làm** (tối đa 30) cho từng tài khoản.
- Mất mạng thì app hiện dữ liệu đã lưu, kèm dòng "cập nhật lúc …".

**Hàng đợi thao tác:**
- Mọi thao tác ở form §4.4 được ghi vào hàng đợi cục bộ **theo từng tài khoản** (`shared_preferences`), kèm:
  - `op_id`, `client_time`, toạ độ lúc bấm;
  - ảnh chép vào thư mục riêng của app (`path_provider`).
- Có mạng thì gửi ngay:
  - thành công thì như cũ;
  - server từ chối vì nghiệp vụ (VALIDATION…) thì hiện lỗi, giữ form như hiện nay.
- Không gửi được vì mạng thì báo "Đã ghi nhận – sẽ đồng bộ khi có mạng" và quay về chi tiết.
- **Đồng bộ:**
  - theo thứ tự thời gian; thử lại mỗi 15 giây khi còn thao tác chờ, và ngay khi app mở lại hoặc có một request thành công;
  - ảnh tải lên trước, rồi mới gửi thao tác.
- **Kết quả khi đồng bộ:**
  - thành công thì xoá khỏi hàng đợi và làm mới dữ liệu;
  - `WAITING_COUNTERPART` và `WAITING_SOURCE` (Lilog chưa xuất kho xong ở b7 — SPEC XECA §3.1) thì giữ lại, gửi lại sau;
  - lỗi nghiệp vụ (`INVALID_TRANSITION`, `NOT_FOUND`, `FORBIDDEN_ROLE`, `VALIDATION`) thì chuyển sang "Thao tác bị từ chối", kèm lý do. Tài xế xem lại và làm lại theo trạng thái mới.

**Đi tiếp khi ngoại tuyến:**
- Sau khi xếp hàng một thao tác, chi tiết đã lưu được cập nhật **dự đoán**: trạng thái mới và thao tác kế tiếp của tài xế, theo bảng luồng tài xế trong app. Nhờ vậy tài xế làm liên tiếp được, ví dụ b9 → b10 → b11.
- Server vẫn là nơi quyết định: dự đoán sai thì thao tác sau bị từ chối và báo lý do.

**Mã bàn giao b8:** app tự sinh 6 số, hiện ngay trên màn chi tiết (kể cả ngoại tuyến) và gửi kèm thao tác `request_handover`.

## 5. Quyền trên thiết bị
- **Camera:** lúc chụp ảnh.
- **Thông báo:** lúc đăng nhập xong (Android 13+ / iOS hỏi quyền). Từ chối thì app vẫn chạy, không có push.
- **Vị trí (khi đang dùng app):** lúc mở form cần GPS. Nếu bị từ chối thì vẫn gửi được bằng cách nhập lý do (b8, b11); riêng b18 không gửi được.

## 6. Kiểm thử
- **Unit:** cấu hình form theo action; kiểm tra phía app (đủ dòng, lệch cần lý do, ảnh bắt buộc); bóc `details` lỗi; sinh `op_id` một lần.
- **Widget:** Việc của tôi (rỗng / có việc); form `pick_up` báo lỗi khi thiếu ảnh.
- **Nhiều tài khoản (§4.6):** lưu/chuyển/gỡ tài khoản; làm mới token ghi đúng tài khoản sở hữu; request của tài khoản cũ bị bỏ sau khi chuyển; đăng nhập khi tắt tính năng thì thay tài khoản cũ.
- **Tích hợp:** chạy với XECA LAB — tài khoản tài xế đi hết chặng 1 (b4, b6–b11) và chặng 2 (b17–b19).

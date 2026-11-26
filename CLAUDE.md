# CLAUDE.md — XECA Kho vận

Hệ thống thực thi vận chuyển và bàn giao cho luồng BTCOM → Sao Nghệ → VNPOST. Repo là bản clone Lilog (Liberico), chỉ nạp module kho, vận chuyển và các module dùng chung. Đọc trước:
- `docs/xeca/adr/XK-0001..0006`
- `docs/xeca/spec/SPEC-xeca-khovan-v1.md`
- `docs/xeca/NCKT_XECA_KhoVan_Clone_Lilog.md`

## Stack (kế thừa Lilog — ngoại lệ có ADR XK-0001)
- Node.js 22, Express 4 + Pug (SSR), ORM riêng của Lilog (`core/db/models/base.js`).
- PostgreSQL (pg Pool), Redis (session, lock, Bull queue), Bull.
- Validation: **ajv** (`core/db/schemas.js`, `modules/api/schemas.js`).
- Test: `node:test` + `node:assert/strict`.
- Bảng `kv_*`: tạo/cập nhật bằng `node scripts/setup.js db --sync -M xeca-khovan` (model là nguồn). Migration `node-pg-migrate` (`migrations/`) chỉ còn cho module kế thừa và DB đã chạy `kv-core`.

## Scope
- **Chỉ sửa code trong `modules/xeca-khovan/`** cho nghiệp vụ XECA.
- Sửa module kế thừa (`warehouse`, `transport`, `product`, `system`, `api`, `core`) chỉ khi thật cần. Ưu tiên guard nhỏ (`db.hasModel`), có comment nêu lý do, để PR ngược upstream được.
- Module không nạp (sale, purchase, route, kpi, btnet, loyalty…) vẫn nằm trên đĩa. **Không xoá** — tắt bằng `config.modules`.

## Data layers
- **Chủ dữ liệu tồn kho, lô, phiếu kho, sản phẩm là Lilog BTCOM** (XK-0002). XECA không có sổ tồn.
- Dữ liệu dòng hàng và lô trong `kv_request_line` là **bản sao chỉ đọc** từ nguồn.
- Bảng nghiệp vụ XECA: `kv_*`. Báo cáo và bảng kê phải đi qua materialized view, không query bảng nghiệp vụ trực tiếp cho báo cáo.

## Multi-tenant / cách ly
- Single-tenant DB. Ranh giới chủ hàng là `wh.storer` (`kv_request.owner`), ánh xạ người dùng qua `wh.storer.user`.
- Mọi `kv.request.search` phải qua `modules/xeca-khovan/lib/access.js`:
  - `kv_manage`, `kv_ops_xeca`: thấy tất cả;
  - `kv_ops_3pl`: chỉ thấy chủ hàng được gán;
  - `kv_driver`: chỉ thấy việc được gán.
- Mỗi query mới trên `kv_*` phải có test cách ly.

## Quy ước bắt buộc
- **Chuyển trạng thái chỉ qua `modules/xeca-khovan/lib/state-machine.js` → `KvRequest.transition()`.** Cấm `UPDATE status` trực tiếp. `write()` của model chặn field `status`.
- Mỗi lần chuyển trạng thái, trong **một transaction**:
  - cập nhật `status` + `version` (optimistic lock);
  - ghi `kv_checkpoint` (+ `kv_checkpoint_line`);
  - ghi `kv_outbox`.
- Thông báo và gửi sự kiện ra ngoài chỉ chạy **sau commit** (Bull queue `kv-outbox`, `kv-notify`).
- Bảng mới:
  - PK `UUID` (`crypto.randomUUID()`), `TIMESTAMPTZ`, `NUMERIC(13,3)` cho số lượng và kg;
  - Khai báo trong model `models/kv.*.js`; sequence, unique nhiều cột, index cho FK và `created_at` khai báo ở `lib/schema.js` (chạy sau `sync()`/`init()`, idempotent).
  - Trước khi sync DB có dữ liệu: `node scripts/setup.js db --dryrun -M xeca-khovan` để xem thay đổi. Chú ý `sync()` **xoá cột** không còn trong model.
- Input ngoài (API ingest, action từ app) validate bằng ajv trước khi vào nghiệp vụ.
- Tên file `kebab-case.js` trong `lib/`. Model theo quy ước Lilog: `models/kv.<entity>.js`.
- Không log PII (số điện thoại người nhận).
- **Kết nối ngoài (Lilog BTCOM, Telegram…) dùng cơ chế Service Provider** (`sys.service.provider`, cấu hình mã hoá trong DB, sửa trên UI). Không đặt URL/token trong `config/`, không hardcode. Provider của module nằm ở `modules/xeca-khovan/providers/`.
- **File người dùng** (ảnh, đính kèm, mẫu in) ghi/đọc qua `app.storage` (`core/services/storage.js`, ADR XK-0007): đĩa local mặc định, object storage khi có Service Provider `file-storage`. Không ghi thẳng `public/attachments` hay `assets/`.
- Manifest triển khai production nằm ở `deploy/gcp/` (kustomize). Không commit secret (`runtime.js`, mật khẩu).
- Không thêm dependency mới khi chưa được duyệt (`firebase-admin` đã duyệt 29/09/2026 cho thông báo app — ADR XK-0005).

## Lệnh
```bash
docker compose -f scripts/xk/docker-compose.dev.yml up -d   # Postgres :5442, Redis :6392
scripts/xk/setup-db.sh                                      # DB mới: sync model + migration chọn lọc
node scripts/setup.js admin -u admin -p <pw>
node scripts/setup.js passwd -u <username> [-p <pw>] [--force-change] [--keep-sessions]   # đặt lại mật khẩu (bỏ -p = tự sinh), mở khoá, huỷ refresh token API
node scripts/setup.js db --dryrun -M xeca-khovan            # xem trước thay đổi bảng kv_*
node scripts/setup.js db --sync -M xeca-khovan              # tạo/cập nhật bảng kv_* (-m kv.device: 1 model)
node app.js                                                 # http://localhost:3413
npm run test:xeca-khovan                                    # unit test module xeca-khovan
SA_CONFIG=<config DB *_test> npm run test:xeca-khovan:it     # integration — chỉ trên DB *_test cục bộ (xem khối chung)
node scripts/xk/test-push.js <username> [request_id]        # gửi thử thông báo đẩy
npm run lint
deploy/gcp/deploy.sh [--rollback]                          # phát hành production GKE, chạy tay từ nhánh main (deploy/gcp/README.md)
```

## Giả lập Lilog BTCOM (test gói `integ-xeca` ở máy)
Gói `@liberico-ai/integ-xeca` (module tích hợp phía Lilog, repo riêng của team XECA) chạy được trên chính mã nguồn này
như một tiến trình thứ hai: `config/lilog-sim.js`, cổng 3417, DB `lilog_sim_test`, Redis `xk-redis-sim` (6393).
Hướng dẫn đầy đủ: `docs/xeca/HUONG_DAN_TEST_INTEG_XECA.md` · Spec: `SPEC-integ-xeca-tach-goi.md` §4.8.
```bash
scripts/lilog-sim.sh check | link | init-db | seed | setup-xeca ... | connect <user> <mk> | start | smoke | test
```
- Gói đặt trong `packages/integ-xeca/` (gitignored), nối vào `node_modules/@liberico-ai/integ-xeca` bằng `link` (chạy lại sau `npm install`).
- `config/lilog-sim.js`, `config/xeca-test.js` gitignored — tạo từ `*.template.js`. Chỉ DB local `*_test`.
- `warehouse` / `transport` ở đây có thêm phần Lilog đã sửa cho XECA (`close_shortage`, provider `xeca`, `tp.order.wh.permissions()`,
  `o_cancel`, đếm vận đơn chưa huỷ) — chỉ gói dùng; module `xeca-khovan` không gọi. Thay đổi ngoài gói phía Lilog phải đưa sang đây (SPEC §7.3).

## Cấm
- Sửa hoặc tạo phiếu kho (`wh.inventory`) trên XECA để thay cho Lilog BTCOM.
- Query DB của Lilog BTCOM. Chỉ tích hợp qua REST + queue (XK-0003).
- Commit khi chưa được yêu cầu. Không thêm `Co-Authored-By`.

<!-- XECA-SHARED:BEGIN — khối này GIỐNG HỆT nhau ở 3 repo (xeca-khovan, xeca-driver-app, lilog1). Sửa thì sửa cả 3. -->
## Hệ thống XECA Kho vận — 3 repo làm việc cùng nhau

Luồng 20 bước (URD `xeca-khovan/docs/xeca/XECA_URD_QuyTrinh_PhoiHop_BTCOM_SaoNghe_XECA_20Buoc.docx`): BTCOM → Sao Nghệ → VNPOST.
**Lilog BTCOM là chủ tồn kho / lô / phiếu kho** (ADR XK-0002). XECA chỉ thực thi vận chuyển + bàn giao, không có sổ tồn.

| Repo | Đường dẫn | Nhánh làm việc | Remote | Vai trò |
|---|---|---|---|---|
| **XECA Kho vận** (server + web vận hành) | `/workspace/projects/xeca/iptech/xeca-khovan` | `feature/xk-001-bootstrap` | `upstream` = liberico-ai/btnet-core (nguồn clone Lilog) | Module `xeca-khovan`: state machine 20 bước, web vận hành, API cho app, thông báo, tờ khai b9. Cổng 3413 |
| **App tài xế** (Flutter) | `/workspace/projects/xeca/iptech/xeca-driver-app` | `feature/xeca-driver-v1` | `origin` = liberico-ai/xeca-khovan-driver · `upstream` = liberico-ai/btnet-member-app | Tài xế XECA (b6–b8) + tài xế đối tác ở kho trung chuyển (b4, b9–b11, b17–b19); đa tài khoản, FCM, ngoại tuyến |
| **Lilog BTCOM** | `/workspace/projects/ai/lilog1` | `feature/xeca-integration` | `lilog` = gitlab ipcoms-tech/liberico-logistics | Module `integ-xeca`: BTCOM tạo yêu cầu (b1, b14), nhận sự kiện XECA → ship/receive phiếu kho. Cổng 3407 |

**Ai làm bước nào:**
- b1, b14 — BTCOM trên **Lilog**, menu Vận chuyển → XECA → *Tạo yêu cầu XECA*;
- b3, b5, b12, b15, b16, b20 — vận hành trên **web XECA**;
- b4, b6–b11, b17–b19 — tài xế trên **app**;
- b2, b13 — hệ thống.

**Tích hợp (ADR XK-0003 — chỉ REST + queue, không query DB của nhau):**
- **Lilog → XECA:**
  - `POST {XECA}/api/v2/kv.request/ingest` qua Service Provider `xecakv` (class `xeca-khovan`) của Lilog;
  - worker `xeca-push` đẩy khi vận đơn carrier `xeca` chuyển Sẵn sàng / Huỷ.
- **XECA → Lilog:**
  - `POST {Lilog}/integ/xeca/:provider/events` (Bearer = `webhookToken` của provider `xecakv`);
  - bên XECA gửi qua provider `xeca-lilog-btcom` (`mode: log|http`; **mode `log` chỉ ghi log**);
  - outbox gửi tuần tự theo `seq`, retry 10 lần, sweeper 2 phút.
- **Sự kiện:** accepted, rejected, picked_up (b7 → ship), handed_over, handover_refused, stocked_in (b12 → receive), shipped (b17 → ship đúng lô), delivered (b18, giao thiếu → phiếu nhập trả nháp), returned, completed, lot_change.proposed.
- **Handler Lilog** chạy dưới `svc-xeca`; inbox `xeca_event_inbox` (processing/done/failed + error). Lỗi hiện ở *Vận chuyển → XECA → Vận đơn gửi XECA*.

**Kho trung chuyển — hub (ADR XK-0006):**
- "Kho Sao Nghệ" không còn cố định: mỗi hub thuộc một **đối tác** (Sao Nghệ, Văn Minh…). Chặng 1 = kho nguồn → hub, chặng 2 = hub → Bưu điện.
- Lilog: bảng `xeca_hub` (kho, vị trí nhận b12, đối tác), màn *Vận chuyển → XECA → Kho trung chuyển*. Payload gửi XECA có `hub` (bắt buộc).
- XECA: bảng `kv_hub` (điểm bàn giao, geofence, bên nhận / nhà xe / tuyến cho tờ khai), menu *Kho trung chuyển*. Ingest tự upsert mã, tên, đối tác, địa chỉ, toạ độ.
- **Không fallback về setting** (`integ.xeca.sn_*`, `xeca-khovan.geo.*`, `tokhai.receiver/carrier` đã bỏ). Nhãn giao diện dùng "đối tác" / "kho trung chuyển"; vai trò "XECA - Tài xế đối tác".

**Tài liệu (tất cả trong `xeca-khovan/docs/xeca/`):**
- ADR XK-0001..0006;
- `spec/SPEC-xeca-khovan-v1.md` (server; §6.1 FCM, §6.2 nhắc lại, §6.3 ngoại tuyến, §6.4 tờ khai);
- `spec/SPEC-xeca-driver-app-v1.md` (app; §4.6 đa tài khoản, §4.7 FCM, §4.8 ngoại tuyến);
- `spec/SPEC-lilog-btcom-tich-hop.md` (Lilog; §7 màn Tạo yêu cầu XECA);
- `plans/PLAN-lilog-btcom-tich-hop-xeca.md`, `NCKT_XECA_KhoVan_Clone_Lilog.md`.

**Môi trường dev — ĐỌC TRƯỚC KHI CHẠY LỆNH GHI:**
- **DB dev là DB DÙNG CHUNG trên máy chủ từ xa** (`db.lab.liberico.com.vn:15432`): XECA → `xeca_kv`, Lilog → `lilog1`.
  - Cả hai được cố định trong `config/dev.js` (gitignored) của từng repo.
  - **Không chạy script xoá/sửa dữ liệu, test tích hợp, hay `setup.js db --init/--drop` lên đó khi chưa được người dùng đồng ý.**
  - Sự cố 29/09/2026: `it_flow` chạy nhầm lên `xeca_kv` và xoá dữ liệu thật.
- Test tích hợp XECA chỉ trên DB `*_test` cục bộ: docker `xk-pg` (127.0.0.1:5442, user `xk`), `xk-redis` (6392).
  - Chọn config bằng `SA_CONFIG=<file config trỏ xeca_khovan_test>` + `XK_PG_DB=xeca_khovan_test`.
  - `it_flow.js` tự từ chối nếu DB thực kết nối không phải `*_test`.
- **Nhiều server cùng máy:**
  - Redis pub/sub **không tách theo số DB**: server test phải dùng Redis riêng, nếu không sẽ nhận nhầm sự kiện của server dev.
  - Cookie tách theo host chứ không theo cổng: XECA dùng cookie phiên `xk.sid`.
- **Firebase** (thông báo app):
  - project test `xeca-khovan-driver-uat` cho LAB/STAGING; production phải là project riêng;
  - server: service account dán vào provider `xeca-fcm` (`mode: fcm`);
  - app: `env/<env>.json` (gitignored), sinh bằng `dart run tool/firebase_env.dart`.
- **Tài khoản dev:**
  - XECA: `admin`, `lilog` (tích hợp), `taixe.xeca` (tài xế XECA), `taixe.sn01` (tài xế đối tác Sao Nghệ);
  - Lilog: `admin1`, `svc-xeca` (dịch vụ).
  - Script test có thể ký JWT bằng `config.security.secret` của môi trường dev.
- **Điện thoại test:** Pixel 3 qua `adb`, package `vn.xeca.khovan.driver`.

**Quy tắc chung:**
- Spec trước khi code: ghi vào SPEC tương ứng rồi mới làm.
- Chỉ commit khi được yêu cầu, **không thêm Co-Authored-By**, chỉ push khi được yêu cầu.
- Không thêm dependency khi chưa được duyệt.
- **Đã duyệt:** firebase-admin; firebase_core, firebase_messaging, path_provider, image_picker, geolocator.
- **Trong `lilog1` có file không thuộc XECA** (vd `all_sold_products.txt`, `docs/plans/PLAN-bao-cao-doanh-thu-tong-kenh.md`): không commit, không sửa.

**Bẫy đã gặp:**
- Lilog `tp.order` lọc theo chủ hàng của người dùng: vận đơn thiếu `owner` thì `svc-xeca` không thấy. Lilog giờ chặn gửi vận đơn như vậy.
- `ship` / `receive` / `_update_status` của Lilog tự commit riêng, không gộp transaction được. Handler có `preflight()` + inbox để xử lý tiếp khi gửi lại.
- Trang Pug của Lilog phải **tự nạp** `/vendors/vue-element/element.min.js` (+ `chalk.css`) và `/themes/metronic/app/components.js` mới dùng được `el-select` / `model-search`.
  - Chọn sản phẩm dùng `model-search` (tìm theo từ khoá, limit 25), **không** dùng `model-select` (tải cả danh mục).
- Mảng khai báo inline trong template (vd `:domains="[...]"`) tạo mảng mới mỗi lần render → watcher chạy lại → render lặp. Dùng computed.
- `tp.order.is_cod` bắt buộc khi ghi (không tự lấy default).
- Pug không nội suy `#{}` trong attribute.
- Cột DATE bị parse thành nửa đêm giờ máy (lệch UTC): dùng `lib/dates.js`.
- Mẫu in (`res_printable`, Aspose): chuỗi toàn chữ số bị đổi thành số, mất số 0 đầu → ô MST/CCCD/SĐT dùng `format: '{}'`.
- `setup.js db --sync` **xoá cột** không còn trong model: luôn `--dryrun` trước trên DB có dữ liệu.

**Việc còn mở (30/09/2026):**
- Đối tác (Sao Nghệ…) xem tồn kho: cấp tài khoản Lilog chỉ xem (khuyên) hoặc làm màn đọc qua REST trên XECA — chờ người dùng chọn.
- YCBS-01 giai đoạn 1 (`SPEC-ycbs01-giai-doan-1.md`, Arch Lead duyệt §17 ngày 28/10/2026): đã làm trên nhánh `feature/ycbs01` của cả 3 repo, chưa commit. Còn mở §18 (bảng lượt tính phí).
- Lilog: `setup.js db --sync` không có `-M` lỗi ở `pu.order.plan.compare` (model ghi đè `compare` dùng để sắp thứ tự sync) — luôn sync theo module: `db --sync -M integ-xeca`.
- Firebase production, iOS (APNs, GoogleService-Info.plist).
- Arch Lead xác nhận bảng `kv_device`, `kv_notice`.
- PR cho cả 3 nhánh. Hiện chỉ nhánh app đã push lên `origin`.
<!-- XECA-SHARED:END -->

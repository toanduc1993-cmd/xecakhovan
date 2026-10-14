# SPEC — Triển khai XECA Kho vận lên GCP (production)

- **Ngày:** 2026-10-14 · **Trạng thái:** Draft (chờ Arch Lead)
- **Căn cứ:** quyết định với người dùng ngày 14/10/2026; ADR XK-0007 (lưu trữ file).
- **Đọc cùng:** `Dockerfile`, `.dockerignore` (nhánh `dev`), SPEC-xeca-khovan-v1 §10.

## 1. Quyết định

| Hạng mục | Chốt |
|---|---|
| Nơi chạy | GKE `xeca-prd-gke` (project `xeca-prd-21092023`, zone `asia-southeast1-a`), **namespace riêng `xeca-khovan`** |
| Số pod | **2 replica** ngay từ đầu, rải trên 2 node khác nhau |
| File người dùng | Object storage qua provider `file-storage` (ADR XK-0007): bucket GCS private, khoá HMAC. Pod **không** gắn đĩa |
| Postgres | **Database mới `xeca_khovan`** trên Cloud SQL `database-xeca-prd-1` (PG15), user riêng `xeca_khovan`, kết nối IP nội bộ |
| Redis | **1 pod trong namespace**, AOF trên PVC 1 GiB, có `requirepass`, NetworkPolicy chỉ cho pod app |
| Domain | `khovan.xeca.vn`: Ingress riêng + IP tĩnh mới + ManagedCertificate; bản ghi DNS A riêng (DNS only) |
| Image | Artifact Registry `asia-southeast1-docker.pkg.dev/xeca-prd-21092023/xeca-prd-registry/production/xeca-khovan:prod-<sha>` |
| Deploy production | **Chạy tay** bằng `deploy/gcp/deploy.sh`. GitHub **không** deploy production và không có quyền vào GCP |
| Manifest | `deploy/gcp/` trong repo này, YAML + kustomize. **Không commit secret** |

## 2. Thành phần trong namespace `xeca-khovan`

| Đối tượng | Ghi chú |
|---|---|
| `Deployment/xeca-khovan` | 2 replica; `RollingUpdate` `maxSurge: 1`, `maxUnavailable: 0`; `podAntiAffinity` theo hostname; `readinessProbe` và `livenessProbe` `GET /health` |
| `PodDisruptionBudget` | `minAvailable: 1` |
| `Service/xeca-khovan` | ClusterIP + NEG (container-native LB), `BackendConfig` (health check `/health`, `timeoutSec: 120`) |
| `Ingress/xeca-khovan` | class `gce`, IP tĩnh `xeca-khovan`, ManagedCertificate `khovan-xeca-vn`, `FrontendConfig` chuyển HTTP → HTTPS |
| `StatefulSet/redis` + `Service/redis` | 1 replica, `appendonly yes`, PVC 1 GiB |
| `NetworkPolicy` | Redis chỉ nhận kết nối từ pod `app=xeca-khovan`. Cụm **chưa bật** network policy nên hiện chưa có tác dụng; bảo vệ thực tế là `requirepass` |
| `Secret/xeca-khovan-config` | file `runtime.js`, mount `subPath` vào `/app/config/runtime.js`. Tạo bằng `kubectl create secret` từ máy người deploy |
| `Secret/redis` | mật khẩu Redis |

Tài nguyên khởi điểm mỗi pod app: request `250m` CPU / `768Mi` RAM, limit `1536Mi` RAM (Aspose dùng nhiều bộ nhớ khi in). Điều chỉnh sau khi đo. Readiness `GET /health` (kiểm DB + Redis); liveness chỉ kiểm cổng, để DB chập chờn không làm pod khởi động lại hàng loạt.

## 3. Cấu hình `runtime.js` (không commit)
- `port: 3403`, `proxy_mode: 1` (sau GCE LB), cookie phiên `xk.sid` `secure`.
- `database`: host IP nội bộ của Cloud SQL, database `xeca_khovan`, user `xeca_khovan`, pool tối đa 20 mỗi pod.
- `redis`: `redis.xeca-khovan.svc:6379` + mật khẩu.
- `security.secret`: chuỗi ngẫu nhiên mới, **giữ cố định** (khoá mã hoá cấu hình Service Provider và ký JWT). Đổi là mất toàn bộ cấu hình provider.
- `log.path: 'console'` (log ra stdout → Cloud Logging).
- Mẫu ở `deploy/gcp/runtime.example.js`.

## 4. Dựng lần đầu (một lần, cần Arch Lead duyệt)
1. Cloud SQL: tạo database `xeca_khovan`, user `xeca_khovan` (mật khẩu mạnh), `ALTER DATABASE xeca_khovan OWNER TO xeca_khovan`. User này không có quyền trên database khác.
2. GCS: bucket `xeca-khovan-files-prd` (`asia-southeast1`, uniform access, private, lifecycle xoá `tmp/` sau 1 ngày); service account `xeca-khovan-storage` có `roles/storage.objectAdmin` **chỉ trên bucket này**; tạo khoá HMAC cho SA đó.
3. IP tĩnh global `xeca-khovan`. DNS: bản ghi A `khovan.xeca.vn` → IP này, **DNS only** tới khi chứng chỉ Active.
4. `kubectl apply -k deploy/gcp` (namespace, Redis, Service, Ingress…); tạo 2 secret.
5. Khởi tạo bảng: chạy `scripts/xk/setup-db.sh` trong một pod tạm dùng chính image (`kubectl run --rm -it … -- scripts/xk/setup-db.sh`), `--dryrun` trước.
6. `node scripts/setup.js admin -u admin -p <pw>` trong pod tạm.
7. Đăng nhập web, tạo các Service Provider: `file-storage` (`object-storage`, driver `gcs`, khoá HMAC), `xeca-lilog-btcom` (`mode: http`), `xeca-fcm`, `telegram`; đặt setting `xeca-khovan.public_url = https://khovan.xeca.vn`.
8. Bấm Test trên provider `file-storage`; tải thử 1 ảnh qua app tài xế và in thử tờ khai có QR.

## 5. Deploy và rollback (`deploy/gcp/deploy.sh`)
1. Kiểm tra: đang ở nhánh **`main`** (nhánh phát hành production; tạo từ `dev` khi lên production lần đầu), working tree sạch, trùng `origin/main`, context `kubectl` là `gke_xeca-prd-21092023_asia-southeast1-a_xeca-prd-gke`.
2. `docker build` với `GIT_HASH`, `BUILD_TIME`; tag `prod-<sha ngắn>`; push lên Artifact Registry.
3. Ghi image đang chạy và lệnh rollback vào `~/.xeca-khovan/deploy.log` (ngoài repo, không lọt vào image).
4. Hỏi y/n → `kubectl -n xeca-khovan set image deployment/xeca-khovan app=<image>` → `kubectl rollout status`.

Các bước dựng lần đầu chi tiết (lệnh cụ thể): `deploy/gcp/README.md`.
5. Rollback: chạy lệnh đã ghi ở bước 3, hoặc `kubectl -n xeca-khovan rollout undo deployment/xeca-khovan`.

Đổi cấu trúc (thêm biến, sửa tài nguyên…) dùng `kubectl apply -k deploy/gcp`; tag image trong git không phải bản đang chạy — bản đang chạy do `deploy.sh` đặt.

## 6. Việc cần Arch Lead duyệt
- Thêm database và user trên `database-xeca-prd-1` (instance dùng chung với hệ nhà xe).
- Thêm namespace, IP tĩnh, bucket, service account và khoá HMAC trên project production.
- ADR XK-0007.

## 7. Lưu ý vận hành
- Redis 1 pod: Redis khởi động lại thì phiên đăng nhập còn (AOF), nhưng trong lúc Redis tắt thì không đăng nhập được và hàng đợi dừng. Sự kiện gửi Lilog không mất (outbox trong Postgres, sweeper 2 phút).
- Chứng chỉ wildcard `xeca` (`*.xeca.vn`, LB của hệ nhà xe) hết hạn **19/11/2026** — không ảnh hưởng `khovan.xeca.vn` (dùng ManagedCertificate riêng) nhưng cần báo người phụ trách.

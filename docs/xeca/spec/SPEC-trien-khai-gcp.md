# SPEC — Triển khai XECA Kho vận lên GCP (production)

- **Ngày:** 2026-10-14 (rà soát 19/10/2026, §8) · **Trạng thái:** Draft (chờ Arch Lead)
- **Căn cứ:** quyết định với người dùng ngày 14/10/2026; ADR XK-0007 (lưu trữ file); ADR XK-0008 (Gateway dùng chung).
- **Đọc cùng:** `Dockerfile`, `.dockerignore` (nhánh `dev`), SPEC-xeca-khovan-v1 §10.

## 1. Quyết định

| Hạng mục | Chốt |
|---|---|
| Nơi chạy | GKE `xeca-prd-gke` (project `xeca-prd-21092023`, zone `asia-southeast1-a`), **namespace riêng `xeca-khovan`** |
| Số pod | **2 replica** ngay từ đầu, rải trên 2 node khác nhau |
| File người dùng | Object storage qua provider `file-storage` (ADR XK-0007): bucket GCS private, khoá HMAC. Pod **không** gắn đĩa |
| Postgres | **Database mới `xeca_khovan`** trên Cloud SQL `database-xeca-prd-1` (PG15), user riêng `xeca_khovan`, kết nối IP nội bộ |
| Redis | **1 pod trong namespace**, AOF trên PVC 1 GiB, có `requirepass`, NetworkPolicy chỉ cho pod app |
| Domain | `khovan.xeca.vn`: `HTTPRoute` gắn vào **Gateway dùng chung `xeca-gateway/xeca`** (Gateway API, ADR XK-0008); chứng chỉ wildcard `star-xeca` có sẵn qua Certificate Manager map `xeca-gateway`; bản ghi DNS A → IP `xeca-gateway` |
| Image | Artifact Registry `asia-southeast1-docker.pkg.dev/xeca-prd-21092023/xeca-prd-registry/production/xeca-khovan:prod-<sha>` |
| Deploy production | **Chạy tay** bằng `deploy/gcp/deploy.sh`. GitHub **không** deploy production và không có quyền vào GCP |
| Manifest | `deploy/gcp/` trong repo này, YAML + kustomize. **Không commit secret** |

## 2. Thành phần trong namespace `xeca-khovan`

| Đối tượng | Ghi chú |
|---|---|
| `Deployment/xeca-khovan` | 2 replica; `RollingUpdate` `maxSurge: 1`, `maxUnavailable: 0`; `podAntiAffinity` theo hostname; `readinessProbe` `GET /health`, `livenessProbe` kiểm cổng TCP |
| `PodDisruptionBudget` | `minAvailable: 1` |
| `Service/xeca-khovan` | ClusterIP; Gateway tự tạo NEG |
| `HTTPRoute/xeca-khovan` | `khovan.xeca.vn` → Service, gắn listener `https` của Gateway `xeca-gateway/xeca` |
| `HealthCheckPolicy`, `GCPBackendPolicy` | health check `GET /health`; `timeoutSec: 120`, connection draining 30s |
| Namespace `xeca-khovan` | nhãn `xeca.vn/gateway-access: "true"` — điều kiện để gắn route vào Gateway dùng chung |
| `StatefulSet/redis` + `Service/redis` | 1 replica, `appendonly yes`, PVC 1 GiB |
| `NetworkPolicy` | Redis chỉ nhận kết nối từ pod `app=xeca-khovan`. Cụm **chưa bật** network policy nên hiện chưa có tác dụng; bảo vệ thực tế là `requirepass` |
| `Secret/xeca-khovan-config` | file `runtime.js`, mount `subPath` vào `/app/config/runtime.js`. Tạo bằng `kubectl create secret` từ máy người deploy |
| `Secret/redis` | mật khẩu Redis |
| `Job/xeca-khovan-setup` (`setup-job.yaml`, không nằm trong kustomization) | chạy tay khi tạo / cập nhật bảng: cùng image và Secret config với app |

Tài nguyên khởi điểm mỗi pod app: request `250m` CPU / `768Mi` RAM, limit `1536Mi` RAM (Aspose dùng nhiều bộ nhớ khi in). Điều chỉnh sau khi đo. Readiness `GET /health` (kiểm DB + Redis); liveness chỉ kiểm cổng, để DB chập chờn không làm pod khởi động lại hàng loạt.

## 2b. Gateway dùng chung — namespace `xeca-gateway` (ADR XK-0008)

Tài nguyên hạ tầng dùng chung cho domain XECA, manifest ở `deploy/gcp/gateway/`. **Sửa cần Arch Lead duyệt.**

| Đối tượng | Ghi chú |
|---|---|
| `Gateway/xeca` | class `gke-l7-global-external-managed`; IP tĩnh global `xeca-gateway`; annotation `networking.gke.io/certmap: xeca-gateway` |
| listener `https` (443) | nhận `HTTPRoute` từ namespace có nhãn `xeca.vn/gateway-access: "true"` |
| listener `http` (80) | chỉ nhận route trong `xeca-gateway` |
| `HTTPRoute/http-to-https` | mọi request HTTP → 301 HTTPS |
| Certificate Manager map `xeca-gateway` (gcloud) | entry `khovan.xeca.vn` → chứng chỉ `star-xeca`. Domain mới gắn vào Gateway thì thêm entry |
| Firewall `gkegw-xeca-gateway-to-pods` (gcloud, **project host Shared VPC `xeca-prd-network-21092023`**) | INGRESS từ `35.191.0.0/16`, `130.211.0.0/22` (health check + proxy của LB) vào node tag `gke-xeca-prd-gke-422c2b57-node`, chỉ cổng pod của app sau Gateway (`tcp:3403`). Gateway đi thẳng vào pod qua NEG; controller không tự tạo rule trên Shared VPC. App mới gắn vào Gateway thì thêm cổng |

Ingress hiện có của hệ nhà xe giữ nguyên; chuyển sang Gateway là việc riêng.

## 3. Cấu hình `runtime.js` (không commit)
- `port: 3403`, `proxy_mode: 1` (sau load balancer của Gateway), cookie phiên `xk.sid` `secure`.
- `database`: host IP nội bộ của Cloud SQL, database `xeca_khovan`, user `xeca_khovan`, pool tối đa 20 mỗi pod.
- `redis`: `redis.xeca-khovan.svc:6379` + mật khẩu.
- `security.secret`: chuỗi ngẫu nhiên mới, **giữ cố định** (khoá mã hoá cấu hình Service Provider và ký JWT). Đổi là mất toàn bộ cấu hình provider.
- `log.path: 'console'` (log ra stdout → Cloud Logging).
- Mẫu ở `deploy/gcp/runtime.example.js`.

## 4. Dựng lần đầu (một lần, cần Arch Lead duyệt)
1. Cloud SQL: tạo database `xeca_khovan`, user `xeca_khovan` (mật khẩu mạnh), `ALTER DATABASE xeca_khovan OWNER TO xeca_khovan`. User này không có quyền trên database khác.
2. GCS: bucket `xeca-khovan-files-prd` (`asia-southeast1`, uniform access, private, lifecycle xoá `tmp/` sau 1 ngày); service account `xeca-khovan-storage` có `roles/storage.objectAdmin` **chỉ trên bucket này**; tạo khoá HMAC cho SA đó.
3. Gateway dùng chung (một lần cho cả cụm): bật Gateway API trên cụm (`--gateway-api=standard`, không tạo lại node); IP tĩnh global `xeca-gateway`; Certificate Manager map `xeca-gateway` + entry `khovan.xeca.vn` → `star-xeca`; `kubectl apply -k deploy/gcp/gateway`; firewall `gkegw-xeca-gateway-to-pods` trên project host (§2b). DNS: bản ghi A `khovan.xeca.vn` → IP `xeca-gateway` (chứng chỉ có sẵn, không phải chờ; qua proxy Cloudflare được với SSL Full (strict)).
4. Namespace + 2 secret (`redis`, `xeca-khovan-config`). Không cần secret kéo image: node kéo từ Artifact Registry cùng project bằng service account của node (như các app nhà xe).
5. Image đầu tiên: `deploy.sh` khi chưa có deployment chỉ build + push rồi in tag (§5).
6. Tạo bảng **trước khi chạy app**: Job `setup-job.yaml` với image vừa push — lần 1 `setup.js db --dryrun -M xeca-khovan`, lần 2 `scripts/xk/setup-db.sh`. Image phải có `node-pg-migrate` (ở `dependencies`, không phải `devDependencies`, vì image cài `--omit=dev`); Cloud SQL chỉ mở IP nội bộ nên không chạy migration từ máy ngoài được.
7. `IMAGE=<image> deploy/gcp/deploy.sh --apply` (Redis, app, HTTPRoute, policy với image thật).
8. Admin: `setup.js admin -u admin -p <mật khẩu tạm ngẫu nhiên>` (mặc định `1` bị chính sách mật khẩu ≥ 10 ký tự từ chối) rồi **ngay** `setup.js passwd -u admin --force-change` (sinh mật khẩu ngẫu nhiên, bắt đổi khi đăng nhập), chạy bằng `kubectl exec` vào pod app.
9. Đăng nhập web, **trước khi mở cho người dùng**: tạo provider `file-storage` (`object-storage`, driver `gcs`, khoá HMAC) và bấm Test. Chưa có provider thì file tải lên ghi vào đĩa riêng của từng pod — lệch giữa 2 pod, mất khi deploy lại.
10. Provider `xeca-lilog-btcom` (`mode: http`), `xeca-fcm`, `telegram`; setting `xeca-khovan.public_url = https://khovan.xeca.vn`; tải thử 1 ảnh qua app tài xế và in thử tờ khai có QR.

## 5. Deploy và rollback (`deploy/gcp/deploy.sh`)
1. Kiểm tra: đang ở nhánh **`main`** (nhánh phát hành production; tạo từ `dev` khi lên production lần đầu), working tree sạch, trùng `origin/main`, context `kubectl` là `gke_xeca-prd-21092023_asia-southeast1-a_xeca-prd-gke`.
2. `docker build` với `GIT_HASH`, `BUILD_TIME`; tag `prod-<sha ngắn>`; push lên Artifact Registry.
3. Ghi image đang chạy và lệnh rollback vào `~/.xeca-khovan/deploy.log` (ngoài repo, không lọt vào image).
4. Hỏi y/n → `kubectl -n xeca-khovan set image deployment/xeca-khovan app=<image>` → `kubectl rollout status`.
   Lần đầu (chưa có deployment): dừng sau bước 2, in image vừa push và các bước tiếp theo (§4.6–4.7).
5. Rollback: chạy lệnh đã ghi ở bước 3, hoặc `kubectl -n xeca-khovan rollout undo deployment/xeca-khovan`.

Các bước dựng lần đầu chi tiết (lệnh cụ thể): `deploy/gcp/README.md`.

Đổi cấu trúc (thêm biến, sửa tài nguyên…) dùng `deploy/gcp/deploy.sh --apply`: render kustomization, thay tag giữ chỗ `bootstrap` bằng image đang chạy, `kubectl diff`, hỏi y/n rồi apply. Không `kubectl apply -k` trần — client-side apply ghi đè cả trường image do `set image` đặt, kéo về `bootstrap` (không có trên registry).

## 6. Việc cần Arch Lead duyệt
- Thêm database và user trên `database-xeca-prd-1` (instance dùng chung với hệ nhà xe).
- Thêm namespace, IP tĩnh, bucket, service account và khoá HMAC trên project production.
- Bật Gateway API trên cụm `xeca-prd-gke`; Gateway dùng chung `xeca-gateway` (ADR XK-0008).
- Firewall `gkegw-xeca-gateway-to-pods` trên project host Shared VPC `xeca-prd-network-21092023` (mạng dùng chung với hệ nhà xe).
- ADR XK-0007, ADR XK-0008.

## 7. Lưu ý vận hành
- Redis 1 pod: Redis khởi động lại thì phiên đăng nhập còn (AOF), nhưng trong lúc Redis tắt thì không đăng nhập được và hàng đợi dừng. Sự kiện gửi Lilog không mất (outbox trong Postgres, sweeper 2 phút).
- Chứng chỉ wildcard `*.xeca.vn` của hệ nhà xe (Certificate Manager `star-xeca`, map `xeca` trên LB 35.244.154.206) là chứng chỉ **Google quản lý, tự gia hạn** qua DNS authorization (`_acme-challenge.xeca.vn` CNAME). Không được xoá bản ghi CNAME đó. `khovan.xeca.vn` cũng dùng chứng chỉ này (qua map `xeca-gateway`) — CNAME đó là điều kiện sống còn cho cả hai.

## 8. Rà soát trước khi dựng (19/10/2026)
| # | Phát hiện | Xử lý |
|---|---|---|
| 1 | Chưa có nhánh `main`; `Dockerfile`, `.dockerignore` chỉ có trên `dev` | Tạo `main` từ `dev` khi lên production lần đầu (§5.1) |
| 2 | `node-pg-migrate` ở `devDependencies` → image (`--omit=dev`) không chạy được `setup-db.sh` | Chuyển sang `dependencies` (đã có trong lockfile, không phải dependency mới) |
| 3 | `deploy.sh` đọc image đang chạy trước khi build → lần đầu lỗi vì chưa có deployment | Chưa có deployment: chỉ build + push, in bước tiếp |
| 4 | README dùng `kustomize edit` (máy deploy không có `kustomize`) | `deploy.sh --apply` (dùng `kubectl kustomize` có sẵn) |
| 5 | Tạo bảng bằng `exec` vào pod app phụ thuộc app khởi động được trên DB trống | Job `setup-job.yaml` chạy trước app |
| 6 | Secret `regcred-repo-edsolabs` chỉ cho `repo.edsolabs.com`, không phải Artifact Registry | Bỏ `imagePullSecrets` — node kéo bằng service account |
| 7 | `setup.js admin` đặt mật khẩu `1` | Đặt lại ngay bằng `setup.js passwd --force-change` |
| 8 | README ghi "`apply -k` không đổi image đang chạy" — sai: apply ghi đè image về tag `bootstrap` | `deploy.sh --apply` giữ image đang chạy |
| 9 | Dựng thật: Job lỗi `Cannot find module 'yargs'` (gói dev) | `yargs` vào `dependencies`; quét `require()` của code chạy server: không còn gói dev nào |
| 10 | Dựng thật: `setup-db.sh` lỗi `relation "kv_request" does not exist` — `Db._ordered_models` sort bằng `Model.compare` (không bắc cầu), tạo `kv_request_line` trước `kv_request` | Sắp xếp topo theo `relationship` + `_depends_on` (`core/db/index.js`), test `test_model_order.js`; chạy đủ `setup-db.sh` trên DB trống, chủ DB không phải superuser |
| 11 | `setup.js admin` mặc định mật khẩu `1` bị chính sách mật khẩu từ chối | Tạo bằng mật khẩu tạm ngẫu nhiên, rồi `passwd --force-change` |
| 12 | Dựng thật: pod Ready nhưng LB trả `fault filter abort` / `no healthy upstream`, backend `UNHEALTHY`. Cụm dùng Shared VPC, firewall ở project host chỉ có rule NodePort của ingress cũ; Gateway vào pod qua NEG ở cổng 3403. Rà soát ban đầu bỏ sót vì không kiểm mạng của cụm | Firewall `gkegw-xeca-gateway-to-pods` (§2b, README bước 3) |

Đã kiểm, không cần đổi: Cloud SQL PG15, IP nội bộ `10.103.182.3`, `max_connections` 1800; chứng chỉ `star-xeca` ACTIVE; Artifact Registry `xeca-prd-registry`; job lặp (Bull `jobId` cố định, lịch hệ thống `jobId` theo lần chạy) không chạy trùng khi 2 pod; CPU request còn đủ cho 2 pod + 1 pod surge + Redis nhưng chật (node 69–96%) — đo lại sau khi chạy.

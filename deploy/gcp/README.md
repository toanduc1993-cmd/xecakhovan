# Triển khai XECA Kho vận lên GCP (production)

Đặc tả: [SPEC-trien-khai-gcp](../../docs/xeca/spec/SPEC-trien-khai-gcp.md). Lưu trữ file: [ADR XK-0007](../../docs/xeca/adr/XK-0007-luu-tru-file-object-storage.md). Gateway dùng chung: [ADR XK-0008](../../docs/xeca/adr/XK-0008-gateway-dung-chung.md).

| File | Nội dung |
|---|---|
| `kustomization.yaml` | Gom manifest, namespace `xeca-khovan` |
| `app.yaml` | Deployment 2 pod, PDB, Service |
| `redis.yaml` | Redis 1 pod (AOF, PVC 1 GiB), NetworkPolicy |
| `route.yaml` | `HTTPRoute` `khovan.xeca.vn` gắn vào Gateway dùng chung; `HealthCheckPolicy` (`/health`), `GCPBackendPolicy` (timeout 120s) |
| `gateway/` | **Dùng chung, cần Arch Lead duyệt khi sửa**: namespace `xeca-gateway`, Gateway `xeca` (IP `xeca-gateway`, certmap `xeca-gateway`), route HTTP → HTTPS |
| `runtime.example.js` | Mẫu config — bản thật **không commit** |
| `setup-job.yaml` | Job tạo / cập nhật bảng (không nằm trong kustomization) |
| `setup-job.sh` | Chạy một lệnh DB bằng `setup-job.yaml` (`dryrun`, `sync`, lệnh tuỳ ý) |
| `deploy.sh` | Phát hành (kèm dryrun + sync DB) / rollback, chạy tay |

Biến dùng trong các lệnh dưới:

```bash
export PROJECT=xeca-prd-21092023 REGION=asia-southeast1
export CTX=gke_xeca-prd-21092023_asia-southeast1-a_xeca-prd-gke NS=xeca-khovan
```

## Dựng lần đầu (cần Arch Lead duyệt — SPEC §6)

**1. Cloud SQL** — database và user riêng trên `database-xeca-prd-1`:

```bash
gcloud sql users create xeca_khovan --instance=database-xeca-prd-1 --project=$PROJECT --password='<mật khẩu>'
gcloud sql databases create xeca_khovan --instance=database-xeca-prd-1 --project=$PROJECT
# Rồi bằng user postgres (Cloud SQL Studio hoặc psql). postgres trên Cloud SQL không phải superuser thật:
# phải là thành viên role xeca_khovan mới đổi chủ được ("must be member of role").
#   GRANT xeca_khovan TO postgres;
#   ALTER DATABASE xeca_khovan OWNER TO xeca_khovan;
#   REVOKE xeca_khovan FROM postgres;
# PG15: schema public thuộc pg_database_owner -> chủ DB tạo được bảng và extension pg_trgm (setup-db.sh cần).
```

**2. Bucket + khoá HMAC** cho provider `file-storage`:

```bash
gcloud storage buckets create gs://xeca-khovan-files-prd --project=$PROJECT --location=$REGION \
  --uniform-bucket-level-access --public-access-prevention
cat > /tmp/lifecycle.json <<'EOF'
{"rule":[{"action":{"type":"Delete"},"condition":{"age":1,"matchesPrefix":["tmp/"]}}]}
EOF
gcloud storage buckets update gs://xeca-khovan-files-prd --lifecycle-file=/tmp/lifecycle.json
gcloud iam service-accounts create xeca-khovan-storage --project=$PROJECT --display-name="XECA Kho vận - lưu file"
gcloud storage buckets add-iam-policy-binding gs://xeca-khovan-files-prd \
  --member=serviceAccount:xeca-khovan-storage@$PROJECT.iam.gserviceaccount.com --role=roles/storage.objectAdmin
gcloud storage hmac create xeca-khovan-storage@$PROJECT.iam.gserviceaccount.com --project=$PROJECT
# Ghi lại accessId + secret (secret chỉ hiện một lần) → dán vào provider file-storage ở bước 8.
```

Nếu bucket dùng `prefix` (vd `prod/`) thì lifecycle phải là `prod/tmp/`.

**3. Gateway dùng chung** (một lần cho cả cụm — ADR XK-0008):

```bash
# Bật Gateway API: chỉ cài CRD + GatewayClass, không tạo lại node. Nên làm giờ thấp điểm.
gcloud container clusters update xeca-prd-gke --zone asia-southeast1-a --project=$PROJECT --gateway-api=standard
kubectl --context $CTX get gatewayclass   # phải thấy gke-l7-global-external-managed

# IP tĩnh global cho Gateway
gcloud compute addresses create xeca-gateway --global --project=$PROJECT
gcloud compute addresses describe xeca-gateway --global --project=$PROJECT --format='value(address)'

# Certificate map: khovan.xeca.vn dùng lại chứng chỉ wildcard star-xeca (Google quản lý, tự gia hạn)
gcloud certificate-manager maps create xeca-gateway --project=$PROJECT
gcloud certificate-manager maps entries create khovan-xeca-vn --map=xeca-gateway \
  --hostname=khovan.xeca.vn --certificates=star-xeca --project=$PROJECT

kubectl --context $CTX apply -k deploy/gcp/gateway
kubectl --context $CTX -n xeca-gateway get gateway xeca   # PROGRAMMED=True, ADDRESS = IP trên

# Firewall cho load balancer vào pod. Cụm dùng Shared VPC (mạng xeca-prd-network-01 của project host
# xeca-prd-network-21092023): Gateway controller KHÔNG tự tạo rule. Gateway đi thẳng vào IP pod qua NEG, nên rule
# k8s-fw-l7-… của ingress cũ (chỉ mở NodePort 30000-32767) không dùng được. Thiếu rule: health check thấy pod
# UNHEALTHY, LB trả "fault filter abort" / "no healthy upstream". Cần quyền tạo firewall trên project host.
gcloud compute firewall-rules create gkegw-xeca-gateway-to-pods \
  --project=xeca-prd-network-21092023 --network=xeca-prd-network-01 \
  --direction=INGRESS --priority=1000 \
  --source-ranges=35.191.0.0/16,130.211.0.0/22 \
  --allow=tcp:3403 \
  --target-tags=gke-xeca-prd-gke-422c2b57-node \
  --description="Gateway xeca-gateway/xeca: health check + traffic proxy vào pod qua NEG"
```

Rule chỉ mở cổng của app sau Gateway (3403 = XECA Kho vận), từ 2 dải IP health check/proxy của Google. Gắn app khác vào Gateway thì thêm cổng `targetPort` của app đó: `gcloud compute firewall-rules update gkegw-xeca-gateway-to-pods --project=xeca-prd-network-21092023 --allow=tcp:3403,tcp:<cổng>`.

DNS (Cloudflare của `xeca.vn`): bản ghi **A `khovan.xeca.vn` → IP `xeca-gateway`**. Chứng chỉ có sẵn nên không phải chờ cấp, bật proxy Cloudflare (mây cam) cũng được — khi đó đặt SSL/TLS của Cloudflare là **Full (strict)**.

Hệ thống khác gắn domain vào Gateway này: gắn nhãn `xeca.vn/gateway-access=true` cho namespace, thêm entry vào map `xeca-gateway`, khai `HTTPRoute` trong namespace của mình, **thêm cổng pod của mình vào firewall `gkegw-xeca-gateway-to-pods`**.

**4. Namespace + secret:**

```bash
kubectl --context $CTX apply -f deploy/gcp/namespace.yaml
kubectl --context $CTX -n $NS create secret generic redis --from-literal=password="$(openssl rand -hex 24)"
# runtime.js: chép runtime.example.js ra NGOÀI repo, điền (mật khẩu Redis lấy từ secret redis vừa tạo:
#   kubectl --context $CTX -n $NS get secret redis -o jsonpath='{.data.password}' | base64 -d)
kubectl --context $CTX -n $NS create secret generic xeca-khovan-config --from-file=runtime.js=<đường dẫn runtime.js>
```

Không cần secret kéo image: node kéo từ Artifact Registry cùng project bằng service account của node.

**5. Image đầu tiên:** đứng ở nhánh `main` sạch (trùng `origin/main`), chạy `deploy/gcp/deploy.sh`. Chưa có deployment nên script chỉ build + push rồi in image:

```bash
deploy/gcp/deploy.sh
export IMAGE=asia-southeast1-docker.pkg.dev/$PROJECT/xeca-prd-registry/production/xeca-khovan:prod-<sha>   # dòng script in ra
```

**6. Tạo bảng — trước khi chạy app**, bằng `setup-job.sh` (Job `setup-job.yaml`, cùng image, cùng Secret config). Mỗi lần một lệnh; Job giữ lại để đọc log, tự xoá sau 1 ngày:

```bash
deploy/gcp/setup-job.sh --image $IMAGE dryrun                  # xem trước
deploy/gcp/setup-job.sh --image $IMAGE 'scripts/xk/setup-db.sh' # DB mới: sync model + migration chọn lọc
```

**7. Chạy app + route:**

```bash
IMAGE=$IMAGE deploy/gcp/deploy.sh --apply   # render kustomization, thay tag bootstrap bằng $IMAGE, diff, hỏi y/n, apply, chờ rollout
```

**Không** dùng `kubectl apply -k deploy/gcp` trần: nó đặt image về tag `bootstrap` (không có trên registry) và rollout kẹt.

Route: `kubectl --context $CTX -n $NS get httproute xeca-khovan -o yaml` → `status.parents[].conditions` có `Accepted=True`, `ResolvedRefs=True`; `curl -I https://khovan.xeca.vn/health` trả 200 (LB mất vài phút để nhận backend lần đầu).

Trả `fault filter abort` / `no healthy upstream` dù pod Ready: xem health check phía GCP —
`gcloud compute backend-services list --global --project=$PROJECT --filter="name~xeca-khovan"` rồi `gcloud compute backend-services get-health <tên> --global --project=$PROJECT`. `UNHEALTHY` thường là thiếu firewall `gkegw-xeca-gateway-to-pods` (bước 3).

**8. Admin** — `setup.js admin` mặc định đặt mật khẩu `1`, bị chính sách mật khẩu (≥ 10 ký tự) từ chối, nên tạo bằng mật khẩu tạm ngẫu nhiên rồi xoay ngay:

```bash
kubectl --context $CTX -n $NS exec deploy/xeca-khovan -- node scripts/setup.js admin -u admin -p "$(openssl rand -base64 24)"
kubectl --context $CTX -n $NS exec deploy/xeca-khovan -- node scripts/setup.js passwd -u admin --force-change   # in mật khẩu mới 1 lần, bắt đổi khi đăng nhập
```

**9. Cấu hình trên web** (`https://khovan.xeca.vn`, tài khoản admin). **Làm `file-storage` trước khi cho người dùng vào**: chưa có provider thì file tải lên ghi vào đĩa riêng của từng pod — lệch giữa 2 pod, mất khi deploy lại.
- Service Provider `file-storage`, class `object-storage`: `driver: gcs`, `bucket: xeca-khovan-files-prd`, `accessKey`/`secretKey` = HMAC → bấm **Test**.
- Setting `xeca-khovan.public_url = https://khovan.xeca.vn`.
- Provider `xeca-lilog-btcom` (`mode: http`), `xeca-fcm` (Firebase project **production**, không dùng `xeca-khovan-driver-uat`), `telegram`.
- In thử tờ khai có QR; tải thử 1 ảnh từ app tài xế.

## Phát hành

```bash
git checkout main && git pull
deploy/gcp/deploy.sh          # build, push, dryrun DB, hỏi y/n, sync bảng kv_*, set image, chờ rollout
deploy/gcp/deploy.sh --rollback
```

`deploy.sh` làm theo thứ tự:
1. build + push image;
2. chạy `setup.js db --dryrun -M xeca-khovan` bằng image **mới** (Job `setup-job.yaml`) và in thay đổi;
3. hỏi y/n. Nếu dryrun có lệnh **MẤT DỮ LIỆU** (DROP COLUMN…) thì phải gõ `mat du lieu`, kể cả khi chạy `-y`. Muốn bỏ qua phải dùng `--allow-data-loss`;
4. `setup.js db --sync -M xeca-khovan`. Dryrun không in thay đổi nào (kể cả index/sequence/view còn thiếu) thì **tự bỏ qua** bước này; muốn vẫn sync thì thêm `--force-sync`. Sync lỗi thì dừng, app vẫn chạy bản cũ;
5. set image, chờ rollout.

`--skip-db` bỏ cả bước 2 và 4 (không dryrun), chỉ dùng khi chắc chắn bản mới không đổi model `kv_*`. `--rollback` chỉ quay lại image, **không** quay lại DB.

Chạy lẻ một lệnh DB (lần dựng đầu, sửa tay): `deploy/gcp/setup-job.sh dryrun | sync | '<lệnh>'`. Mặc định dùng image `prod-<HEAD>`, đổi bằng `--image`.

Module khác (Lilog BTCOM) deploy và sync riêng bên đó.

Nhật ký và lệnh rollback từng lần: `~/.xeca-khovan/deploy.log`.

Đổi cấu trúc (tài nguyên, probe, route…): sửa YAML, commit lên `main`, rồi `deploy/gcp/deploy.sh --apply`. Script giữ image đang chạy, in `kubectl diff` và hỏi trước khi apply. **Không** dùng `kubectl apply -k deploy/gcp` trần: `apply` ghi đè cả image về tag `bootstrap` của `kustomization.yaml`.

## Lưu ý
- Cụm chưa bật network policy: `NetworkPolicy` của Redis chưa có tác dụng, lớp bảo vệ là `requirepass`.
- `security.secret` trong runtime.js giữ cố định — đổi là mất cấu hình Service Provider (mã hoá bằng khoá này).
- Kết nối DB: 2 pod × `max: 20`. Tăng số pod thì tính lại.

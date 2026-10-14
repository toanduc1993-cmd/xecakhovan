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
| `deploy.sh` | Phát hành / rollback, chạy tay |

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
# Rồi bằng user postgres: ALTER DATABASE xeca_khovan OWNER TO xeca_khovan;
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
```

DNS (Cloudflare của `xeca.vn`): bản ghi **A `khovan.xeca.vn` → IP `xeca-gateway`**. Chứng chỉ có sẵn nên không phải chờ cấp, bật proxy Cloudflare (mây cam) cũng được — khi đó đặt SSL/TLS của Cloudflare là **Full (strict)**.

Hệ thống khác gắn domain vào Gateway này: gắn nhãn `xeca.vn/gateway-access=true` cho namespace, thêm entry vào map `xeca-gateway`, khai `HTTPRoute` trong namespace của mình.

**4. Namespace, secret, manifest:**

```bash
kubectl --context $CTX apply -f deploy/gcp/namespace.yaml
# Secret kéo image: chép secret đang dùng ở namespace nhà xe
kubectl --context $CTX -n s22nbaeqxeca-production get secret regcred-repo-edsolabs -o json \
  | jq '{apiVersion, kind, type, data, metadata: {name: "regcred"}}' | kubectl --context $CTX -n $NS apply -f -
kubectl --context $CTX -n $NS create secret generic redis --from-literal=password="$(openssl rand -hex 24)"
# runtime.js: chép runtime.example.js ra NGOÀI repo, điền (mật khẩu Redis lấy từ secret redis vừa tạo)
kubectl --context $CTX -n $NS create secret generic xeca-khovan-config --from-file=runtime.js=<đường dẫn runtime.js>
```

**5. Image đầu tiên + manifest:** đứng ở nhánh `main` sạch, chạy `deploy/gcp/deploy.sh` tới bước push (trả lời `n` ở câu hỏi cập nhật), rồi:

```bash
cd deploy/gcp && kustomize edit set image xeca-khovan=asia-southeast1-docker.pkg.dev/$PROJECT/xeca-prd-registry/production/xeca-khovan:prod-<sha> && cd -
kubectl --context $CTX apply -k deploy/gcp
```

(hoặc `apply -k` với tag `bootstrap` rồi `deploy.sh` — pod sẽ lỗi kéo image cho tới khi deploy.sh đặt tag thật).

**6. Tạo bảng** — pod tạm dùng chính image, xem trước rồi mới sync:

```bash
kubectl --context $CTX -n $NS exec -it deploy/xeca-khovan -- node scripts/setup.js db --dryrun -M xeca-khovan
kubectl --context $CTX -n $NS exec -it deploy/xeca-khovan -- scripts/xk/setup-db.sh
kubectl --context $CTX -n $NS exec -it deploy/xeca-khovan -- node scripts/setup.js admin -u admin -p '<mật khẩu>'
kubectl --context $CTX -n $NS rollout restart deployment/xeca-khovan
```

**7. Kiểm tra route:** `kubectl --context $CTX -n $NS get httproute xeca-khovan -o yaml` → `status.parents[].conditions` có `Accepted=True`, `ResolvedRefs=True`; `curl -I https://khovan.xeca.vn/health` trả 200 (LB mất vài phút để nhận backend lần đầu).

**8. Cấu hình trên web** (`https://khovan.xeca.vn`, tài khoản admin):
- Service Provider `file-storage`, class `object-storage`: `driver: gcs`, `bucket: xeca-khovan-files-prd`, `accessKey`/`secretKey` = HMAC → bấm **Test**.
- Setting `xeca-khovan.public_url = https://khovan.xeca.vn`.
- Provider `xeca-lilog-btcom` (`mode: http`), `xeca-fcm`, `telegram`.
- In thử tờ khai có QR; tải thử 1 ảnh từ app tài xế.

## Phát hành

```bash
git checkout main && git pull
deploy/gcp/deploy.sh          # build, push, hỏi y/n, set image, chờ rollout
deploy/gcp/deploy.sh --rollback
```

Nhật ký và lệnh rollback từng lần: `~/.xeca-khovan/deploy.log`. Đổi cấu trúc (tài nguyên, probe…) thì sửa YAML rồi `kubectl apply -k deploy/gcp` — `apply` không đổi image đang chạy nếu không sửa `images:`.

## Lưu ý
- Cụm chưa bật network policy: `NetworkPolicy` của Redis chưa có tác dụng, lớp bảo vệ là `requirepass`.
- `security.secret` trong runtime.js giữ cố định — đổi là mất cấu hình Service Provider (mã hoá bằng khoá này).
- Kết nối DB: 2 pod × `max: 20`. Tăng số pod thì tính lại.

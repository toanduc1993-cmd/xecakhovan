#!/usr/bin/env bash
# Phát hành XECA Kho vận lên production GKE (SPEC-trien-khai-gcp §5). Chạy TAY từ máy người deploy —
# GitHub không deploy production.
#
#   deploy/gcp/deploy.sh            build + push -> xem trước DB (dryrun) -> hỏi y/n -> sync bảng kv_* -> cập nhật deployment
#   deploy/gcp/deploy.sh -y         không hỏi (trừ khi dryrun có lệnh MẤT DỮ LIỆU)
#   deploy/gcp/deploy.sh --skip-db  bỏ bước DB — chỉ khi chắc chắn bản mới không đổi model kv_*
#   deploy/gcp/deploy.sh --allow-data-loss   chấp nhận lệnh mất dữ liệu (DROP COLUMN…) mà không phải gõ xác nhận
#   deploy/gcp/deploy.sh --rollback chạy lại image trước đó (kubectl rollout undo) — KHÔNG quay lại DB
#   deploy/gcp/deploy.sh --apply    áp manifest deploy/gcp (đổi cấu trúc) mà GIỮ image đang chạy;
#                                   IMAGE=<image> deploy/gcp/deploy.sh --apply  — lần đầu, chưa có deployment
#
# Cần: docker, gcloud (đã `gcloud auth configure-docker asia-southeast1-docker.pkg.dev`), kubectl.
set -euo pipefail

PROJECT=xeca-prd-21092023
CONTEXT=gke_xeca-prd-21092023_asia-southeast1-a_xeca-prd-gke
NAMESPACE=xeca-khovan
DEPLOYMENT=xeca-khovan
CONTAINER=app
BRANCH=main
REPO=asia-southeast1-docker.pkg.dev/${PROJECT}/xeca-prd-registry/production/xeca-khovan
LOG_DIR="${HOME}/.xeca-khovan"
LOG="${LOG_DIR}/deploy.log"

ASSUME_YES=false
ROLLBACK=false
APPLY=false
SKIP_DB=false
ALLOW_LOSS=false
for arg in "$@"; do
    case "$arg" in
        -y|--yes) ASSUME_YES=true ;;
        --rollback) ROLLBACK=true ;;
        --apply) APPLY=true ;;
        --skip-db) SKIP_DB=true ;;
        --allow-data-loss) ALLOW_LOSS=true ;;
        -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
        *) echo "Tham số lạ: $arg" >&2; exit 2 ;;
    esac
done

die() { echo "Lỗi: $*" >&2; exit 1; }
step() { echo "==> $*"; }
kc() { kubectl --context "$CONTEXT" -n "$NAMESPACE" "$@"; }
confirm() {
    $ASSUME_YES && return 0
    read -r -p "$1 (y/n) " reply
    [[ "$reply" =~ ^[Yy]$ ]]
}

mkdir -p "$LOG_DIR"
cd "$(git rev-parse --show-toplevel)"

step "Kiểm tra kết nối cụm ($CONTEXT)"
kubectl config get-contexts "$CONTEXT" >/dev/null 2>&1 || die "không có kubectl context $CONTEXT"
# gke-gcloud-auth-plugin có thể treo im lặng khi làm mới token (17/11/2026) — giới hạn thời gian, báo cách xử lý.
timeout 90 kubectl --context "$CONTEXT" -n "$NAMESPACE" --request-timeout=60s get namespace "$NAMESPACE" -o name >/dev/null \
    || die "không gọi được cụm — chạy 'gcloud auth print-access-token >/dev/null' (đăng nhập lại nếu được hỏi) rồi chạy lại"
# Lần đầu chưa có deployment: chỉ build + push, in bước tiếp (README "Dựng lần đầu").
# --ignore-not-found: thiếu deployment thì rỗng; lỗi khác (hết phiên gcloud, sai quyền) vẫn dừng script.
FIRST_RUN=false
if [[ -z "$(kc get deployment "$DEPLOYMENT" --ignore-not-found -o name)" ]]; then
    FIRST_RUN=true
    CURRENT_IMAGE=""
else
    CURRENT_IMAGE=$(kc get deployment "$DEPLOYMENT" -o jsonpath="{.spec.template.spec.containers[?(@.name=='${CONTAINER}')].image}")
fi

if $ROLLBACK; then
    $FIRST_RUN && die "chưa có deployment/${DEPLOYMENT} — không có gì để quay lại"
    echo "Đang chạy: $CURRENT_IMAGE"
    echo "Lưu ý: chỉ quay lại image — bảng kv_* giữ nguyên như sau lần sync gần nhất."
    confirm "Quay lại bản trước?" || exit 0
    kc rollout undo deployment/"$DEPLOYMENT"
    kc rollout status deployment/"$DEPLOYMENT" --timeout=10m
    echo "$(date -Iseconds) $(whoami) rollback từ ${CURRENT_IMAGE}" >> "$LOG"
    exit 0
fi

# 1. Kiểm tra mã nguồn: đúng nhánh, sạch, trùng origin
[[ "$(git branch --show-current)" == "$BRANCH" ]] || die "phải đứng ở nhánh $BRANCH"
[[ -z "$(git status --porcelain)" ]] || die "working tree chưa sạch (commit hoặc stash trước)"
git fetch -q origin "$BRANCH"
[[ "$(git rev-parse HEAD)" == "$(git rev-parse "origin/${BRANCH}")" ]] || die "HEAD khác origin/${BRANCH} — pull/push trước"
[[ -f Dockerfile ]] || die "không thấy Dockerfile"

# --apply: `kubectl apply -k` trần sẽ đặt lại image về tag `bootstrap` trong kustomization.yaml (apply ghi đè mọi
# trường khai trong YAML, kể cả image do `set image` đặt) → rollout kẹt vì tag không có trên registry.
# Ở đây render manifest rồi thay tag bootstrap bằng image đang chạy (hoặc $IMAGE) trước khi apply.
if $APPLY; then
    TARGET_IMAGE="${IMAGE:-$CURRENT_IMAGE}"
    [[ -n "$TARGET_IMAGE" ]] || die "chưa có deployment — chạy với IMAGE=<image vừa push> deploy/gcp/deploy.sh --apply"
    MANIFEST=$(kubectl kustomize deploy/gcp)
    grep -qF "image: ${REPO}:bootstrap" <<<"$MANIFEST" || die "không thấy image ${REPO}:bootstrap trong manifest đã render"
    MANIFEST=${MANIFEST//"image: ${REPO}:bootstrap"/"image: ${TARGET_IMAGE}"}
    echo "Image giữ/đặt: $TARGET_IMAGE"
    kubectl --context "$CONTEXT" diff -f - <<<"$MANIFEST" || true
    confirm "Áp manifest lên production?" || exit 0
    kubectl --context "$CONTEXT" apply -f - <<<"$MANIFEST"
    echo "$(date -Iseconds) $(whoami) apply manifest $(git rev-parse --short=8 HEAD), image ${TARGET_IMAGE}" >> "$LOG"
    kc rollout status deployment/"$DEPLOYMENT" --timeout=10m
    exit 0
fi

SHA=$(git rev-parse --short=8 HEAD)
TAG="prod-${SHA}"
IMAGE="${REPO}:${TAG}"

# 2. Build + push (bỏ qua build nếu tag đã có trên registry)
step "Build + push $IMAGE"
if docker manifest inspect "$IMAGE" >/dev/null 2>&1; then
    echo "Image $IMAGE đã có trên registry — không build lại"
else
    docker build --pull \
        --build-arg GIT_HASH="$(git rev-parse HEAD)" \
        --build-arg BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
        -t "$IMAGE" .
    docker push "$IMAGE"
fi

if $FIRST_RUN; then
    echo "$(date -Iseconds) $(whoami) lần đầu: push ${IMAGE}" >> "$LOG"
    cat <<EOF
Chưa có deployment/${DEPLOYMENT} trong namespace ${NAMESPACE} — đã push image, không cập nhật gì.
Image: ${IMAGE}
Tiếp theo (deploy/gcp/README.md, Dựng lần đầu):
  export IMAGE=${IMAGE}
  deploy/gcp/setup-job.sh --image \${IMAGE} 'scripts/xk/setup-db.sh'   # tạo bảng (bước 6), rồi:
  IMAGE=\${IMAGE} deploy/gcp/deploy.sh --apply
EOF
    exit 0
fi

echo "Đang chạy: $CURRENT_IMAGE"
echo "Bản mới : $IMAGE"

# 3. DB: dryrun bằng image MỚI (model mới là nguồn) -> sync -> cập nhật app ngay sau, để pod cũ chạy trên schema mới ít nhất.
# setup-job.sh thoát 3 khi dryrun có lệnh mất dữ liệu (DROP COLUMN…), khác 0 còn lại là lỗi chạy.
DB_PLAN=skip
if ! $SKIP_DB; then
    step "Xem trước thay đổi DB (dryrun, không ghi)"
    rc=0
    deploy/gcp/setup-job.sh -y --image "$IMAGE" dryrun || rc=$?
    case "$rc" in
        0) DB_PLAN=sync ;;
        3) DB_PLAN=sync-loss ;;
        *) die "dryrun lỗi — đọc log ở trên, chưa đổi gì trên production" ;;
    esac
fi

case "$DB_PLAN" in
    skip) PLAN_TEXT="bỏ qua DB (--skip-db), cập nhật app" ;;
    *) PLAN_TEXT="sync bảng kv_* theo dryrun ở trên, rồi cập nhật app" ;;
esac
if [[ "$DB_PLAN" == sync-loss ]] && ! $ALLOW_LOSS; then
    echo
    echo "!! Dryrun có lệnh MẤT DỮ LIỆU (dòng '!! MẤT DỮ LIỆU' ở trên). Sao lưu DB trước nếu cần."
    read -r -p "Gõ 'mat du lieu' để chấp nhận, Enter để dừng: " reply
    [[ "$reply" == "mat du lieu" ]] || { echo "Đã dừng — chưa đổi gì trên production."; exit 0; }
fi
confirm "Cập nhật production: ${PLAN_TEXT}?" || { echo "Đã dừng — chưa đổi gì trên production."; exit 0; }

# 4. Ghi lệnh rollback trước khi đổi
echo "$(date -Iseconds) $(whoami) ${CURRENT_IMAGE} -> ${IMAGE} (db: ${DB_PLAN}) | rollback: kubectl --context ${CONTEXT} -n ${NAMESPACE} set image deployment/${DEPLOYMENT} ${CONTAINER}=${CURRENT_IMAGE}" >> "$LOG"

if [[ "$DB_PLAN" != skip ]]; then
    step "Sync bảng kv_*"
    deploy/gcp/setup-job.sh -y --image "$IMAGE" sync \
        || die "sync DB lỗi — app VẪN chạy bản cũ ${CURRENT_IMAGE}. Đọc log, sửa rồi chạy lại deploy.sh (image đã có, không build lại)"
fi

# 5. Cập nhật app
step "Cập nhật deployment"
kc set image deployment/"$DEPLOYMENT" "${CONTAINER}=${IMAGE}"
kc annotate deployment/"$DEPLOYMENT" kubernetes.io/change-cause="deploy ${TAG} by $(whoami)" --overwrite >/dev/null
if ! kc rollout status deployment/"$DEPLOYMENT" --timeout=10m; then
    echo "Rollout chưa xong. Quay lại: deploy/gcp/deploy.sh --rollback" >&2
    exit 1
fi
echo "Xong: $IMAGE"

#!/usr/bin/env bash
# Phát hành XECA Kho vận lên production GKE (SPEC-trien-khai-gcp §5). Chạy TAY từ máy người deploy —
# GitHub không deploy production.
#
#   deploy/gcp/deploy.sh            build + push + hỏi y/n rồi cập nhật deployment
#   deploy/gcp/deploy.sh -y         không hỏi
#   deploy/gcp/deploy.sh --rollback chạy lại image trước đó (kubectl rollout undo)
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
for arg in "$@"; do
    case "$arg" in
        -y|--yes) ASSUME_YES=true ;;
        --rollback) ROLLBACK=true ;;
        -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
        *) echo "Tham số lạ: $arg" >&2; exit 2 ;;
    esac
done

die() { echo "Lỗi: $*" >&2; exit 1; }
kc() { kubectl --context "$CONTEXT" -n "$NAMESPACE" "$@"; }
confirm() {
    $ASSUME_YES && return 0
    read -r -p "$1 (y/n) " reply
    [[ "$reply" =~ ^[Yy]$ ]]
}

mkdir -p "$LOG_DIR"
cd "$(git rev-parse --show-toplevel)"

kubectl config get-contexts "$CONTEXT" >/dev/null 2>&1 || die "không có kubectl context $CONTEXT"
CURRENT_IMAGE=$(kc get deployment "$DEPLOYMENT" -o jsonpath="{.spec.template.spec.containers[?(@.name=='${CONTAINER}')].image}")

if $ROLLBACK; then
    echo "Đang chạy: $CURRENT_IMAGE"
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

SHA=$(git rev-parse --short=8 HEAD)
TAG="prod-${SHA}"
IMAGE="${REPO}:${TAG}"

# 2. Build + push (bỏ qua build nếu tag đã có trên registry)
if docker manifest inspect "$IMAGE" >/dev/null 2>&1; then
    echo "Image $IMAGE đã có trên registry — không build lại"
else
    docker build --pull \
        --build-arg GIT_HASH="$(git rev-parse HEAD)" \
        --build-arg BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
        -t "$IMAGE" .
    docker push "$IMAGE"
fi

# 3. Ghi lệnh rollback trước khi đổi
echo "Đang chạy: $CURRENT_IMAGE"
echo "Bản mới : $IMAGE"
echo "$(date -Iseconds) $(whoami) ${CURRENT_IMAGE} -> ${IMAGE} | rollback: kubectl --context ${CONTEXT} -n ${NAMESPACE} set image deployment/${DEPLOYMENT} ${CONTAINER}=${CURRENT_IMAGE}" >> "$LOG"

# 4. Cập nhật
confirm "Cập nhật production?" || { echo "Đã dừng. Lệnh cập nhật: kubectl --context ${CONTEXT} -n ${NAMESPACE} set image deployment/${DEPLOYMENT} ${CONTAINER}=${IMAGE}"; exit 0; }
kc set image deployment/"$DEPLOYMENT" "${CONTAINER}=${IMAGE}"
kc annotate deployment/"$DEPLOYMENT" kubernetes.io/change-cause="deploy ${TAG} by $(whoami)" --overwrite >/dev/null
if ! kc rollout status deployment/"$DEPLOYMENT" --timeout=10m; then
    echo "Rollout chưa xong. Quay lại: deploy/gcp/deploy.sh --rollback" >&2
    exit 1
fi
echo "Xong: $IMAGE"

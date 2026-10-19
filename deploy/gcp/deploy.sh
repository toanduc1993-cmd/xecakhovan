#!/usr/bin/env bash
# Phát hành XECA Kho vận lên production GKE (SPEC-trien-khai-gcp §5). Chạy TAY từ máy người deploy —
# GitHub không deploy production.
#
#   deploy/gcp/deploy.sh            build + push + hỏi y/n rồi cập nhật deployment
#   deploy/gcp/deploy.sh -y         không hỏi
#   deploy/gcp/deploy.sh --rollback chạy lại image trước đó (kubectl rollout undo)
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
for arg in "$@"; do
    case "$arg" in
        -y|--yes) ASSUME_YES=true ;;
        --rollback) ROLLBACK=true ;;
        --apply) APPLY=true ;;
        -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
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
  # tạo bảng bằng Job (bước 6), rồi:
  IMAGE=\${IMAGE} deploy/gcp/deploy.sh --apply
EOF
    exit 0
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

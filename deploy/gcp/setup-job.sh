#!/usr/bin/env bash
# Chạy một lệnh setup DB trên production bằng Job setup-job.yaml (README bước 6). Cloud SQL chỉ mở IP nội bộ nên phải
# chạy trong cụm, cùng image + Secret config với app. Chạy TAY, mỗi lần một lệnh.
#
#   deploy/gcp/setup-job.sh dryrun              xem trước thay đổi bảng kv_* (setup.js db --dryrun -M xeca-khovan)
#   deploy/gcp/setup-job.sh sync                tạo / cập nhật bảng kv_* (setup.js db --sync -M xeca-khovan) — GHI DB
#   deploy/gcp/setup-job.sh '<lệnh>'            lệnh tuỳ ý trong image, vd 'scripts/xk/setup-db.sh' (DB mới)
#   deploy/gcp/setup-job.sh --image <image> …   chọn image; mặc định prod-<HEAD 8 ký tự> (bản deploy.sh vừa push)
#   deploy/gcp/setup-job.sh -y …                không hỏi y/n trước lệnh ghi DB
#
# Lệnh khác dryrun đều coi là ghi DB: hỏi y/n và ghi ~/.xeca-khovan/deploy.log. `--sync` XOÁ cột không còn trong model —
# luôn chạy dryrun và đọc log trước. Job giữ lại sau khi chạy (tự xoá sau 1 ngày) để đọc lại log; lần chạy sau xoá Job cũ.
# Lên bản thường dùng deploy.sh (đã gọi dryrun + sync); script này cho lần dựng đầu và chạy lẻ.
# Thoát: 0 xong · 3 dryrun có lệnh mất dữ liệu · khác 0 còn lại = lỗi.
set -euo pipefail

PROJECT=xeca-prd-21092023
CONTEXT=gke_xeca-prd-21092023_asia-southeast1-a_xeca-prd-gke
NAMESPACE=xeca-khovan
DEPLOYMENT=xeca-khovan
CONTAINER=app
JOB=xeca-khovan-setup
REPO=asia-southeast1-docker.pkg.dev/${PROJECT}/xeca-prd-registry/production/xeca-khovan
LOG_DIR="${HOME}/.xeca-khovan"
LOG="${LOG_DIR}/deploy.log"
# kubectl/gcloud có thể treo im lặng khi làm mới token (17/11/2026) — giới hạn thời gian mỗi lệnh gọi API.
KTIMEOUT=60s

ASSUME_YES=false
IMAGE=""
CMD=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        -y|--yes) ASSUME_YES=true ;;
        --image) shift; IMAGE="${1:-}" ;;
        -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
        *) [[ -z "$CMD" ]] || { echo "Chỉ nhận một lệnh (đặt trong nháy đơn): $1" >&2; exit 2; }; CMD="$1" ;;
    esac
    shift
done

die() { echo "Lỗi: $*" >&2; exit 1; }
step() { echo "==> $*"; }
kc() { kubectl --context "$CONTEXT" -n "$NAMESPACE" --request-timeout="$KTIMEOUT" "$@"; }
confirm() {
    $ASSUME_YES && return 0
    read -r -p "$1 (y/n) " reply
    [[ "$reply" =~ ^[Yy]$ ]]
}

case "$CMD" in
    "") sed -n '2,12p' "$0"; exit 2 ;;
    dryrun) CMD='node scripts/setup.js db --dryrun -M xeca-khovan' ;;
    sync) CMD='node scripts/setup.js db --sync -M xeca-khovan' ;;
esac
WRITES=true
[[ "$CMD" == *"--dryrun"* ]] && WRITES=false

mkdir -p "$LOG_DIR"
cd "$(git rev-parse --show-toplevel)"
[[ -f deploy/gcp/setup-job.yaml ]] || die "không thấy deploy/gcp/setup-job.yaml"

step "Kiểm tra kết nối cụm ($CONTEXT)"
kubectl config get-contexts "$CONTEXT" >/dev/null 2>&1 || die "không có kubectl context $CONTEXT"
RUNNING=$(timeout 90 kubectl --context "$CONTEXT" -n "$NAMESPACE" --request-timeout="$KTIMEOUT" get deployment "$DEPLOYMENT" \
    --ignore-not-found -o jsonpath="{.spec.template.spec.containers[?(@.name=='${CONTAINER}')].image}") \
    || die "không gọi được cụm — thử 'gcloud auth print-access-token >/dev/null' rồi chạy lại"

[[ -n "$IMAGE" ]] || IMAGE="${REPO}:prod-$(git rev-parse --short=8 HEAD)"
step "Kiểm tra image trên registry"
timeout 90 docker manifest inspect "$IMAGE" >/dev/null 2>&1 || die "không thấy image $IMAGE trên registry — chạy deploy/gcp/deploy.sh (trả lời n ở bước cập nhật) hoặc dùng --image"

echo "App đang chạy : ${RUNNING:-(chưa có deployment)}"
echo "Image của Job : $IMAGE"
echo "Lệnh          : $CMD"
[[ "$RUNNING" == "$IMAGE" ]] || echo "(Job chạy image khác app — đúng khi chuẩn bị lên bản mới: model của image mới là nguồn)"
if $WRITES; then
    confirm "Lệnh này GHI vào DB production. Chạy?" || { echo "Đã dừng."; exit 0; }
fi

# CMD nằm trong chuỗi JSON của args: ["__CMD__"] -> thoát \ và ", rồi thoát ký tự đặc biệt của sed (&, #, \).
cmd_json=${CMD//\\/\\\\}
cmd_json=${cmd_json//\"/\\\"}
cmd_sed=$(printf '%s' "$cmd_json" | sed -e 's/[&#\\]/\\&/g')
image_sed=$(printf '%s' "$IMAGE" | sed -e 's/[&#\\]/\\&/g')
MANIFEST=$(sed -e "s#__IMAGE__#${image_sed}#" -e "s#__CMD__#${cmd_sed}#" deploy/gcp/setup-job.yaml)

step "Xoá Job cũ (nếu có), tạo Job mới"
kc delete job "$JOB" --ignore-not-found --wait=true >/dev/null
kc apply -f - <<<"$MANIFEST" >/dev/null
$WRITES && echo "$(date -Iseconds) $(whoami) setup-job ${IMAGE} | ${CMD}" >> "$LOG"

step "Chờ pod chạy"
# Pod có thể chạy xong trước khi kịp Ready — không coi hết giờ chờ là lỗi, đọc log ngay sau đó.
kc wait --for=condition=Ready pod -l app="$JOB" --timeout=5m >/dev/null 2>&1 || true
step "Log"
JOB_LOG=$(mktemp)
trap 'rm -f "$JOB_LOG"' EXIT
kubectl --context "$CONTEXT" -n "$NAMESPACE" logs -f "job/$JOB" | tee "$JOB_LOG" || true

kc wait --for=condition=Complete "job/$JOB" --timeout=10s >/dev/null 2>&1 && { step "Job xong"; exit 0; }
if kc wait --for=condition=Failed "job/$JOB" --timeout=10s >/dev/null 2>&1; then
    # setup.js db --dryrun thoát 1 khi có lệnh mất dữ liệu — không phải lỗi chạy.
    if ! $WRITES && grep -q "MẤT DỮ LIỆU" "$JOB_LOG"; then
        echo "==> Dryrun có lệnh MẤT DỮ LIỆU (xem dòng '!! MẤT DỮ LIỆU' ở trên)" >&2
        exit 3
    fi
    die "Job lỗi — đọc log ở trên; xem lại: kubectl --context $CONTEXT -n $NAMESPACE logs job/$JOB"
fi
echo "Job chưa kết thúc — theo dõi: kubectl --context $CONTEXT -n $NAMESPACE logs -f job/$JOB" >&2
exit 1

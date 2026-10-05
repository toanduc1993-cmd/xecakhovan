# XECA Kho vận — image cho .github/workflows/deploy.yml (theo khuôn Dockerfile của Lilog).

# GHIM Node 22.16: aspose.cells.node (native) bị SIGSEGV khi chèn ảnh (mã QR trên mẫu in) với Node 22.23
# (tag node:22-bookworm-slim). Kiểm tra lại mẫu in có QR trước khi nâng phiên bản.
ARG NODE_IMAGE=node:22.16-bookworm-slim

# ---------- Stage 1: deps ----------
# Build node_modules riêng để tận dụng cache khi source thay đổi
FROM ${NODE_IMAGE} AS deps

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 \
        make \
        g++ \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Chỉ copy những gì npm install cần (manifest + local file deps: template-core = core/, aspose = packages/)
COPY package.json package-lock.json ./
COPY core ./core
COPY packages ./packages

RUN npm install --omit=dev --unsafe-perm

# ---------- Stage 2: runtime ----------
FROM ${NODE_IMAGE} AS runtime

# Aspose.Cells.Node (mẫu in: tờ khai gửi hàng, phiếu…) cần fontconfig + freetype + font.
# fonts-liberation thay Times New Roman/Arial (cùng kích thước chữ, có dấu tiếng Việt).
RUN apt-get update && apt-get install -y --no-install-recommends \
        libfontconfig1 \
        libfreetype6 \
        fonts-dejavu-core \
        fonts-liberation \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Lấy node_modules đã cài từ stage deps
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/core ./core
COPY --from=deps /app/packages ./packages

# Copy source ứng dụng
COPY . .

ARG GIT_HASH=unknown
ARG BUILD_TIME=unknown
LABEL org.opencontainers.image.revision="${GIT_HASH}" \
      org.opencontainers.image.created="${BUILD_TIME}" \
      org.opencontainers.image.title="xeca-khovan"

# Config mount từ ngoài vào /app/config/runtime.js (config/index.js require('./' + SA_CONFIG)).
# Chỉ mount đúng 1 file — các file khác trong config/ (template.js…) vẫn lấy từ image.
ENV SA_CONFIG=runtime \
    NODE_ENV=production \
    GIT_HASH=${GIT_HASH} \
    BUILD_TIME=${BUILD_TIME}

# Cổng theo config (mặc định template 3403; dev cục bộ chạy 3413)
EXPOSE 3403

# Dữ liệu phải giữ qua các lần deploy:
#  - media: file của hệ thống
#  - public/attachments: ảnh tài xế chụp (b7, b9, b19…) tải lên qua /api/v2/upload
#  - assets/print-templates: mẫu in người dùng tải lên ở Cài đặt hệ thống → Mẫu In
VOLUME ["/app/media", "/app/public/attachments", "/app/assets/print-templates"]

CMD ["node", "app.js"]

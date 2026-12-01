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
# fonts-liberation / fonts-dejavu-core: cho mẫu in khác của Lilog. fonts-liberation bản Debian THIẾU nhiều chữ tiếng Việt có dấu
# (bị thay bằng DejaVu — phiếu OUT.2611.3944) nên chứng từ XECA dùng Tinos đóng gói trong kho mã (YCBS-03 gói A).
# fontconfig: lệnh fc-cache / fc-list (lib/print.js kiểm phông trước khi in).
RUN apt-get update && apt-get install -y --no-install-recommends \
        libfontconfig1 \
        libfreetype6 \
        fontconfig \
        fonts-dejavu-core \
        fonts-liberation \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Phông Tinos 1.340 (SIL Open Font License 1.1) — nguồn, mã băm: modules/xeca-khovan/print-templates/fonts/README.md.
COPY modules/xeca-khovan/print-templates/fonts/*.ttf /usr/share/fonts/truetype/tinos/
COPY modules/xeca-khovan/print-templates/fonts/LICENSE.txt /usr/share/fonts/truetype/tinos/
RUN fc-cache -f /usr/share/fonts/truetype/tinos && fc-list Tinos | grep -q Tinos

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

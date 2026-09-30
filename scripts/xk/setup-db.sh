#!/usr/bin/env bash
# Khởi tạo DB mới cho XECA Kho vận (ADR XK-0001).
#
# Lilog không có migration baseline cho DB trống: schema cũ sinh từ model qua setup.js.
# Clone chỉ nạp một phần module, nên migration của module đã tắt (route, kpi, btnet, loyalty,
# sale...) không chạy được. Cách làm:
#   1. db --sync: tạo bảng theo model của các module trong config.modules (core/db đảm bảo sys_log
#      được tạo đầu tiên).
#   2. Đi qua migration theo thứ tự: module được giữ -> chạy thật; module đã tắt -> --fake.
#      Giữ nguyên checkOrder của node-pg-migrate.
set -euo pipefail
cd "$(dirname "$0")/../.."

# Prefix migration thuộc module được giữ (kho, vận, sản phẩm, hệ thống, sso) và module xeca-khovan.
KEEP_REGEX='^[0-9]+_(init-schema|wh-|whinvtline|tp-|product-|account-type|sso-|kv-)'

# node-pg-migrate CLI đọc DATABASE_URL (.node-pg-migrate.json) -> lấy từ config/ như app runtime.
export DATABASE_URL="$(node -e "console.log(require('./.node-pg-migraterc.js').databaseUrl)")"

# Extension cần cho index trigram của module product (product_code_trgm ... gin_trgm_ops).
# pg_trgm là extension "trusted" (PG13+): chủ DB tạo được, không cần superuser.
node -e "
  const {Client}=require('pg');const c=new Client({connectionString:process.env.DATABASE_URL});
  c.connect().then(()=>c.query('CREATE EXTENSION IF NOT EXISTS pg_trgm')).then(()=>c.end())
   .catch(e=>{console.error('Không tạo được extension pg_trgm:', e.message);process.exit(1)})"

node scripts/setup.js db --sync

for f in $(ls migrations | sort); do
  name="${f%.js}"
  done_count=$(node -e "
    const {Client}=require('pg');const c=new Client({connectionString:process.env.DATABASE_URL});
    c.connect().then(()=>c.query(\"select to_regclass('pgmigrations') t\")).then(r=>r.rows[0].t?c.query('select count(*) n from pgmigrations where name=\$1',['$name']).then(x=>x.rows[0].n):0).then(n=>{console.log(n);c.end()})")
  if [ "$done_count" != "0" ]; then continue; fi
  if [[ "$f" =~ ^[0-9]+_kv- ]]; then
    echo "RUN  $name"; npx node-pg-migrate up 1 > /dev/null
  elif [[ "$f" =~ $KEEP_REGEX ]]; then
    # Migration upstream không idempotent; cột/bảng thường đã có từ db --sync (model là nguồn).
    # Thử chạy thật; nếu lỗi "đã tồn tại" thì fake và báo để rà lại.
    if out=$(npx node-pg-migrate up 1 2>&1); then
      echo "RUN  $name"
    elif echo "$out" | grep -q "already exists"; then
      echo "FAKE $name   (WARN: đã có từ model — rà lại index/constraint nếu cần)"
      npx node-pg-migrate up 1 --fake > /dev/null
    else
      echo "$out" | tail -20; exit 1
    fi
  else
    echo "FAKE $name"; npx node-pg-migrate up 1 --fake > /dev/null
  fi
done
echo "DB sẵn sàng."

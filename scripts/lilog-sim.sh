#!/bin/bash
# Chế độ GIẢ LẬP LILOG BTCOM trên mã nguồn xeca-khovan — test gói @liberico-ai/integ-xeca ở máy.
# Hướng dẫn: docs/xeca/HUONG_DAN_TEST_INTEG_XECA.md · Spec: SPEC-integ-xeca-tach-goi §4.8
#
#   scripts/lilog-sim.sh check              kiểm config, DB, Redis, gói — không ghi gì
#   scripts/lilog-sim.sh link               nối packages/integ-xeca vào node_modules/@liberico-ai/integ-xeca
#   scripts/lilog-sim.sh init-db [mật khẩu] tạo DB (nếu chưa có) + bảng + tài khoản admin
#   scripts/lilog-sim.sh seed               dữ liệu mẫu: kho HN/SN, sản phẩm, chủ hàng BTCOM, tồn 2 lô, bưu điện
#   scripts/lilog-sim.sh setup-xeca [...]   chạy setup-xeca.js của gói trên DB giả lập (tham số chuyển tiếp)
#   scripts/lilog-sim.sh connect <user> <mk> nối hai chiều với XECA chạy ở máy (config/xeca-test.js; đổi bằng XECA_CONFIG):
#                                          <user>/<mk> = tài khoản XECA có role "XECA - Lilog BTCOM" (vd demo.lilog)
#   scripts/lilog-sim.sh start              chạy Lilog giả lập (SA_CONFIG=lilog-sim)
#   scripts/lilog-sim.sh smoke              tạo 1 yêu cầu chặng 1 qua HTTP, kiểm XECA nhận được (2 tiến trình đang chạy)
#   scripts/lilog-sim.sh test               unit test của gói trong host này
#
# Mọi lệnh ghi đều chỉ chạy khi DB là local (127.0.0.1/localhost) và tên kết thúc bằng `_test`.
set -euo pipefail
cd "$(dirname "$0")/.."

CONFIG=lilog-sim
PKG=@liberico-ai/integ-xeca
PKG_DIR=packages/integ-xeca
LINK=node_modules/$PKG

die(){ echo "LỖI: $*" >&2; exit 1; }
ok(){ echo "  ok  $*"; }

# In "host port database user redis_port session_name modules" của config giả lập.
read_config(){
    [ -f "config/$CONFIG.js" ] || die "chưa có config/$CONFIG.js — cp config/$CONFIG.template.js config/$CONFIG.js rồi sửa mật khẩu DB"
    SA_CONFIG=$CONFIG node -e "
        const c = require('./config');
        const pg = c.database.pg, r = c.database.redis || {};
        console.log([pg.host, pg.port || 5432, pg.database, pg.user, r.port || 6379, (c.session || {}).name, c.port].join(' '));
        if (pg.password === 'ĐỔI_MẬT_KHẨU') process.exit(3);
    " || { [ $? = 3 ] && die "config/$CONFIG.js: chưa đổi mật khẩu DB (ĐỔI_MẬT_KHẨU)"; die "không đọc được config/$CONFIG.js"; }
}

guard_db(){
    read -r DB_HOST DB_PORT DB_NAME DB_USER REDIS_PORT SESSION APP_PORT <<<"$(read_config)"
    case "$DB_HOST" in 127.0.0.1|localhost|::1) ;; *) die "DB host '$DB_HOST' không phải máy local — giả lập chỉ chạy trên DB local";; esac
    [[ "$DB_NAME" == *_test ]] || die "DB '$DB_NAME' không kết thúc bằng _test"
}

cmd_check(){
    guard_db
    ok "config/$CONFIG.js: DB $DB_USER@$DB_HOST:$DB_PORT/$DB_NAME, Redis :$REDIS_PORT, cổng $APP_PORT, cookie $SESSION"
    [ "$SESSION" != "xk.sid" ] || die "cookie phiên trùng XECA (xk.sid) — đổi session.name"
    local xk_redis
    xk_redis=$(node -e "try{console.log((require('./config/dev').database.redis||{}).port||6379)}catch(e){console.log('')}")
    if [ -n "$xk_redis" ] && [ "$xk_redis" = "$REDIS_PORT" ]; then
        die "Redis :$REDIS_PORT trùng config/dev.js (XECA) — pub/sub dùng chung sẽ nhận nhầm sự kiện; dùng Redis riêng"
    fi
    ok "Redis riêng (XECA dev: ${xk_redis:-không có config/dev.js})"
    [ -d "$PKG_DIR" ] || die "chưa có $PKG_DIR — git clone repo gói vào đó (xem hướng dẫn)"
    [ "$(node -p "require('./$PKG_DIR/package.json').name")" = "$PKG" ] || die "$PKG_DIR không phải gói $PKG"
    ok "$PKG_DIR: $PKG $(node -p "require('./$PKG_DIR/package.json').version")"
    [ -L "$LINK" ] && [ "$(readlink -f "$LINK")" = "$(readlink -f "$PKG_DIR")" ] || die "$LINK chưa nối tới $PKG_DIR — chạy: scripts/lilog-sim.sh link"
    ok "$LINK -> $PKG_DIR"
    SA_CONFIG=$CONFIG node -e "
        const mp = require('./core/lib/module-path');
        const entry = '$PKG';
        const dir = mp.resolve(entry);
        mp.verifyExport(entry, require(dir));
        for (const m of require('./config').modules) mp.resolve(m);
    " || die "lõi không nạp được gói — xem lỗi ở trên"
    ok "lõi nạp được gói và mọi module trong config"
    if command -v pg_isready >/dev/null && ! pg_isready -q -h "$DB_HOST" -p "$DB_PORT"; then die "Postgres $DB_HOST:$DB_PORT chưa chạy"; fi
    echo "Sẵn sàng."
}

cmd_link(){
    [ -d "$PKG_DIR" ] || die "chưa có $PKG_DIR — git clone repo gói vào đó trước"
    # Gói phải NẰM TRONG cây thư mục này (packages/), không trỏ ra ngoài: Node tìm template-core và thư viện
    # theo đường dẫn thật của file — gói ở ngoài sẽ không thấy node_modules của host.
    mkdir -p "$(dirname "$LINK")"
    ln -sfn ../../$PKG_DIR "$LINK"
    ok "$LINK -> $(readlink "$LINK")"
}

cmd_init_db(){
    guard_db
    local pass="${1:-Admin@Sim2026}"   # chính sách mật khẩu: ≥ 10 ký tự
    echo "→ Tạo DB $DB_NAME nếu chưa có"
    SA_CONFIG=$CONFIG node -e "
        const {Client} = require('pg');
        const pg = Object.assign({}, require('./config').database.pg);
        const name = pg.database; pg.database = 'postgres';
        (async () => {
            const c = new Client(pg); await c.connect();
            const r = await c.query('SELECT 1 FROM pg_database WHERE datname = \$1', [name]);
            if (!r.rowCount) { await c.query('CREATE DATABASE \"' + name.replace(/\"/g, '') + '\"'); console.log('  ok  đã tạo ' + name); }
            else console.log('  ok  đã có ' + name);
            await c.end();
            // Index trigram của module product cần pg_trgm (extension trusted, chủ DB tạo được).
            const d = new Client(Object.assign({}, pg, {database: name})); await d.connect();
            await d.query('CREATE EXTENSION IF NOT EXISTS pg_trgm'); await d.end();
        })().catch(e => { console.error(e.message); process.exit(1); });
    "
    echo "→ Tạo / cập nhật bảng (setup.js db --sync)"
    SA_CONFIG=$CONFIG node scripts/setup.js db --sync >/dev/null
    ok "bảng"
    echo "→ Cài module (sequence mã phiếu, setting, role mặc định — install() của từng module)"
    local mods
    mods=$(SA_CONFIG=$CONFIG node -e "const mp=require('./core/lib/module-path');console.log(require('./config').modules.map(mp.moduleName).join(' '))")
    # shellcheck disable=SC2086
    SA_CONFIG=$CONFIG node scripts/setup.js install $mods 2>&1 | grep -E "Installing|Error|LỖI" | sed 's/^/     /' || true
    ok "install: $mods"
    echo "→ Tài khoản admin"
    has_admin(){ SA_CONFIG=$CONFIG node -e "
        const {Client} = require('pg');
        const c = new Client(require('./config').database.pg);
        c.connect().then(() => c.query(\"SELECT 1 FROM account WHERE username = 'admin'\")).then(r => { c.end(); process.exit(r.rowCount ? 0 : 1); });
    "; }
    if has_admin; then ok "admin đã có"; return; fi
    # setup.js admin in lỗi nhưng vẫn thoát 0 → kiểm lại sau khi tạo.
    SA_CONFIG=$CONFIG node scripts/setup.js admin -u admin -p "$pass" 2>&1 | grep -iE "error|lỗi" >&2 || true
    has_admin || die "không tạo được admin (xem lỗi ở trên — mật khẩu ≥ 10 ký tự)"
    ok "admin / $pass"
}

cmd_seed(){
    guard_db
    SA_CONFIG=$CONFIG node scripts/xk/lilog-sim-seed.js
}

cmd_setup_xeca(){
    guard_db
    SA_CONFIG=$CONFIG node "$PKG_DIR/scripts/setup-xeca.js" "$@"
}

cmd_connect(){
    guard_db
    local user="${1:-}" pass="${2:-}" xcfg="${XECA_CONFIG:-xeca-test}"
    [ -n "$user" ] && [ -n "$pass" ] || die "dùng: scripts/lilog-sim.sh connect <tài khoản XECA role 'XECA - Lilog BTCOM'> <mật khẩu>"
    [ -f "config/$xcfg.js" ] || die "chưa có config/$xcfg.js — cp config/xeca-test.template.js config/xeca-test.js"
    local xport token pid
    xport=$(SA_CONFIG=$xcfg node -p "require('./config').port")
    [ "$xport" != "$APP_PORT" ] || die "XECA và Lilog giả lập cùng cổng $xport"
    token=$(node -p "require('crypto').randomBytes(32).toString('base64url')")
    echo "→ Lilog giả lập → XECA (http://127.0.0.1:$xport, tài khoản $user)"
    pid=$(SA_CONFIG=$CONFIG node scripts/xk/lilog-sim-connect.js lilog --base-url "http://127.0.0.1:$xport" \
        --username "$user" --password "$pass" --token "$token" | tee /dev/stderr | sed -n 's/^PROVIDER_ID=//p')
    echo "→ XECA → Lilog giả lập (http://127.0.0.1:$APP_PORT/integ/xeca/$pid/events)"
    SA_CONFIG=$xcfg node scripts/xk/lilog-sim-connect.js xeca --url "http://127.0.0.1:$APP_PORT/integ/xeca/$pid/events" --token "$token"
    echo "Xong. Khởi động lại CẢ HAI tiến trình để nạp cấu hình provider mới."
}

cmd_start(){
    guard_db
    echo "Lilog giả lập: http://localhost:$APP_PORT  (DB $DB_NAME, Redis :$REDIS_PORT)"
    SA_CONFIG=$CONFIG exec node app.js
}

cmd_smoke(){
    guard_db
    SA_CONFIG=$CONFIG node scripts/xk/lilog-sim-smoke.js "$@"
}

cmd_test(){
    [ -d "$PKG_DIR" ] || die "chưa có $PKG_DIR"
    node --test "$PKG_DIR"/test/*.js
}

case "${1:-}" in
    check) cmd_check ;;
    link) cmd_link ;;
    init-db) shift; cmd_init_db "$@" ;;
    seed) cmd_seed ;;
    setup-xeca) shift; cmd_setup_xeca "$@" ;;
    connect) shift; cmd_connect "$@" ;;
    start) cmd_start ;;
    smoke) shift; cmd_smoke "$@" ;;
    test) cmd_test ;;
    *) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac

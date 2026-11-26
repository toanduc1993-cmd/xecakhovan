/**
 * Kiểm tra nhanh môi trường giả lập (scripts/lilog-sim.sh smoke): tạo MỘT yêu cầu XECA chặng 1 trên Lilog giả lập
 * — qua HTTP như người dùng bấm "Tạo yêu cầu XECA" — rồi chờ XECA (chạy ở máy) nhận được.
 * Hướng dẫn: docs/xeca/HUONG_DAN_TEST_INTEG_XECA.md
 *
 *   SA_CONFIG=lilog-sim node scripts/xk/lilog-sim-smoke.js [--user admin] [--password Admin@Sim2026] [--qty 10]
 *
 * Đạt khi: vận đơn chuyển Sẵn sàng, worker xeca-push gửi thành công (xeca_link không lỗi), và XECA có kv_request
 * tương ứng (kiểm qua DB của XECA nếu có config/xeca-test.js — XECA_CONFIG để đổi).
 * Dữ liệu dùng: kho HN, hub SN, sản phẩm GAO25, chủ hàng BTCOM (scripts/lilog-sim.sh seed + setup-xeca).
 */
const crypto = require('crypto');
const path = require('path');
const {Client} = require('pg');
const config = require('../../config');

function args(argv){
    const out = {user: 'admin', password: 'Admin@Sim2026', qty: '10'};
    for (let i = 0; i < argv.length; i += 2){
        const m = /^--([a-z]+)$/.exec(argv[i]);
        if (!m) throw new Error(`Tham số lạ: ${argv[i]}`);
        out[m[1]] = argv[i + 1];
    }
    return out;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main(){
    const a = args(process.argv.slice(2));
    const base = `http://127.0.0.1:${config.port}`;
    const db = new Client(config.database.pg);
    await db.connect();
    const one = async (sql, p) => (await db.query(sql, p)).rows[0];

    // 1. Dữ liệu đầu vào từ DB giả lập.
    const hub = await one("SELECT h.id FROM xeca_hub h JOIN wh_warehouse w ON w.id = h.warehouse WHERE w.code = 'SN'");
    const src = await one("SELECT id FROM wh_warehouse WHERE code = 'HN'");
    const owner = await one("SELECT id FROM wh_storer WHERE code = 'BTCOM'");
    const prod = await one("SELECT p.id, pu.unit FROM product p JOIN product_units pu ON pu.product = p.id WHERE p.code = 'GAO25'");
    if (!hub || !src || !owner || !prod) throw new Error('Thiếu dữ liệu mẫu — chạy scripts/lilog-sim.sh seed rồi setup-xeca');

    // 2. Đăng nhập (cookie phiên) như trình duyệt.
    const login = await fetch(`${base}/system/login`, {method: 'POST', redirect: 'manual',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: new URLSearchParams({username: a.user, password: a.password})});
    const cookie = (login.headers.getSetCookie ? login.headers.getSetCookie() : [login.headers.get('set-cookie')])
        .filter(Boolean).map(c => c.split(';')[0]).join('; ');
    if (!cookie) throw new Error(`Đăng nhập ${a.user} thất bại (HTTP ${login.status}) — Lilog giả lập đã chạy chưa? (${base})`);
    const call = async (model, method, callArgs) => {
        const r = await fetch(`${base}/system/model/execute`, {method: 'POST',
            headers: {'Content-Type': 'application/json', Cookie: cookie}, body: JSON.stringify({model, method, args: callArgs})});
        const text = await r.text();
        let body; try { body = JSON.parse(text); } catch (e) { body = text; }
        if (!r.ok || (body && body.error)) throw new Error(`${model}.${method}: HTTP ${r.status} ${JSON.stringify(body).slice(0, 400)}`);
        return body && body.result !== undefined ? body.result : body;
    };

    // 3. Tạo yêu cầu chặng 1: HN → hub SN.
    const input = {leg: 1, owner: owner.id, hub: hub.id, source: src.id, planned_date: new Date().toISOString().slice(0, 10),
        receiver_name: 'Thủ kho Sao Nghệ', receiver_phone: '0912345678', client_ref: crypto.randomUUID(),
        lines: [{product: prod.id, unit: prod.unit, quantity: Number(a.qty)}]};
    const r = await call('xeca.link', 'create_request', [input]);
    console.log(`Lilog giả lập: vận đơn ${r.tp_order_code} (#${r.tp_order}), phiếu ${r.inventory_code} — ${r.status}${r.error ? ' — ' + r.error : ''}`);
    if (r.status !== 'ready') throw new Error('Vận đơn không chuyển Sẵn sàng');

    // 4. Chờ worker xeca-push gửi sang XECA.
    let link;
    for (let i = 0; i < 30; i++){
        link = await one('SELECT * FROM xeca_link WHERE tp_order = $1', [r.tp_order]);
        if (link && (link.last_error || link.xeca_request_id || link.sent_at || link.status === 'sent')) break;
        await sleep(1000);
    }
    const shown = link ? Object.fromEntries(Object.entries(link).filter(([k, v]) => v !== null && !/^(hold_plan|shipped_lines|receiver)$/.test(k))) : null;
    console.log('xeca_link:', JSON.stringify(shown));
    if (!link || link.last_error) throw new Error('Gửi sang XECA lỗi — xem last_error, màn Vận chuyển → XECA → Vận đơn gửi XECA');

    // 5. Phía XECA (nếu có config DB của XECA ở máy).
    const xcfg = process.env.XECA_CONFIG || 'xeca-test';
    let xeca;
    try { xeca = require(path.join(__dirname, '../../config', xcfg)); } catch (e) { xeca = null; }
    if (xeca){
        const x = new Client(xeca.database.pg);
        await x.connect();
        const kv = (await x.query('SELECT id, code, status, leg FROM kv_request WHERE source_id = $1 ORDER BY id DESC LIMIT 1',
            [String(r.tp_order)])).rows[0];
        await x.end();
        console.log(`XECA (${xeca.database.pg.database}):`, kv ? `kv_request ${kv.code} (#${kv.id}) chặng ${kv.leg}, trạng thái ${kv.status}` : 'CHƯA thấy yêu cầu');
        if (!kv) throw new Error('XECA chưa có yêu cầu');
    }
    await db.end();
    console.log('\nĐẠT — Lilog giả lập → XECA. Tiếp tục các bước b3… trên web XECA (http://localhost:' + (xeca ? xeca.port : 3413) + ') và app.');
}

main().then(() => process.exit(0)).catch(e => { console.error('KHÔNG ĐẠT:', e.message); process.exit(1); });

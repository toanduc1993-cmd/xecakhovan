#!/usr/bin/env node
/**
 * Chuyển lượt phí sang cách tính từ 01/12/2026 (SPEC-ycbs03-goi-B §2.7) — chạy MỘT LẦN ngay sau khi phát hành.
 *
 *   node modules/xeca-khovan/scripts/ycbs03-convert-charges.js                  # chạy thử: tính và in, KHÔNG ghi
 *   node modules/xeca-khovan/scripts/ycbs03-convert-charges.js --apply          # ghi (DB *_test)
 *   node modules/xeca-khovan/scripts/ycbs03-convert-charges.js --apply --yes    # ghi trên DB không phải *_test (môi trường chính thức)
 *   Trên môi trường chính thức: deploy/gcp/setup-job.sh '<lệnh trên>' (ghi chú phát hành YCBS-03 đợt 1).
 *
 * Chạy thử làm đúng các bước trong một giao dịch rồi huỷ (ROLLBACK), nên số in ra là số sẽ ghi. Chạy lại nhiều lần cho cùng kết quả.
 * Sau khi ghi: làm mới bảng tổng hợp, cập nhật tổng bảng kê Nháp / Tạm tính.
 */
const path = require('path');

function parseArgs(argv){
    const out = {apply: false, yes: false, by: 'ycbs03-convert'};
    for (let i = 0; i < argv.length; i++){
        const a = argv[i];
        if (a === '--apply') out.apply = true;
        else if (a === '--yes') out.yes = true;
        else if (a === '--by') out.by = argv[++i];
        else if (a === '-h' || a === '--help') out.help = true;
        else throw new Error(`Tham số lạ: ${a}`);
    }
    if (!/^[\w.-]{1,40}$/.test(out.by || '')) throw new Error('--by: tên người / lệnh chạy, chữ số . _ -');
    return out;
}

const fmt = n => Number(n || 0).toLocaleString('vi-VN');

function report(res, apply, owners = new Map()){
    const {compare, SINCE_TEXT} = require('../lib/charge-convert');
    const partyText = r => (!r.party ? '(chưa xác định)'
        : r.relation === 'btcom_xeca' && owners.has(String(r.party)) ? `${owners.get(String(r.party))} (${r.party})` : r.party);
    const lines = [];
    lines.push(apply ? '=== ĐÃ GHI ===' : '=== CHẠY THỬ — KHÔNG GHI (thêm --apply để ghi) ===');
    lines.push(`Mốc nhập kho bước 12 được tạo lượt: từ ${SINCE_TEXT}`);
    lines.push(`Lượt nhập kho tạo mới: ${res.created}`);
    lines.push(`Lượt giao thành công vô hiệu: ${res.voided}`);
    lines.push(`Bỏ qua: ${res.skipped.length}`);
    for (const s of res.skipped) lines.push(`  - ${s.code || '(không mã)'} · ${s.kind} · kỳ ${s.period} · ${s.reason}`);
    lines.push('Lượt nhập kho sau chuyển đổi, theo kỳ (gồm lượt đã có trước):');
    for (const r of res.stockIns || []) lines.push(`  - kỳ ${r.period}: ${r.n} lượt, ${fmt(r.kg)} kg`);
    lines.push('');
    lines.push('Kỳ     | Quan hệ      | Bên                  | Trước: lượt / kg / tiền          | Sau: lượt / kg / tiền');
    for (const r of compare(res.before, res.after)){
        const cell = x => `${String(x.n).padStart(3)} / ${fmt(x.kg).padStart(9)} / ${fmt(x.amount).padStart(13)}`;
        lines.push(`${r.period} | ${r.relation.padEnd(12)} | ${partyText(r).padEnd(20)} | ${cell(r.before)} | ${cell(r.after)}`);
    }
    return lines.join('\n');
}

async function main(){
    const args = parseArgs(process.argv.slice(2));
    if (args.help){
        console.log(require('fs').readFileSync(__filename, 'utf8').split('\n').slice(1, 13).join('\n'));
        return 0;
    }
    const config = require(path.join(__dirname, '..', '..', '..', 'config'));
    const pg = config.database.pg;
    const dbName = typeof pg === 'string' ? new URL(pg).pathname.slice(1) : (pg.database || '');
    const host = typeof pg === 'string' ? new URL(pg).hostname : (pg.host || '');
    console.log(`Cơ sở dữ liệu: ${dbName} @ ${host}`);
    if (args.apply && !/_test$/.test(dbName) && !args.yes){
        console.error('Từ chối ghi: cơ sở dữ liệu không phải *_test — thêm --yes khi chạy theo ghi chú phát hành.');
        return 2;
    }
    const DB = require(path.join(__dirname, '..', '..', '..', 'core', 'db'));
    const pino = require('pino');
    const db = new DB({config, logger: pino({level: 'warn'})});
    db.connect({pg});
    const billing = require('../lib/billing');
    const {convert} = require('../lib/charge-convert');
    const client = await db.pool.connect();
    let res;
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock($1)', [billing.LOCK.STATEMENT]);
        res = await convert(client, {by: args.by});
        await client.query(args.apply ? 'COMMIT' : 'ROLLBACK');
    } catch (e){
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
    const owners = new Map((await db.pool.query('SELECT id, code FROM wh_storer')).rows.map(r => [String(r.id), r.code]));
    console.log(report(res, args.apply, owners));
    if (args.apply){
        const now = new Date();
        const d = await billing.draftPending(db.pool, now);
        const p = await billing.upsertProvisional(db.pool, now);
        console.log(`\nBảng kê: Nháp ${JSON.stringify(d)} · Tạm tính ${JSON.stringify(p)}`);
    }
    await db.pool.end();
    return 0;
}

if (require.main === module){
    main().then(code => process.exit(code)).catch(e => {
        console.error('Lỗi:', e.message);
        process.exit(1);
    });
}

module.exports = {parseArgs, report};

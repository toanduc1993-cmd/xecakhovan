#!/usr/bin/env node
/**
 * Gửi bù "tài xế XECA đã nhận việc" cho vận đơn chặng 1 đang chạy lúc bật thiết lập (YCBS-03 Gói H, ghi chú phát hành).
 *
 *   node modules/xeca-khovan/scripts/ycbs03-send-driver-accepted.js                # chạy thử: liệt kê, KHÔNG ghi
 *   node modules/xeca-khovan/scripts/ycbs03-send-driver-accepted.js --apply        # ghi (DB *_test)
 *   node modules/xeca-khovan/scripts/ycbs03-send-driver-accepted.js --apply --yes  # ghi trên DB không phải *_test (môi trường chính thức)
 *   Trên môi trường chính thức: deploy/gcp/setup-job.sh '<lệnh trên>'.
 *
 * Chọn yêu cầu chặng 1 đang "Tài xế XECA đã nhận việc", chưa nhận báo xuất kho, chưa có sự kiện driver_accepted -> thêm một sự kiện vào
 * hàng gửi (kv_outbox). Không đổi trạng thái. Bộ quét gửi trong khoảng 2 phút. Chạy lại không gửi trùng.
 * Chỉ ghi khi thiết lập xeca-khovan.lilog.driver_events đang bật.
 */
const path = require('path');

function parseArgs(argv){
    const out = {apply: false, yes: false};
    for (const a of argv){
        if (a === '--apply') out.apply = true;
        else if (a === '--yes') out.yes = true;
        else if (a === '-h' || a === '--help') out.help = true;
        else throw new Error(`Tham số lạ: ${a}`);
    }
    return out;
}

function report(res, on){
    const lines = [res.applied ? '=== ĐÃ GHI ===' : '=== CHẠY THỬ — KHÔNG GHI (thêm --apply để ghi) ==='];
    lines.push(`Thiết lập xeca-khovan.lilog.driver_events: ${on ? 'đang bật' : 'đang TẮT'}`);
    lines.push(`Yêu cầu chặng 1 cần gửi bù: ${res.items.length}`);
    for (const i of res.items) lines.push(`  - ${i.code} · vận đơn Lilog ${i.source_id} · seq ${i.seq}`);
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
    const driverEvents = require('../lib/driver-events');
    const client = await db.pool.connect();
    let res, on;
    try {
        await client.query('BEGIN');
        on = await driverEvents.isOn(client);
        if (args.apply && !on){
            await client.query('ROLLBACK');
            console.error(`Từ chối ghi: thiết lập ${driverEvents.SETTING} đang tắt — bật trước (ghi chú phát hành Gói H).`);
            return 2;
        }
        res = await driverEvents.backfill(client, {apply: args.apply});
        await client.query(args.apply ? 'COMMIT' : 'ROLLBACK');
    } catch (e){
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
    console.log(report(res, on));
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

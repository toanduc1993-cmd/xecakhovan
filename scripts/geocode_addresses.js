/**
 * Geocode địa chỉ (res_address) bằng Goong.io — điền lat/lng cho địa chỉ chưa có toạ độ.
 *
 * Cách dùng (chạy trên server có DB + goong.api_key; SA_CONFIG trỏ đúng config):
 *   node scripts/geocode_addresses.js                      # tất cả địa chỉ thiếu toạ độ
 *   node scripts/geocode_addresses.js --id=16850           # 1 địa chỉ cụ thể (res_address.id)
 *   node scripts/geocode_addresses.js --id=16850 --text="173 Xuân Thủy, Cầu Giấy, Hà Nội"  # ép text
 *   node scripts/geocode_addresses.js --customer=20777     # theo địa chỉ của 1 KH (wh_customer.address)
 *   node scripts/geocode_addresses.js --force              # geocode lại cả địa chỉ đã có toạ độ
 *   node scripts/geocode_addresses.js --dry-run            # chỉ xem kết quả, KHÔNG ghi
 *
 * Yêu cầu: goong.api_key đã set trong res_setting (Settings → Goong Maps).
 * Provider: Goong.io (rsapi.goong.io/Geocode). Rate limit: 250ms/req (~4/s, dưới ngưỡng 5/s).
 */
const { Pool } = require('pg');
const config = require('../config');
const GeocodingService = require('../modules/transport/lib/geocoding');

/** Đọc tham số dạng --name hoặc --name=value từ argv. */
function arg(name) {
    const pref = `--${name}`;
    for (const a of process.argv.slice(2)) {
        if (a === pref) return true;
        if (a.startsWith(`${pref}=`)) return a.slice(pref.length + 1);
    }
    return undefined;
}

const pool = new Pool(config.database.pg);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Ghép địa chỉ → chuỗi text để geocode. Ưu tiên cột có cấu trúc, fallback address_raw của KH. */
function addressText(a) {
    const parts = [a.line1, a.ward, a.district, a.province].filter((p) => p && String(p).trim());
    if (parts.length) return parts.join(', ');
    return (a.address_raw && String(a.address_raw).trim()) || '';
}

async function main() {
    const onlyId = arg('id');
    const customerId = arg('customer');
    const forceText = arg('text');
    const force = arg('force') === true;
    const dryRun = arg('dry-run') === true;

    const client = await pool.connect();
    try {
        const keyRes = await client.query("SELECT _value FROM res_setting WHERE id='goong.api_key'");
        const apiKey = keyRes.rows[0] && keyRes.rows[0]._value;
        if (!apiKey || apiKey === '-') {
            console.error('[geocode] Chưa cấu hình goong.api_key (Settings → Goong Maps). Dừng.');
            process.exit(1);
        }
        const geo = new GeocodingService(apiKey);

        // Lấy danh sách địa chỉ cần xử lý (kèm address_raw của KH để fallback text).
        let where;
        let params = [];
        if (onlyId !== undefined && onlyId !== true) {
            where = 'a.id = $1';
            params = [parseInt(onlyId, 10)];
        } else if (customerId !== undefined && customerId !== true) {
            where = 'a.id = (SELECT address FROM wh_customer WHERE id = $1)';
            params = [parseInt(customerId, 10)];
        } else {
            where = '(a.lat IS NULL OR a.lat = 0)';
        }
        // Khi nhắm id/customer: chỉ bỏ qua "đã có toạ độ" nếu KHÔNG --force.
        const skipFilled = (!force && (onlyId !== undefined || customerId !== undefined)) ? ' AND (a.lat IS NULL OR a.lat = 0)' : '';
        const sql = `
            SELECT a.id, a.line1, a.ward, a.district, a.province, a.lat, a.lng, c.address_raw
            FROM res_address a
            LEFT JOIN wh_customer c ON c.address = a.id
            WHERE ${where}${skipFilled}
            ORDER BY a.id`;
        const rows = (await client.query(sql, params)).rows;
        console.log(`[geocode] ${rows.length} địa chỉ cần xử lý${dryRun ? ' (DRY-RUN — không ghi)' : ''}.`);

        let ok = 0; let fail = 0; let skip = 0;
        for (let i = 0; i < rows.length; i++) {
            const a = rows[i];
            // --text chỉ áp khi nhắm đúng 1 địa chỉ
            const text = (forceText && forceText !== true && rows.length === 1) ? String(forceText) : addressText(a);
            if (!text) { skip += 1; console.log(`  #${a.id} → bỏ qua (không có địa chỉ text)`); continue; }

            const coords = await geo.geocode(text);
            if (coords && coords.lat != null && coords.lng != null) {
                if (!dryRun) {
                    await client.query('UPDATE res_address SET lat=$1, lng=$2 WHERE id=$3', [coords.lat, coords.lng, a.id]);
                }
                ok += 1;
                console.log(`  #${a.id} "${text}" → ${coords.lat}, ${coords.lng}${dryRun ? ' (chưa ghi)' : ''}`);
            } else {
                fail += 1;
                console.log(`  #${a.id} "${text}" → KHÔNG geocode được`);
            }
            await sleep(250); // Goong rate limit
        }
        console.log(`\n[geocode] Xong. OK: ${ok}, Lỗi: ${fail}, Bỏ qua: ${skip}${dryRun ? ' (DRY-RUN)' : ''}`);
    } catch (e) {
        console.error('[geocode] Lỗi:', e.message);
    } finally {
        client.release();
        await pool.end();
    }
}

main();

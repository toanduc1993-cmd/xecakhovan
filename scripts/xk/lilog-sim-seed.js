/**
 * Dữ liệu mẫu cho chế độ GIẢ LẬP LILOG BTCOM (scripts/lilog-sim.sh seed) — đủ để chạy luồng XECA chặng 1 + chặng 2.
 * Hướng dẫn: docs/xeca/HUONG_DAN_TEST_INTEG_XECA.md
 *
 *   SA_CONFIG=lilog-sim node scripts/xk/lilog-sim-seed.js
 *
 * Tạo (chạy lại không trùng — tìm theo mã):
 *   - đơn vị BAO, sản phẩm GAO25 "Gạo 25kg" (25 kg/bao — XECA bắt buộc khối lượng), chủ hàng BTCOM;
 *   - kho HN "Kho tổng HN" (vị trí HN-01), kho SN "Kho Nghi Lộc - Sao Nghệ" (vị trí SN-01, có toạ độ — kho trung
 *     chuyển), kho BLH (blackhole — nguồn của phiếu nhập tồn ban đầu);
 *   - khách hàng BDVINH "Bưu điện TP Vinh" (điểm nhận chặng 2);
 *   - tồn ban đầu ở HN-01: 2 lô GAO25 (60 bao HSD 31/03/2027, 40 bao HSD 30/06/2027) — nhập qua wh.inventory.write +
 *     receive như người dùng, không ghi thẳng bảng tồn.
 *
 * Danh mục (đơn vị, sản phẩm, kho, địa chỉ, khách) ghi bằng SQL: DB giả lập không có danh mục hành chính, model địa
 * chỉ của Lilog đòi mã tỉnh/huyện/xã thật. Chỉ chạy trên DB local *_test.
 */
const path = require('path');
const config = require('../../config');
const DB = require('../../core/db');
const Auth = require('../../core/auth');
const modulePath = require('../../core/lib/module-path');

const ADMIN = {username: 'admin', admin: true};
const LOTS = [{qty: 60, expired: '2027-03-31'}, {qty: 40, expired: '2027-06-30'}];

function guard(){
    const pg = config.database.pg;
    if (!['127.0.0.1', 'localhost', '::1'].includes(pg.host) || !/_test$/.test(pg.database || '')){
        throw new Error(`Từ chối: chỉ chạy trên DB local *_test (đang trỏ ${pg.host}/${pg.database})`);
    }
}

async function boot(){
    const app = {config, getContext: () => ({user: ADMIN})};
    app.auth = new Auth(app, config.security);
    app.log = require('template-core/services/logger');
    app.log.init({path: 'console', rotate: false, level: 'warn'});
    app.logger = app.log.getLogger('app');
    app.db = new DB(app);
    await app.db.connect(config.database);
    for (const entry of config.modules){
        const dir = modulePath.resolve(entry);
        const mod = require(dir);
        for (const file of mod.models || []) app.db.register(file, require(path.join(dir, 'models', file)));
    }
    return app.db;
}

async function main(){
    guard();
    const db = await boot();
    const q = async (sql, params) => (await db.pool.query(sql, params)).rows;
    const one = async (sql, params) => (await q(sql, params))[0];
    /** Tìm theo điều kiện, không có thì INSERT; trả id. */
    async function ensure(table, where, row){
        const keys = Object.keys(where);
        const found = await one(`SELECT id FROM ${table} WHERE ${keys.map((k, i) => `${k} = $${i + 1}`).join(' AND ')}`, keys.map(k => where[k]));
        if (found) return found.id;
        const data = Object.assign({}, where, row);
        const cols = Object.keys(data);
        const r = await one(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
            cols.map(c => data[c]));
        console.log(`  + ${table} ${JSON.stringify(where)}`);
        return r.id;
    }
    // Danh mục hành chính tối thiểu (res_address_entity: tỉnh → huyện → xã theo parent) — res_address có khoá ngoại tới đây.
    async function entity(name, prefix, parent){
        const found = await one('SELECT id FROM res_address_entity WHERE name = $1 AND parent IS NOT DISTINCT FROM $2', [name, parent]);
        if (found) return found.id;
        return (await one('INSERT INTO res_address_entity (country, parent, name, prefix) VALUES ($1, $2, $3, $4) RETURNING id',
            ['VN', parent, name, prefix])).id;
    }
    async function address(line1, [province, district, ward], lat, lng){
        const p = await entity(province, 'Tỉnh', null);
        const d = await entity(district, 'Huyện', p);
        const w = await entity(ward, 'Xã', d);
        return ensure('res_address', {line1}, {country: 'VN', province, province_id: p, district, district_id: d, ward, ward_id: w, lat, lng});
    }

    console.log(`DB ${config.database.pg.database}: danh mục`);
    // Sequence mã phiếu kho / vận đơn: Lilog không tạo trong install() — DB thật đã có từ lâu.
    for (const [id, name, key] of [['wh.inventory.in', 'Phiếu nhập kho', 'NK'], ['wh.inventory.out', 'Phiếu xuất kho', 'XK'],
        ['wh.inventory.seq', 'Phiếu chuyển kho', 'CK'], ['tp.order.seq', 'Vận đơn', 'VD']]){
        const r = await q(`INSERT INTO res_sequence (id, name, format, key, start, step, lifetime) VALUES ($1, $2, $3, $4, 1, 1, 0)
            ON CONFLICT (id) DO NOTHING RETURNING id`, [id, name, key + '{sequence:#####}', key]);
        if (r.length) console.log(`  + res_sequence ${id}`);
    }
    const unit = await ensure('res_unit', {code: 'BAO'}, {name: 'Bao', display_name: 'Bao', symbol: 'bao', factor: 1, rate: 1});
    const product = await ensure('product', {code: 'GAO25'}, {name: 'Gạo 25kg', purchasable: true, salable: true, list_price: 0, weight: 25});
    // XECA bắt buộc khối lượng mỗi dòng (unit_weight, YCBS-01): payload lấy product.weight (kg / đơn vị cơ sở).
    await q('UPDATE product SET weight = 25 WHERE id = $1 AND COALESCE(weight, 0) = 0', [product]);
    if (!await one('SELECT 1 FROM product_units WHERE product = $1 AND unit = $2', [product, unit])){
        await q('INSERT INTO product_units (product, unit) VALUES ($1, $2)', [product, unit]);
    }
    await q('UPDATE product SET unit = $2 WHERE id = $1 AND unit IS NULL', [product, unit]).catch(() => {});
    const storer = await ensure('wh_storer', {code: 'BTCOM'}, {name: 'BTCOM', email: 'btcom@sim.local'});

    const aHN = await address('Kho tổng HN, 1 Ngọc Lâm', ['Hà Nội', 'Long Biên', 'Ngọc Lâm'], 21.0450, 105.8920);
    const aSN = await address('Kho Nghi Lộc, QL1A', ['Nghệ An', 'Nghi Lộc', 'Nghi Long'], 18.8079, 105.6231);
    const aBD = await address('Bưu điện TP Vinh, 2 Nguyễn Thị Minh Khai', ['Nghệ An', 'Vinh', 'Hưng Bình'], 18.6734, 105.6813);
    const wHN = await ensure('wh_warehouse', {code: 'HN'}, {name: 'Kho tổng HN', type: 'warehouse', active: true, address: aHN});
    const wSN = await ensure('wh_warehouse', {code: 'SN'}, {name: 'Kho Nghi Lộc - Sao Nghệ', type: 'warehouse', active: true, address: aSN});
    const wBLH = await ensure('wh_warehouse', {code: 'BLH'}, {name: 'Blackhole', type: 'blackhole', active: true});
    const lHN = await ensure('wh_location', {code: 'HN-01'}, {name: 'HN-01', warehouse: wHN});
    await ensure('wh_location', {code: 'SN-01'}, {name: 'SN-01', warehouse: wSN});
    await ensure('wh_location', {code: 'BLH'}, {name: 'BLH', warehouse: wBLH});
    await ensure('wh_customer', {code: 'BDVINH'}, {name: 'Bưu điện TP Vinh', contact_number: '0912345678', address: aBD, active: true});

    // Tồn ban đầu: một phiếu nhập tồn (type 10) BLH → HN, nhận ngay. Đã có phiếu mẫu thì bỏ qua.
    const REF = 'SIM-SEED-TON';
    if (await one('SELECT 1 FROM wh_inventory WHERE reference = $1', [REF])){
        console.log('Tồn ban đầu: đã có (phiếu ' + REF + ')');
    } else {
        const Inv = db.getModel('wh.inventory', {user: ADMIN});
        const inv = await Inv.write({
            operation: Inv.operations.RECEIVE.id, type: 10, source: wBLH, destination: wHN, owner: storer, reference: REF,
            planned_date: new Date(), notes: 'Dữ liệu mẫu giả lập Lilog',
            lines: LOTS.map(l => ({product, unit, quantity: l.qty, price: 0, location: lHN, expired_date: l.expired})),
        }, {_no_supplier: true});   // phiếu nhập tồn ban đầu, không có nhà cung cấp
        const id = inv.id || inv;
        const lines = await q('SELECT id, unit, quantity, expired_date FROM wh_inventory_line WHERE inventory = $1 ORDER BY id', [id]);
        await Inv.receive(id, lines.map(l => ({id: l.id, unit: l.unit, quantity: l.quantity, location: lHN, expired_date: l.expired_date})));
        console.log(`Tồn ban đầu: phiếu ${id}, ${LOTS.map(l => `${l.qty} bao HSD ${l.expired}`).join(' + ')} tại HN-01`);
    }
    const stock = await q(`SELECT l.id AS lot, l.qty_instock, to_char(l.expired_date AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS hsd FROM wh_inventory_line l
        WHERE l.product = $1 AND l.location = $2 AND l.qty_instock > 0 ORDER BY l.expired_date`, [product, lHN]);
    console.table(stock);
    console.log(`\nKho nguồn HN (id ${wHN}), kho trung chuyển SN (id ${wSN}). Tiếp theo:`);
    console.log("  scripts/lilog-sim.sh setup-xeca --hn HN --sn-code SN --sn-location SN-01 --partner 'Sao Nghệ' --apply");
    await db.pool.end();
}

main().then(() => process.exit(0)).catch(e => { console.error('LỖI:', e.message); if (process.env.DEBUG_SEED) console.error(e.stack); process.exit(1); });

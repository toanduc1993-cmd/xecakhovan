/**
 * YCBS-03 đợt 3, Gói F (tài liệu mục 10.2) — tồn kho hiện tại, nhật ký nhập xuất, nhập – xuất – tồn, đối chiếu và "Báo lệch tồn", phạm vi theo đối tác
 * (lib/hub-inventory.js, models/kv.stock.report.js). Câu trả lời cổng nhật ký: tệp mẫu do gói integ-XECA sinh (test/fixtures/dot3-goi-f/).
 * Đặc tả: docs/xeca/spec/SPEC-ycbs03-dot3-goi-F-ton-kho-trung-chuyen.md.
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const inv = require('../lib/hub-inventory');
const stock = require('../lib/stock');

const JOURNAL = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'dot3-goi-f', 'journal_sn.json'), 'utf8'));
// KvError: mã ở message, câu ở details.
const said = re => e => re.test([e.message].concat(e.details || []).join(' '));
const HUB = {id: 'h-sn', code: 'SN', name: 'Kho Nghi Lộc', partner: 'Sao Nghệ'};

/** Lilog giả: tồn hiện tại + nhật ký theo khoảng ngày (lọc theo ngày giờ Việt Nam như cổng thật). */
function lilog(lines, current){
    const calls = [];
    return {calls, journal: async (code, from, to) => {
        calls.push([code, from, to]);
        return lines.filter(l => { const d = inv.vnToday(new Date(l.at)); return d >= from && d <= to; });
    }, stock: async () => current};
}
const fakeDb = (rows = {}) => ({pool: {query: async (sql, p) => {
    if (/FROM kv_hub WHERE id/.test(sql)) return {rows: [HUB]};
    if (/FROM res_setting/.test(sql)) return {rows: rows.packs ? [{_value: 'true'}] : []};
    if (/FROM kv_request WHERE code = ANY/.test(sql)) return {rows: [{id: 'req-105', code: 'KV1-261204-00336', source_inv_code: 'CK61'}]};
    return {rows: []};
}}, redis: null});

describe('Gói F (10.2.2) — nhật ký nhập xuất (tệp mẫu do gói sinh)', () => {
    it('mỗi dòng gắn yêu cầu XECA; tối đa 31 ngày', async () => {
        const p = lilog(JOURNAL.lines, []);
        const lines = await inv.journal(fakeDb(), HUB, '2026-12-01', '2026-12-04', p);
        assert.deepEqual(lines.map(l => [l.kind, l.inventory_code, l.qty, l.request_id, l.request_code]),
            [['nhap', 'CK61', 48, 'req-105', 'KV1-261204-00336'], ['xuat', 'XK40', -12, null, 'KV2-261201-00321']]);
        await assert.rejects(inv.journal(fakeDb(), HUB, '2026-11-01', '2026-12-04', p), said(/Tối đa 31 ngày/));
    });
});

describe('Gói F (10.2.2) — nhập – xuất – tồn: đầu kỳ + nhập − xuất + điều chỉnh = cuối kỳ; cuối kỳ hôm nay = tồn Lilog', () => {
    const NOW = new Date('2026-12-10T05:00:00Z');
    const mv = (at, kind, qty, lot = '65') => ({at, kind, product_code: 'BIA330', product_name: 'Bia lon', lot, expired_date: '2027-06-30', qty, unit: 'LON'});
    const LINES = [
        mv('2026-11-28T03:00:00Z', 'nhap', 100), // trước kỳ
        mv('2026-12-02T03:00:00Z', 'nhap', 48), mv('2026-12-03T03:00:00Z', 'xuat', -12), mv('2026-12-03T04:00:00Z', 'dieu_chinh', -1),
        mv('2026-12-06T03:00:00Z', 'xuat', -20), // sau kỳ, trước hôm nay
    ];
    // Tồn Lilog hôm nay = 100 + 48 − 12 − 1 − 20 = 115.
    // Lilog trả 105 khả dụng + 10 đang giữ cho lệnh giao chặng 2 (vẫn trong kho).
    const CURRENT = [{product_code: 'BIA330', product_name: 'Bia lon', lot: '65', expired_date: '2027-06-30', available: 105, held: 10, unit: 'LON'}];

    it('kỳ 01/12–04/12: đầu 100, nhập 48, xuất 12, điều chỉnh −1, cuối 135; cuối kỳ cộng biến động sau kỳ = tồn hiện tại', async () => {
        const p = lilog(LINES, CURRENT);
        const r = await inv.nxt(fakeDb(), HUB, '2026-12-01', '2026-12-04', {provider: p, now: NOW});
        assert.deepEqual(r.rows.map(x => [x.product_code, x.lot, x.opening, x.in, x.out, x.adjust, x.closing]), [['BIA330', '65', 100, 48, 12, -1, 135]]);
        for (const x of r.rows) assert.equal(x.opening + x.in - x.out + x.adjust, x.closing, 'đẳng thức nhập – xuất – tồn');
        assert.equal(r.rows[0].closing - 20, inv.onHand(CURRENT[0]), 'tồn thực tế = khả dụng + đang giữ');
        assert.deepEqual(p.calls, [['SN', '2026-12-01', '2026-12-10']], 'một lần gọi từ đầu kỳ tới hôm nay');
    });

    it('kỳ tới hôm nay: cuối kỳ = tồn Lilog; từ ngày quá 93 ngày trước hoặc đến ngày sau hôm nay thì từ chối; >31 ngày lấy theo đoạn', async () => {
        const r = await inv.nxt(fakeDb(), HUB, '2026-12-05', '2026-12-10', {provider: lilog(LINES, CURRENT), now: NOW});
        assert.equal(r.rows[0].closing, 115);
        await assert.rejects(inv.nxt(fakeDb(), HUB, '2026-12-05', '2026-12-11', {provider: lilog(LINES, CURRENT), now: NOW}), said(/sau hôm nay/));
        await assert.rejects(inv.nxt(fakeDb(), HUB, '2026-08-01', '2026-08-31', {provider: lilog(LINES, CURRENT), now: NOW}), said(/93 ngày/));
        const p = lilog(LINES, CURRENT);
        await inv.nxt(fakeDb(), HUB, '2026-10-01', '2026-10-31', {provider: p, now: NOW});
        assert.deepEqual(p.calls, [['SN', '2026-10-01', '2026-10-31'], ['SN', '2026-11-01', '2026-12-01'], ['SN', '2026-12-02', '2026-12-10']]);
    });
});

describe('Gói F (10.2.1, 10.2.3) — tồn hiện tại, đối chiếu và báo lệch tồn', () => {
    it('số kiện quy đổi chỉ khi bật số kiện; không có quy cách thì trống', async t => {
        t.mock.method(stock, 'hubStock', async () => ({hub: HUB, fetched_at: 'x', lines: [{product_code: 'BIA330', available: 36, held: 12, items_per_box: 24},
            {product_code: 'MUOI1', available: 5, items_per_box: null}]}));
        const off = await inv.stockView(fakeDb(), HUB.id);
        assert.deepEqual([off.packs_enabled, 'packs_converted' in off.lines[0]], [false, false]);
        const on = await inv.stockView(fakeDb({packs: true}), HUB.id);
        assert.deepEqual(on.lines.map(l => [l.on_hand, l.held, l.packs_converted]), [[48, 12, 2], [5, 0, null]]);
    });

    it('đối chiếu: chỉ dòng lệch (kể cả lô Lilog không có); dòng để trống không tính', () => {
        const lilogLines = [{product_code: 'BIA330', product_name: 'Bia', lot: '65', expired_date: '2027-06-30', available: 48, unit: 'LON'},
            {product_code: 'DAU1L', product_name: 'Dầu', lot: '66', expired_date: '2027-09-30', available: 10, unit: 'CHAI'}];
        const d = inv.compare(lilogLines, [{product_code: 'BIA330', lot: '65', expired_date: '2027-06-30', counted: 46},
            {product_code: 'DAU1L', lot: '66', expired_date: '2027-09-30', counted: 10}, {product_code: 'GAO25', lot: '1', expired_date: null, counted: 2},
            {product_code: 'DUONG1', lot: '67', counted: ''}]);
        assert.deepEqual(d.map(x => [x.product_code, x.lilog_qty, x.counted_qty, x.diff]), [['BIA330', 48, 46, -2], ['GAO25', 0, 2, 2]]);
    });

    it('phiếu Báo lệch tồn: số phiếu theo ngày, chỉ dòng lệch, gửi Telegram nhóm XECA, kho, BTCOM; khớp thì không lập phiếu; không gọi ghi Lilog', async t => {
        const KvStockReport = require('../models/kv.stock.report');
        const m = Object.create(KvStockReport.prototype);
        const st = {inserted: [], sent: []};
        m.user = {username: 'demo.vanhanh-doitac', party_id: 20};
        m.pool = {query: async (sql, p) => {
            if (/FROM res_setting WHERE id = \$1/.test(sql) && p[0] === inv.SETTING) return {rows: [{_value: 'true'}]};
            if (/FROM res_setting/.test(sql)) return {rows: p[0] === 'xeca-khovan.telegram.ops_group' ? [{_value: '-100xeca'}] : []};
            if (/FROM kv_hub_user/.test(sql)) return {rows: [{hub: HUB.id}]};
            if (/FROM kv_hub WHERE active/.test(sql)) return {rows: [HUB, {id: 'h-vm', code: 'VM', name: 'Kho Văn Minh', partner: 'Văn Minh'}]};
            if (/FROM kv_hub WHERE id/.test(sql)) return {rows: [{telegram_chat: '-100sn'}]};
            if (/FROM kv_owner/.test(sql)) return {rows: [{telegram_chat: '-100btcom'}]};
            if (/count\(\*\)::int AS n FROM kv_stock_report/.test(sql)) return {rows: [{n: 0}]};
            if (/^INSERT INTO kv_stock_report/.test(sql.trim())){ st.inserted.push(p); return {rows: []}; }
            return {rows: []};
        }};
        m.db = {app: {auth: {user_can: () => false}}, pool: m.pool};
        t.mock.method(inv, 'stockView', async () => ({lines: [{product_code: 'BIA330', product_name: 'Bia', lot: '65', expired_date: '2027-06-30', available: 48, unit: 'LON'}]}));
        t.mock.method(KvStockReport.prototype, '_telegram', async function(hub, text){ st.sent.push(text); return {sent: 3}; });
        assert.deepEqual((await m.hubs()).map(h => h.code), ['SN'], 'Vận hành đối tác chỉ thấy kho của mình');
        await assert.rejects(m.stock('h-vm'), e => e.code === 'NOT_FOUND', 'kho đối tác khác');
        assert.deepEqual(await m.report_diff('h-sn', [{product_code: 'BIA330', lot: '65', expired_date: '2027-06-30', counted: 48}]), {matched: true, lines: []});
        const r = await m.report_diff('h-sn', [{product_code: 'BIA330', lot: '65', expired_date: '2027-06-30', counted: 46}], 'Đếm cuối ngày');
        assert.match(r.code, /^BLT-\d{6}-001$/);
        assert.deepEqual(r.lines.map(l => l.diff), [-2]);
        assert.equal(st.inserted.length, 1);
        assert.match(st.sent[0], /Báo lệch tồn BLT-\d{6}-001 — Sao Nghệ · Kho Nghi Lộc\nNgười báo: demo\.vanhanh-doitac\nGhi chú: Đếm cuối ngày\nBIA330 lô 65: Lilog 48, đếm 46 \(-2\)\nXECA không sửa số trên Lilog/);
    });

    it('tắt (mặc định): mọi hàm từ chối, menu không có mục (index.js đọc thiết lập lúc khởi động), trang và CSV 404', async () => {
        const KvStockReport = require('../models/kv.stock.report');
        const m = Object.create(KvStockReport.prototype);
        m.pool = {query: async () => ({rows: []})};
        m.user = {};
        await assert.rejects(m.hubs(), said(/Chưa bật màn Tồn kho trung chuyển/));
        const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
        assert.match(src, /if \(on\) nav\.register\(\[\{parent: 'root', id: 'kv-hub-inventory'/);
        assert.match(src, /rt\.get\('kv-hub-inventory', '\/hub-inventory', \[hubInventoryOn, render\('hub-inventory', p\.VIEW\)\]\);/);
    });
});

const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const billing = require('../lib/billing');
const exporter = require('../lib/statement-export');
const schema = require('../lib/schema');
const {statementClosedText, statementChats} = require('../lib/notifier');

// Dòng bảng tổng hợp của quan hệ XECA – đối tác (chỉ có đơn giá của quan hệ này).
const LINES = [
    // Lượt chính: nhập kho trung chuyển (chặng 1) — số tờ khai, mã phiếu chuyển kho, kho trung chuyển.
    {charge: 'c1', request: 'r1', code: 'KV1-261117-00001', leg: 1, source_inv_code: 'TRF.2611.0001', drop_name: 'Kho SN', tokhai_no: 'TK-0001',
        hub_name: 'Kho Nghi Lộc', kind: 'stock_in', attempt_no: 1, occurred_at: new Date('2026-11-17T03:00:00Z'), occurred_date: '2026-11-17',
        weight_kg: '250.0', price: '1400.00', amount: '350000.00', note: null},
    // Lượt phụ b18 (chặng 2) — mã phiếu xuất kho, bưu điện nhận.
    {charge: 'c2', request: 'r2', code: 'KV2-261120-00002', leg: 2, source_inv_code: 'OUT.2611.0002', drop_name: 'Bưu điện Cửa Lò', tokhai_no: null,
        hub_name: 'Kho Nghi Lộc', kind: 'redelivery', attempt_no: 2, occurred_at: new Date('2026-11-20T03:00:00Z'), occurred_date: '2026-11-20',
        weight_kg: '100.5', price: '1400.00', amount: '140700.00', note: null},
    {charge: 'c3', request: null, code: null, leg: null, source_inv_code: null, drop_name: null, tokhai_no: null, hub_name: null, kind: 'adjustment',
        attempt_no: null,
        occurred_at: new Date('2026-11-25T03:00:00Z'), occurred_date: '2026-11-25', weight_kg: '0.0', price: null, amount: '-700.00',
        note: 'Trừ lượt trùng'},
];
const ST = {id: 's1', relation: 'xeca_partner', party: 'Sao Nghệ', period: '2026-11', status: 'draft', party_name: 'Sao Nghệ'};

// packsOn: thiết lập xeca-khovan.packs.enabled (YCBS-03 Gói C) — mặc định tắt như bản đang chạy.
function fakePool(lines = LINES, {packsOn = false} = {}){
    const calls = [];
    return {calls, query: async (sql, p) => {
        calls.push({sql, p});
        if (sql.includes('FROM kv_mv_charge_month')) return {rows: lines};
        if (sql.includes('FROM res_setting') && p && p[0] === 'xeca-khovan.packs.enabled') return {rows: packsOn ? [{_value: 'true'}] : []};
        return {rows: []};
    }};
}

describe('Dòng bảng kê: lọc, dòng tổng, phần thông tin (YCBS-03 §3.3 mục 3, 5, 6)', () => {
    it('should return the lines with totals: count without adjustments, kg, money, words', async () => {
        const d = await billing.statementLines(fakePool(), ST, {});
        assert.equal(d.lines.length, 3);
        assert.deepEqual([d.count, d.total_kg, d.total], [2, 350.5, 490000]);
        assert.equal(d.total_words, 'Bốn trăm chín mươi nghìn đồng');
    });

    it('should filter on the server by date range, kind and code / Lilog OUT code', async () => {
        const pool = fakePool();
        await billing.statementLines(pool, ST, {from: '2026-11-18', to: '2026-11-30', kind: 'redelivery', q: 'OUT.2611'});
        const q = pool.calls[0];
        assert.match(q.sql, /occurred_date >= \$4 AND occurred_date <= \$5 AND kind = \$6 AND \(code ILIKE \$7 OR source_inv_code ILIKE \$7\)/);
        assert.deepEqual(q.p, ['2026-11', 'xeca_partner', 'Sao Nghệ', '2026-11-18', '2026-11-30', 'redelivery', '%OUT.2611%']);
    });

    it('should match the empty party as an empty string (old NULL statements too)', async () => {
        const pool = fakePool();
        await billing.statementLines(pool, Object.assign({}, ST, {party: null}), {});
        assert.equal(pool.calls[0].p[2], '');
    });

    it('should list in "Phần thông tin" the short / damaged / expired lines of b12 in the period, filtered by party', async () => {
        const pool = fakePool();
        await billing.statementLines(pool, ST, {});
        const info = pool.calls.find(c => c.sql.includes('FROM kv_checkpoint cp'));
        assert.match(info.sql, /cp\.step = 12 AND cp\.action = 'stock_in' AND l\.stock_in_status IN \('short', 'damaged', 'expired'\)/);
        assert.match(info.sql, /d\.kind = 'bbcl' AND d\.step = 12/);
        assert.match(info.sql, /to_char\(\(CASE WHEN cp\.clock_flag OR cp\.client_time IS NULL THEN cp\.server_time ELSE cp\.client_time END\) AT TIME ZONE 'Asia\/Ho_Chi_Minh', 'YYYY-MM'\) = \$1/);
        assert.match(info.sql, /SELECT h\.partner FROM kv_hub h WHERE h\.id = r\.hub/);
        assert.deepEqual(info.p, ['2026-11', 'Sao Nghệ']);
        const pool2 = fakePool();
        await billing.statementLines(pool2, {id: 's2', relation: 'btcom_xeca', party: '7', period: '2026-11'}, {});
        const info2 = pool2.calls.find(c => c.sql.includes('FROM kv_checkpoint cp'));
        assert.match(info2.sql, /COALESCE\(r\.owner::text, ''\) = \$2/);
        assert.deepEqual(info2.p, ['2026-11', '7']);
    });

    it('should only read price / amount of the statement relation (no price of the other relation anywhere)', async () => {
        const pool = fakePool();
        const d = await billing.statementLines(pool, ST, {});
        const sel = pool.calls[0].sql;
        assert.doesNotMatch(sel, /btcom_price|partner_price|btcom_amount|partner_amount/);
        assert.match(sel, /relation = \$2/);
        for (const l of d.lines) assert.deepEqual(Object.keys(l).filter(k => /price|amount/.test(k)), ['price', 'amount']);
    });
});

describe('Xuất Excel khớp màn hình (YCBS-03 §3.3 mục 5–6, tiêu chí 5)', () => {
    it('should build one row per screen line, same order, same columns, and the same totals', async () => {
        const d = await billing.statementLines(fakePool(), ST, {kind: 'stock_in'});
        const sheet = exporter.buildSheet(d, {partyName: 'Sao Nghệ'});
        // Tắt số kiện: không có cột "Số kiện" (lỗi kiểm thử lab 03/12/2026 — cột trống vẫn hiện).
        assert.equal(d.packs_enabled, false);
        assert.deepEqual(sheet.columns.map(c => c.label), ['Ngày', 'Mã yêu cầu', 'Loại lượt', 'Số tờ khai gửi hàng', 'Mã phiếu chuyển kho Lilog',
            'Kho trung chuyển', 'Mã phiếu xuất kho Lilog', 'Bưu điện nhận', 'Khối lượng tính phí (kg)', 'Đơn giá (đồng/kg)',
            'Thành tiền (đồng)', 'Ghi chú']);
        assert.equal(sheet.rows.length, d.lines.length);
        sheet.rows.forEach((r, i) => {
            assert.equal(r.code, d.lines[i].code || '');
            assert.equal(r.amount, Number(d.lines[i].amount));
            assert.equal(r.packs, null, 'tắt số kiện: không mang số kiện');
        });
        // Dòng nhập kho: số tờ khai, mã phiếu chuyển kho, kho trung chuyển; KHÔNG điền mã phiếu xuất kho / bưu điện.
        assert.deepEqual(sheet.rows[0], {date: '17/11/2026', code: 'KV1-261117-00001', kind: 'Nhập kho trung chuyển', tokhai_no: 'TK-0001',
            transfer_code: 'TRF.2611.0001', hub_name: 'Kho Nghi Lộc', out_code: '', drop_name: '', packs: null, weight_kg: 250, price: 1400,
            amount: 350000, note: ''});
        // Dòng lượt phụ b18: mã phiếu xuất kho, bưu điện nhận; không có tờ khai / phiếu chuyển kho.
        const r2 = exporter.rowOf(LINES[1]);
        assert.deepEqual([r2.kind, r2.tokhai_no, r2.transfer_code, r2.out_code, r2.drop_name], ['Giao lại (từ lần 2)', '', '', 'OUT.2611.0002', 'Bưu điện Cửa Lò']);
        assert.deepEqual(sheet.totals, {count: 2, total_kg: 350.5, total: 490000, total_words: 'Bốn trăm chín mươi nghìn đồng'});
        assert.match(sheet.title, /XECA – đối tác · Sao Nghệ · KỲ 11\/2026 · Nháp/);
        assert.equal(sheet.filter_text, 'Lọc: loại lượt: Nhập kho trung chuyển');
    });

    it('should show the "Số kiện" column (screen and file) only when xeca-khovan.packs.enabled is on (Gói C)', async () => {
        const withPacks = LINES.map((l, i) => Object.assign({}, l, {packs: i === 0 ? '3' : null}));
        const on = await billing.statementLines(fakePool(withPacks, {packsOn: true}), ST, {});
        assert.equal(on.packs_enabled, true);
        const sheetOn = exporter.buildSheet(on);
        assert.equal(sheetOn.columns.filter(c => c.key === 'packs').map(c => c.label).join(), 'Số kiện');
        assert.equal(sheetOn.rows[0].packs, 3);
        // Tắt: số kiện có trong bảng tổng hợp vẫn không ra màn hình / tệp.
        const off = await billing.statementLines(fakePool(withPacks), ST, {});
        assert.equal(exporter.buildSheet(off).columns.some(c => c.key === 'packs'), false);
        assert.ok(off.lines.every(l => l.packs === null));
        assert.deepEqual(exporter.columnsFor(false).map(c => c.key), exporter.COLUMNS.map(c => c.key).filter(k => k !== 'packs'));
        assert.deepEqual(exporter.columnsFor(true), exporter.COLUMNS);
    });

    it('should write title, header, data and total rows into the workbook (aspose giả)', () => {
        const written = new Map();
        const fakeCell = {
            SaveFormat: {Xlsx: 'xlsx'},
            Workbook: class {
                createStyle(){ return {getFont: () => ({setIsBold(){}}), setCustom(){}, setIsTextWrapped(){}}; }
                getWorksheets(){ return {get: () => ({setName(){}, getCells: () => ({setColumnWidth(){}, setRowHeight(){},
                    get: (r, c) => ({putValue: v => written.set(`${r},${c}`, v), setStyle(){}})})})}; }
                save(){ return new Uint8Array([1, 2, 3]); }
            },
        };
        const sheet = exporter.buildSheet({statement: ST, filters: {}, lines: LINES.slice(0, 2), count: 2, total_kg: 350.5, total: 490700,
            total_words: 'x'});
        const buf = exporter.toXlsx(sheet, {_cell: fakeCell});
        assert.ok(Buffer.isBuffer(buf));
        assert.equal(written.get('3,0'), 'Ngày');
        assert.equal(written.get('4,1'), 'KV1-261117-00001');
        assert.equal(written.get('4,3'), 'TK-0001');
        assert.equal(written.get('5,6'), 'OUT.2611.0002');
        // Tắt số kiện: không có cột "Số kiện" — khối lượng cột 8, đơn giá 9, thành tiền 10.
        assert.equal(written.get('3,8'), 'Khối lượng tính phí (kg)');
        assert.equal(written.get('5,10'), 140700);
        assert.equal(written.get('6,0'), 'Tổng cộng: 2 lượt');
        assert.equal(written.get('6,8'), 350.5);
        assert.equal(written.get('6,10'), 490700);
        assert.equal(written.get('7,0'), 'Bằng chữ: x');
        assert.ok(![...written.values()].includes('Số kiện'), 'không có tiêu đề cột Số kiện');
    });

    // Chạy thật bằng aspose.cells.node: chỉ có trên Linux x64 (vùng chứa dựng từ Dockerfile, SPEC-ycbs03-goi-B §6.3).
    const Cell = exporter.loadAspose();
    it('should produce a real .xlsx that reads back exactly like the screen (aspose thật)', {skip: !Cell && 'aspose.cells.node chỉ chạy trên Linux x64'},
        async () => {
            const d = await billing.statementLines(fakePool(), ST, {});
            const buf = exporter.toXlsx(exporter.buildSheet(d, {partyName: 'Sao Nghệ'}));
            assert.equal(buf.subarray(0, 2).toString(), 'PK', 'tệp xlsx là gói zip');
            const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kv-xlsx-')), 'bang-ke.xlsx');
            fs.writeFileSync(file, buf);
            const cells = new Cell.Workbook(file).getWorksheets().get(0).getCells();
            const v = (r, c) => cells.get(r, c).getStringValue();
            const n = (r, c) => cells.get(r, c).getDoubleValue();
            assert.equal(v(3, 4), 'Mã phiếu chuyển kho Lilog');
            const rows = d.lines.map(exporter.rowOf);
            const cols = exporter.columnsFor(d.packs_enabled);
            const at = key => cols.findIndex(c => c.key === key);
            rows.forEach((r, i) => {
                cols.forEach((c, j) => {
                    if (r[c.key] == null || r[c.key] === '') return;
                    if (c.format) assert.equal(n(4 + i, j), r[c.key], `${c.key} dòng ${i}`);
                    else assert.equal(v(4 + i, j), String(r[c.key]), `${c.key} dòng ${i}`);
                });
            });
            const tr = 4 + d.lines.length;
            assert.equal(v(tr, 0), 'Tổng cộng: 2 lượt');
            assert.equal(n(tr, at('weight_kg')), 350.5);
            assert.equal(n(tr, at('amount')), d.total);
            assert.equal(v(tr + 1, 0), `Bằng chữ: ${d.total_words}`);
        });
});

describe('Cấu trúc bảng (SPEC-ycbs03-goi-B §3)', () => {
    it('should rebuild the summary view only when outdated and add the unique index needed by REFRESH CONCURRENTLY', () => {
        const st = schema.statements('kv_charge');
        const sqls = st.map(s => (typeof s === 'string' ? s : s.sql));
        const drop = st.find(s => typeof s !== 'string' && /DROP MATERIALIZED VIEW/.test(s.sql));
        assert.ok(drop, 'có khối xoá bảng tổng hợp cũ');
        // YCBS-03 Gói C: bản mới nhất lấy số kiện Lilog (box_group trong định nghĩa) — bản cũ hơn thì tạo lại.
        assert.match(drop.pending, /definition LIKE '%box_group%'/);
        assert.ok(sqls.indexOf(drop.sql) < sqls.findIndex(s => /CREATE MATERIALIZED VIEW/.test(s)), 'xoá trước khi tạo lại');
        const mv = sqls.find(s => /CREATE MATERIALIZED VIEW IF NOT EXISTS kv_mv_charge_month AS/.test(s));
        assert.match(mv, /source_inv_code[\s\S]*tokhai_no[\s\S]*hub_name[\s\S]*occurred_date[\s\S]*COALESCE\(c\.partner, ''\)/);
        assert.match(mv, /AS packs/);
        // Bỏ dòng 'void' và lượt bị vô hiệu ở cả hai nhánh (SPEC-ycbs03-goi-B §2.7).
        assert.equal((mv.match(/WHERE c\.kind <> 'void' AND NOT EXISTS \(SELECT 1 FROM kv_charge v WHERE v\.kind = 'void' AND v\.voids = c\.id\)/g) || []).length, 2);
        assert.ok(sqls.includes("CREATE UNIQUE INDEX IF NOT EXISTS kv_charge_stock_in_unique ON kv_charge (request) WHERE kind = 'stock_in'"));
        assert.ok(sqls.includes("CREATE UNIQUE INDEX IF NOT EXISTS kv_charge_void_unique ON kv_charge (voids) WHERE kind = 'void'"));
        assert.ok(sqls.includes('CREATE UNIQUE INDEX IF NOT EXISTS kv_mv_charge_month_charge_relation_unique ON kv_mv_charge_month (charge, relation)'));
        assert.ok(st.every(s => typeof s === 'string' || typeof s.pending === 'string'), 'mỗi lệnh đặc biệt có câu kiểm cho --dryrun');
    });

    it('should guard kv_statement with a unique index on (relation, COALESCE(party, \'\'), period), created only without duplicates', () => {
        const [s] = schema.statements('kv_statement').filter(x => typeof x !== 'string');
        assert.match(s.sql, /CREATE UNIQUE INDEX kv_statement_relation_party_period_unique ON kv_statement \(relation, \(COALESCE\(party, ''\)\), period\)/);
        assert.match(s.sql, /HAVING count\(\*\) > 1[\s\S]*RAISE WARNING/);
    });
});

describe('Tin Telegram khi chốt bảng kê (YCBS-03 §3.3 mục 9)', () => {
    it('should state period, total and the 05 working day deadline, without personal data', () => {
        const text = statementClosedText({relation: 'xeca_partner', party: 'Sao Nghệ', period: '2026-11', total: '1330000'},
            new Date('2026-12-08T03:00:00Z'));
        assert.match(text, /XECA – đối tác · Sao Nghệ · kỳ 11\/2026/);
        assert.match(text, /Tổng tiền: 1\.330\.000 đồng/);
        assert.match(text, /Hạn phản hồi: 08\/12\/2026 \(05 ngày làm việc/);
    });

    it('should send to the XECA group and the groups of the partner hubs / owner', async () => {
        const db = {pool: {query: async (sql, p) => {
            if (sql.startsWith('SELECT _value FROM res_setting')) return {rowCount: 1, rows: [{_value: '-100'}]};
            if (sql.includes('FROM kv_hub')) return {rows: p[0] === 'Sao Nghệ' ? [{telegram_chat: '-200'}, {telegram_chat: null}] : []};
            if (sql.includes('FROM kv_owner')) return {rows: p[0] === '7' ? [{telegram_chat: '-300'}] : []};
            return {rows: []};
        }}};
        assert.deepEqual(await statementChats(db, {relation: 'xeca_partner', party: 'Sao Nghệ'}), ['-100', '-200']);
        assert.deepEqual(await statementChats(db, {relation: 'btcom_xeca', party: '7'}), ['-100', '-300']);
        assert.deepEqual(await statementChats(db, {relation: 'xeca_partner', party: ''}), ['-100']);
    });
});

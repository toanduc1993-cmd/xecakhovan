const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const tokhai = require('../lib/tokhai');
const px = require('../lib/px');
const print = require('../lib/print');
const {vndWords} = require('../lib/vnd-words');
const tplTk = require('../print-templates/to-khai');
const tplPx = require('../print-templates/phieu-xuat-kho');

const PARTIES = {
    sender: {name: 'Công ty BTCOM', address: 'Hà Nội', id_no: '0101234567', phone: '0241234567'},
    receiver: {name: 'Công ty Sao Nghệ', address: 'Nghệ An', id_no: '2901234567', phone: '0912345678'},
    carrier: {name: 'Nhà xe Sao Nghệ', address: 'Bến Nước Ngầm', phone: '0987654321'}, route: 'Kho tổng → bến → kho SN',
};
const LINES = [
    {product_code: 'SP01', product_name: 'Dầu ăn', unit: 'chai', qty: 24, weight: 25.2, lot: '1367', expired_date: '2027-05-01'},
    {product_code: 'SP02', product_name: 'Giấy', unit: 'cuộn', qty: 0, weight: 0, lot: '1402', expired_date: null},
];
const AT = new Date('2026-10-23T08:30:00+07:00');

describe('Tờ khai gửi hàng hóa 02 liên (YCBS-01 §7.1, Luật Đường bộ 2024 Điều 68)', () => {
    it('should list goods by quantity shipped at b7 with lot and expiry, skipping empty lines', () => {
        const tk = tokhai.buildToKhai({req: {code: 'KV1-261023-00001'}, lines: LINES, parties: PARTIES, no: 'TK-KV1-261023-00001', at: AT});
        assert.equal(tk.lines.length, 1);
        assert.deepEqual(tk.lines[0], {code: 'SP01', name: 'Dầu ăn', unit: 'chai', qty: 24, weight_kg: 25.2, lot: '1367', expired_date: '01/05/2027'});
        assert.equal(tk.total_qty, 24);
        assert.equal(tk.total_weight, 25.2);
        assert.equal(tk.issued_text, '23/10/2026 08:30');
        assert.equal(tk.qrcode, 'xeca:tk=TK-KV1-261023-00001;kv=KV1-261023-00001');
        assert.ok(tk.commitment);
        assert.equal(tk.vehicle_plate, undefined, 'không có biển số (D09)');
    });

    it('should number TK-<KV1 code> and add -A, -B after cancellation', () => {
        assert.equal(tokhai.tokhaiNo('KV1-261023-00001', 0), 'TK-KV1-261023-00001');
        assert.equal(tokhai.tokhaiNo('KV1-261023-00001', 1), 'TK-KV1-261023-00001-A');
        assert.equal(tokhai.tokhaiNo('KV1-261023-00001', 2), 'TK-KV1-261023-00001-B');
    });

    it('should refuse to issue when a legally required field is missing', () => {
        const p = JSON.parse(JSON.stringify(PARTIES));
        p.receiver.id_no = '';
        assert.ok(tokhai.missingFields(p).some(m => /Người nhận: thiếu số định danh/.test(m)));
        assert.deepEqual(tokhai.missingFields(PARTIES), []);
    });

    it('should print "BẢN IN LẠI LẦN n" from the second print and two labelled copies', () => {
        const doc = {id: 'd', no: 'TK-1', data: {no: 'TK-1'}};
        assert.equal(tokhai.printData(doc, 1).reprint_text, '');
        assert.equal(tokhai.printData(doc, 3).reprint_text, 'BẢN IN LẠI LẦN 2');
        assert.deepEqual(tokhai.copies().map(c => c.text), ['Liên 1 – BTCOM giữ', 'Liên 2 – theo hàng, Sao Nghệ lưu']);
    });

    it('should have no plate cell, and keep ID / phone cells verbatim in the default template', () => {
        assert.ok(!tplTk.DEFINITION.some(d => /plate/.test(d.value)));
        for (const v of ['sender.id_no', 'sender.phone', 'receiver.id_no', 'receiver.phone', 'carrier.phone']){
            assert.equal(tplTk.DEFINITION.find(d => d.value === v).format, '{}', v);
        }
    });
});

const req = {code: 'KV2-1', source_inv_code: 'OUT.2610.0077', v4_order_code: 'V4-1',
    drop_point: {name: 'Bưu điện Nghi Lộc', address: 'Quán Hành', contact: 'Chị Lan 0911222333'}};
// YCBS-03 Gói C: số kiện = qty_box Lilog gửi (25 chai, 12 chai một thùng -> Lilog 2,08), không tự tính.
const lines = [{id: 'p1', product_code: 'SP01', product_name: 'Dầu ăn', unit: 'chai', qty: 25, weight: 26.25, unit_price: 45000, pack_size: 12,
    qty_box: 2.08, expired_date: '2027-05-01'}];

describe('Phiếu xuất kho 03 liên mẫu PX (YCBS-01 §7.2)', () => {

    it('should print the Lilog pack count (qty_box) when packs is on, the old "x thùng + y" when off, amounts, totals and amount in words', () => {
        const d = px.buildPx({req, lines, hub: {receiver_name: 'SAO NGHỆ'}, printedBy: 'Vận hành', at: AT, set: {i: 1, n: 2}, packs_enabled: true});
        assert.equal(d.no, 'OUT.2610.0077');
        assert.equal(d.lines[0].packs, '2,08');
        assert.equal(d.total_packs, '2,08');
        // YCBS-03 Gói C tắt (mặc định): như bản đang chạy.
        const off = px.buildPx({req, lines, hub: {receiver_name: 'SAO NGHỆ'}, printedBy: 'Vận hành', at: AT, set: {i: 1, n: 2}});
        assert.deepEqual([off.lines[0].packs, off.total_packs], ['2 thùng + 1 chai', 2]);
        assert.equal(d.lines[0].amount, '1.125.000');
        // Giá / Tiền của dòng truyền số nguyên cho mẫu (bộ in của lõi đổi "45.000" thành 45 — SPEC-ycbs03-goi-A §10).
        assert.deepEqual([d.lines[0].price_cell, d.lines[0].amount_cell], [45000, 1125000]);
        assert.equal(px.vndCell(1234567890), '1.234.567.890');
        // Cột "Mã vụ việc" đã bỏ; số lượng / trọng lượng in dấu phẩy thập phân.
        assert.equal(d.lines[0].kind, undefined);
        assert.deepEqual([d.lines[0].qty, d.lines[0].weight_kg, d.total_qty, d.total_weight], ['25', '26,25', '25', '26,25']);
        // Người nhận và số điện thoại hai dòng riêng (dữ liệu cũ "Chị Lan 0911222333": dãy số cuối là số điện thoại).
        assert.deepEqual([d.receiver_name, d.receiver_phone], ['Chị Lan', '0911222333']);
        // Kho chưa khai mã số thuế: không in "MST:".
        assert.equal(d.header.tax_text, '');
        assert.equal(px.buildPx({req, lines, hub: {receiver_id_no: '2901234567'}, at: AT, set: {i: 1, n: 1}}).header.tax_text, 'MST: 2901234567');
        assert.equal(d.total_amount, '1.125.000');
        assert.equal(d.total_words, 'Một triệu một trăm hai mươi lăm nghìn đồng');
        assert.equal(d.description, 'Xuất trước đơn hàng V4-1 cho Bưu điện Nghi Lộc');
        assert.equal(d.set_text, 'Bộ 1/2');
        assert.equal(d.prepared_by, 'Vận hành');
        assert.equal(px.copies(d.set_text).length, 3);
    });

    it('should block printing on missing OUT code, pack size, unit price or expiry', () => {
        assert.deepEqual(px.missingFields(req, lines), []);
        const e = px.missingFields(Object.assign({}, req, {source_inv_code: null}), [Object.assign({}, lines[0], {pack_size: 0, unit_price: null, expired_date: null})]);
        assert.ok(e.some(x => /mã phiếu xuất/.test(x)));
        assert.ok(e.some(x => /quy cách/.test(x)));
        assert.ok(e.some(x => /đơn giá/.test(x)));
        assert.ok(e.some(x => /hạn sử dụng/.test(x)));
    });

    it('should read amounts in Vietnamese words', () => {
        assert.equal(vndWords(14180000), 'Mười bốn triệu một trăm tám mươi nghìn đồng');
        assert.equal(vndWords(19001), 'Mười chín nghìn không trăm lẻ một đồng');
        assert.equal(vndWords(1000005), 'Một triệu không trăm lẻ năm đồng');
        assert.equal(vndWords(21), 'Hai mươi mốt đồng');
        assert.equal(vndWords(0), 'Không đồng');
    });
});

describe('In chứng từ ra PDF qua tiến trình in của core', () => {
    const fakeDb = rows => ({pool: {query: async (sql, p) => ({rows: [rows[p[0]]]})}, app: {}});
    const row = tpl => ({template: tpl.FILE, sheet: 0, definition: JSON.stringify(tpl.DEFINITION), read_options: '{}'});

    // Chỉ chạy được trên Linux x64 (Aspose) có phông Tinos — vùng chứa dựng từ Dockerfile (SPEC-ycbs03-goi-B §6.3).
    const fontsOf = buf => [...new Set((buf.toString('latin1').match(/\/FontName\s*\/[A-Z]{6}\+[A-Za-z0-9,-]+/g) || [])
        .map(m => m.replace(/.*\+/, '')))].sort();
    const pagesOf = buf => (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;

    it('should render the tờ khai with 2 copies (2 pages) and the PX with 3 copies', {timeout: 120000}, async () => {
        const db = fakeDb({[tokhai.PRINT_CATEGORY]: row(tplTk), [px.PRINT_CATEGORY]: row(tplPx)});
        const tk = tokhai.buildToKhai({req: {code: 'KV1-1'}, lines: LINES, parties: PARTIES, no: 'TK-KV1-1', at: AT});
        const r1 = await print.render(db, tokhai.PRINT_CATEGORY, tokhai.printData({id: 'x', no: tk.no, data: tk}, 1), {copies: tokhai.copies()});
        assert.equal(r1.buffer.slice(0, 4).toString(), '%PDF');
        assert.equal((r1.buffer.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length, 2);
        const d = px.buildPx({req, lines, hub: {}, printedBy: 'x', at: AT, set: {i: 1, n: 1}});
        const r2 = await print.render(db, px.PRINT_CATEGORY, Object.assign({reprint_text: ''}, d), {copies: px.copies(d.set_text)});
        assert.equal((r2.buffer.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length, 3);
        assert.match(r1.sha256, /^[0-9a-f]{64}$/);
        // YCBS-03 gói A, tiêu chí 1: chỉ họ phông Tinos, đã nhúng (không còn Liberation / DejaVu).
        assert.deepEqual(fontsOf(r1.buffer).filter(f => !/^Tinos/.test(f)), []);
        assert.deepEqual(fontsOf(r2.buffer).filter(f => !/^Tinos/.test(f)), []);
        assert.ok(fontsOf(r2.buffer).includes('Tinos-Regular') && fontsOf(r2.buffer).includes('Tinos-Bold'));
    });

    it('should fit 15 item lines on one A4 landscape page per copy, and page with a repeated table header beyond', {timeout: 180000}, async () => {
        const db = fakeDb({[px.PRINT_CATEGORY]: row(tplPx)});
        const many = n => Array.from({length: n}, (_, i) => Object.assign({}, lines[0], {product_code: `SP${i + 1}`,
            product_name: `Mặt hàng thử số ${i + 1}`}));
        const render = async n => {
            const d = px.buildPx({req, lines: many(n), hub: {}, printedBy: 'x', at: AT, set: {i: 1, n: 1}});
            return pagesOf((await print.render(db, px.PRINT_CATEGORY, Object.assign({reprint_text: ''}, d), {copies: px.copies(d.set_text)})).buffer);
        };
        assert.equal(await render(15), 3, '15 dòng: 1 trang mỗi liên');
        assert.equal(await render(40), 6, '40 dòng: 2 trang mỗi liên');
        const Cell = require('aspose.cells.node');
        const ws = new Cell.Workbook(tplPx.FILE).getWorksheets().get(0);
        const cells = ws.getCells();
        const ps = ws.getPageSetup();
        assert.equal(ps.getPrintTitleRows(), `$${tplPx.HEADER_ROW}:$${tplPx.HEADER_ROW}`, 'lặp hàng tiêu đề bảng');
        // Góp ý 01/12/2026 mục 1: A4 ngang, vừa đúng 1 trang ngang (bảng và đầu phiếu dùng hết chiều ngang trừ lề).
        assert.equal(ps.getOrientation(), Cell.PageOrientationType.Landscape);
        assert.equal(ps.getFitToPagesWide(), 1);
        const at = (key, row) => `${tplPx.col(tplPx.TABLE.find(t => t[0] === key)[2])}${row}`;
        const headers = tplPx.TABLE.map(([key]) => cells.get(at(key, tplPx.HEADER_ROW)).getStringValue());
        assert.deepEqual(headers, tplPx.TABLE.map(t => t[1]));
        assert.ok(!headers.includes('Mã vụ việc'), 'đã bỏ cột Mã vụ việc');
        for (const key of ['price_cell', 'amount_cell']){
            const st = cells.get(at(key, tplPx.ITEMS_ROW)).getStyle();
            assert.equal(st.getCustom(), tplPx.VND_FORMAT, key);
            assert.equal(st.getHorizontalAlignment(), Cell.TextAlignmentType.Right, `${key} căn phải`);
        }
        // Mục 2: dòng hàng cao cố định; mọi đường kẻ của bảng cùng một độ đậm (Thin).
        assert.equal(cells.getRowHeight(tplPx.ITEMS_ROW - 1), tplPx.ITEM_HEIGHT);
        const kinds = new Set();
        for (const r of [tplPx.HEADER_ROW, tplPx.ITEMS_ROW, tplPx.TOTAL_ROW]){
            for (let c = 0; c < tplPx.GRID; c++){
                const b = cells.get(r - 1, c).getStyle().getBorders();
                for (const t of [Cell.BorderType.TopBorder, Cell.BorderType.BottomBorder, Cell.BorderType.LeftBorder, Cell.BorderType.RightBorder]){
                    const ls = b.get(t).getLineStyle();
                    if (ls !== Cell.CellBorderType.None) kinds.add(ls);
                }
            }
        }
        assert.deepEqual([...kinds], [Cell.CellBorderType.Thin]);
        // Mục 3: năm cột chữ ký cùng độ rộng, chức danh và "(Ký, ghi rõ họ tên)" căn giữa cùng một vùng gộp.
        const signRow = tplPx.SIGN.map((t, k) => {
            const c = cells.get(18, k * tplPx.SIGN_SPAN);
            const sub = cells.get(19, k * tplPx.SIGN_SPAN);
            assert.equal(c.getStringValue(), t);
            assert.equal(sub.getStringValue(), '(Ký, ghi rõ họ tên)');
            assert.equal(c.getStyle().getHorizontalAlignment(), Cell.TextAlignmentType.Center);
            assert.equal(sub.getStyle().getHorizontalAlignment(), Cell.TextAlignmentType.Center);
            return [c.getMergedRange().getColumnCount(), sub.getMergedRange().getColumnCount()];
        });
        assert.deepEqual(signRow, tplPx.SIGN.map(() => [tplPx.SIGN_SPAN, tplPx.SIGN_SPAN]));
    });
});

describe('Giữ khối chữ ký cùng trang — tuỳ chọn keep_footer của bộ in (quyết định 01/12/2026)', () => {
    // Chỉ chạy được trên Linux x64 (Aspose) có phông Tinos — vùng chứa dựng từ Dockerfile.
    const pxRow = readOptions => ({[px.PRINT_CATEGORY]: {template: tplPx.FILE, sheet: 0, definition: JSON.stringify(tplPx.DEFINITION),
        read_options: JSON.stringify(readOptions)}});
    const fakeDb = rows => ({pool: {query: async (sql, p) => ({rows: [rows[p[0]]]})}, app: {}});
    const many = n => Array.from({length: n}, (_, i) => Object.assign({}, lines[0], {product_code: `SP${i + 1}`,
        product_name: `Mặt hàng thử số ${i + 1}`}));
    const pagesOf = buf => (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    /** In thật bằng bộ in của lõi: PDF (số trang) và Excel (vùng trang Aspose tính — chính là vùng dùng khi xuất PDF), mỗi liên. */
    async function printBoth(n, readOptions){
        const db = fakeDb(pxRow(readOptions));
        const d = Object.assign({reprint_text: ''}, px.buildPx({req, lines: many(n), hub: {}, printedBy: 'Người Lập Thử', at: AT, set: {i: 1, n: 1}}));
        const pdf = await print.render(db, px.PRINT_CATEGORY, d, {copies: px.copies('')});
        const xls = await print.render(db, px.PRINT_CATEGORY, d, {copies: px.copies(''), format: 'excel'});
        const Cell = require('aspose.cells.node');
        const os = require('os');
        const fs = require('fs');
        const file = require('path').join(fs.mkdtempSync(require('path').join(os.tmpdir(), 'kv-kf-')), 'p.xlsx');
        fs.writeFileSync(file, xls.buffer);
        const sheets = new Cell.Workbook(file).getWorksheets();
        const copies = [];
        for (let i = 0; i < sheets.getCount(); i++){
            const ws = sheets.get(i);
            copies.push({manual: ws.getHorizontalPageBreaks().getCount(), footer: ws.getPageSetup().getFooter(1),
                pages: ws.getPrintingPageBreaks(new Cell.ImageOrPrintOptions()).map(a => [a.startRow, a.endRow])});
        }
        return {pdfPages: pagesOf(pdf.buffer), copies};
    }
    // Hàng (0..) sau khi chèn n dòng hàng: dòng hàng đầu, dòng tổng, đầu khối cuối phiếu ("Số tiền bằng chữ"), tên người lập.
    const rowsFor = n => ({first: tplPx.ITEMS_ROW - 1, total: tplPx.TOTAL_ROW - 1 + n - 1, words: 16 - 1 + n - 1,
        last: tplPx.FOOTER_LAST_ROW - 1 + n - 1});
    const pageOf = (pages, r) => pages.findIndex(([a, b]) => r >= a && r <= b);

    it('should keep the footer with the total row and at least 3 last item lines for 16, 17, 20, 33 and 40 lines', {timeout: 600000}, async () => {
        const seen = {};
        for (const n of [16, 17, 20, 33, 40]){
            const r = await printBoth(n, tplPx.READ_OPTIONS);
            const R = rowsFor(n);
            assert.equal(r.copies.length, 3, `${n} dòng: 3 liên`);
            for (const c of r.copies){
                const p = pageOf(c.pages, R.words);
                assert.ok(p >= 0, `${n} dòng: có khối cuối phiếu`);
                assert.equal(pageOf(c.pages, R.last), p, `${n} dòng: tên người lập cùng trang với "Số tiền bằng chữ"`);
                assert.equal(pageOf(c.pages, R.total), p, `${n} dòng: dòng Tổng cùng trang với khối cuối phiếu`);
                const linesOnPage = Math.min(R.total - 1, c.pages[p][1]) - Math.max(R.first, c.pages[p][0]) + 1;
                assert.ok(linesOnPage >= 3, `${n} dòng: trang cuối có ${linesOnPage} dòng hàng (cần ≥ 3)`);
                // copy_page_total: &N trong chân trang = số trang của liên.
                assert.equal(c.footer, tplPx.FOOTER.replace('&N', String(c.pages.length)), `${n} dòng: chân trang`);
            }
            assert.equal(r.pdfPages, r.copies.reduce((s, c) => s + c.pages.length, 0), `${n} dòng: số trang PDF khớp vùng trang`);
            seen[n] = [r.pdfPages, r.copies[0].manual];
        }
        // Từ 16 dòng (chân trang chiếm lề dưới — góp ý lần 3) sang trang 2; ngắt tay đặt trước 3 dòng hàng cuối.
        assert.deepEqual(seen[16], [6, 1]);
        assert.deepEqual(seen[17], [6, 1]);
    });

    it('should leave a template without keep_footer exactly as before (no manual break; 17 lines: the footer block is split)', {timeout: 300000}, async () => {
        const r = await printBoth(17, {});
        const R = rowsFor(17);
        for (const c of r.copies){
            assert.equal(c.manual, 0);
            assert.equal(c.footer, tplPx.FOOTER, 'không bật copy_page_total: chân trang giữ nguyên &N');
            const lastPage = c.pages[c.pages.length - 1];
            assert.ok(lastPage[0] > R.words && lastPage[1] === R.last, `hành vi cũ: trang cuối chỉ còn phần dưới khối chữ ký ${lastPage}`);
        }
        assert.equal(r.pdfPages, 6);
        // Tờ khai (không khai tuỳ chọn) in như trước: 2 liên, 2 trang.
        const db = fakeDb({[tokhai.PRINT_CATEGORY]: {template: tplTk.FILE, sheet: 0, definition: JSON.stringify(tplTk.DEFINITION), read_options: '{}'}});
        const tk = tokhai.buildToKhai({req: {code: 'KV1-1'}, lines: LINES, parties: PARTIES, no: 'TK-KV1-1', at: AT});
        const r1 = await print.render(db, tokhai.PRINT_CATEGORY, tokhai.printData({id: 'x', no: tk.no, data: tk}, 1), {copies: tokhai.copies()});
        assert.equal(pagesOf(r1.buffer), 2);
    });
});

describe('Ghi mẫu in mặc định khi cài đặt (ensureTemplate) — read_options', () => {
    const ensureTemplate = require('../index').ensureTemplate;
    const fake = rows => {
        const calls = {writes: [], updates: [], warns: 0};
        const db = {
            getModel: name => (name === 'res.enum' ? {categories: {PRINTABLE: 'printable'}, write: async () => {}}
                : {write: async v => { calls.writes.push(v); }}),
            pool: {query: async (sql, p) => (/^SELECT/.test(sql) ? {rows} : (calls.updates.push(p), {rowCount: 1}))},
            app: {logger: {info(){}, warn(){ calls.warns++; }}},
        };
        return {db, calls};
    };
    const file = require('path').relative(process.cwd(), tplPx.FILE);
    const args = {category: px.PRINT_CATEGORY, name: 'n', description: 'd', tpl: tplPx};

    it('should create the PX template with keep_footer, sync it on the default template, and leave user templates alone', async () => {
        let f = fake([]);
        await ensureTemplate(f.db, args);
        assert.deepEqual(JSON.parse(f.calls.writes[0].read_options), tplPx.READ_OPTIONS);
        // Mẫu mặc định cũ (read_options rỗng, ánh xạ ô đã đúng): cập nhật read_options.
        f = fake([{id: 1, template: file, definition: tplPx.DEFINITION, read_options: {}}]);
        await ensureTemplate(f.db, args);
        assert.equal(f.calls.updates.length, 1);
        assert.deepEqual(JSON.parse(f.calls.updates[0][3]), tplPx.READ_OPTIONS);
        // Đã đồng bộ: không ghi gì.
        f = fake([{id: 1, template: file, definition: tplPx.DEFINITION, read_options: tplPx.READ_OPTIONS}]);
        await ensureTemplate(f.db, args);
        assert.equal(f.calls.updates.length, 0);
        // Mẫu người dùng tự tải lên, cùng ánh xạ ô: không ghi, không cảnh báo.
        f = fake([{id: 1, template: 'assets/print-templates/px-rieng.xlsx', definition: tplPx.DEFINITION, read_options: {}}]);
        await ensureTemplate(f.db, args);
        assert.deepEqual([f.calls.updates.length, f.calls.warns], [0, 0]);
    });
});

describe('Bố cục mẫu phiếu xuất kho (góp ý 01/12/2026) — không cần Aspose', () => {
    it('should cover the 40-column grid exactly once, the name column the widest, signature columns equal', () => {
        let next = 0;
        for (const [key, , start, span] of tplPx.TABLE){
            assert.equal(start, next, `${key} nối tiếp cột trước`);
            next = start + span;
        }
        assert.equal(next, tplPx.GRID, 'bảng phủ hết chiều ngang');
        const widest = tplPx.TABLE.reduce((a, b) => (b[3] > a[3] ? b : a));
        assert.equal(widest[0], 'name');
        assert.equal(tplPx.SIGN_SPAN * tplPx.SIGN.length, tplPx.GRID);
        assert.equal(tplPx.COPY_CELL, px.COPY_CELL);
        assert.deepEqual([tplPx.col(0), tplPx.col(25), tplPx.col(26), tplPx.col(39)], ['A', 'Z', 'AA', 'AN']);
        // Ô có thể chứa chuỗi toàn chữ số (số điện thoại, tổng) ghi nguyên văn.
        for (const v of ['receiver_phone', 'total_qty', 'total_weight', 'total_amount', 'header.tax_text']){
            assert.equal(tplPx.DEFINITION.find(d => d.value === v).format, '{}', v);
        }
    });

    it('should print tờ khai quantity / weight with a decimal comma, ≤ 3 decimals, no trailing zeros (mục 4)', () => {
        const tk = tokhai.buildToKhai({req: {code: 'KV1-1'}, at: AT, no: 'TK-1', parties: PARTIES, lines: [
            {product_code: 'A', product_name: 'a', unit: 'kg', qty: 12.5, weight: 26.25, lot: '1', expired_date: null},
            {product_code: 'B', product_name: 'b', unit: 'kg', qty: 3, weight: 0.1235, lot: '2', expired_date: null},
            {product_code: 'C', product_name: 'c', unit: 'kg', qty: 1200, weight: null, lot: '3', expired_date: null},
        ]});
        const d = tokhai.printData({id: 'x', no: 'TK-1', data: tk}, 1);
        // Số lượng có dấu chấm phân cách nghìn (góp ý mục 2); khối lượng không.
        assert.deepEqual(d.lines.map(l => [l.qty_text, l.qty_cell, l.weight_text, l.weight_cell]),
            [['12,5', '12,5', '26,25', '26,25'], ['3', 3, '0,124', '0,124'], ['1.200', 1200, '', '']]);
        assert.deepEqual([d.total_qty_text, d.total_weight_text], ['1.215,5', '26,374']);
        // Bản chụp giữ nguyên số (tờ khai đã cấp trước đây in lại cũng ra đúng định dạng).
        assert.equal(d.lines[0].qty, 12.5);
        for (const v of ['total_qty_text', 'total_weight_text']) assert.equal(tplTk.DEFINITION.find(x => x.value === v).format, '{}', v);
        const cols = Object.fromEntries(tplTk.DEFINITION.find(x => x.value === 'lines').cols.map(([c, k]) => [k, c]));
        assert.ok(cols.qty_cell && cols.weight_cell && !cols.qty && !cols.weight_kg, 'dòng hàng in qty_cell / weight_cell');
    });
});

describe('Số lượng có dấu chấm phân cách nghìn, chân trang mã phiếu · liên · trang (góp ý 01/12/2026, lần 3)', () => {
    it('should format quantities with a thousands dot and decimal comma; pass integers as numbers for the template format', () => {
        assert.deepEqual([1396, 1396.5, 26.25, 25, 999, 1000, 1234567, 0.1235, -1396.5].map(tokhai.vnQty),
            ['1.396', '1.396,5', '26,25', '25', '999', '1.000', '1.234.567', '0,124', '-1.396,5']);
        // Bộ in của lõi đổi chuỗi "1.396" (một dấu chấm) thành 1,396: số nguyên truyền dạng số, cột mẫu in mang INT_FORMAT.
        assert.deepEqual([1396, 25, 1396.5, 1234567890].map(tokhai.qtyCell), [1396, 25, '1.396,5', '1.234.567.890']);
        assert.equal(tplPx.QTY_FORMAT, tokhai.INT_FORMAT);
        assert.equal(tplPx.DEFINITION.find(x => x.value === 'lines').cols.find(([, k]) => k === 'qty_cell')[0], tplPx.col(tplPx.TABLE.find(t => t[0] === 'qty_cell')[2]));
        const d = px.buildPx({req, lines: [Object.assign({}, lines[0], {qty: 1396}), Object.assign({}, lines[0], {qty: 0.5})], hub: {}, at: AT, set: {i: 1, n: 1},
            packs_enabled: true});
        assert.deepEqual([d.lines[0].qty, d.lines[0].qty_cell, d.total_qty], ['1.396', 1396, '1.396,5']);
        assert.equal(d.lines[0].packs, '2,08', 'YCBS-03 Gói C bật: số kiện là số Lilog gửi, không tính lại theo số lượng');
        const off = px.buildPx({req, lines: [Object.assign({}, lines[0], {qty: 1396})], hub: {}, at: AT, set: {i: 1, n: 1}});
        assert.equal(off.lines[0].packs, '116 thùng + 4 chai', 'tắt: như bản đang chạy');
    });

    it('should name each copy "<code> · Liên n" (≤ 31 chars, no forbidden chars) so the footer shows code · copy · page', () => {
        assert.deepEqual(px.copies('', 'OUT.2612.0017').map(c => c.name), ['OUT.2612.0017 · Liên 1', 'OUT.2612.0017 · Liên 2', 'OUT.2612.0017 · Liên 3']);
        assert.deepEqual(tokhai.copies('TK-KV1-261201-00001-A').map(c => c.name), ['TK-KV1-261201-00001-A · Liên 1', 'TK-KV1-261201-00001-A · Liên 2']);
        const long = tokhai.sheetName('OUT/2612:0017?[x]*-rất-dài-quá-mức-cho-phép', 2);
        assert.ok(long.length <= 31 && long.endsWith(' · Liên 2') && !/[:\\/?*[\]]/.test(long), long);
        assert.equal(tokhai.sheetName('', 1), 'Liên 1');
        for (const tpl of [tplPx, tplTk]){
            assert.equal(tpl.FOOTER, '&"Tinos,Regular"&9&A · Trang &P/&N');
            assert.equal(tpl.READ_OPTIONS.copy_page_total, true, 'bộ in thay &N bằng số trang của liên');
        }
        // Khối lượng cũng có dấu chấm phân cách nghìn (góp ý lần 4).
        const w = px.buildPx({req, lines: [Object.assign({}, lines[0], {weight: 1250.5}), Object.assign({}, lines[0], {weight: 1250})], hub: {}, at: AT, set: {i: 1, n: 1}});
        assert.deepEqual([w.lines[0].weight_kg, w.lines[0].weight_cell, w.lines[1].weight_cell, w.total_weight], ['1.250,5', '1.250,5', 1250, '2.500,5']);
    });

    it('should reprint a PX snapshot taken before YCBS-03 gói A with the new template cells', () => {
        // Bản chụp cũ (lib/px.js trước gói A): qty / weight_kg là số, price chuỗi, receiver_contact ghép, không có ô mới.
        const old = {no: 'OUT.2611.0001', header: {name: 'SN', tax_id: '2901234567'}, receiver_contact: 'Chị Lan · +84 911 222 333',
            lines: [{index: 1, code: 'SP1', name: 'Dầu', unit: 'chai', qty: 1396, packs: '116 thùng + 4 chai', weight_kg: 26.25, kind: 'Bán',
                price: '45.000', amount: '62.820.000', amount_value: 62820000, expired_date: '01/05/2027'}],
            total_qty: 1396, total_weight: 26.25, total_amount: '62.820.000'};
        const d = px.printData(old, 2);
        assert.deepEqual([d.lines[0].qty_cell, d.lines[0].price_cell, d.lines[0].amount_cell, d.lines[0].weight_kg], [1396, 45000, 62820000, '26,25']);
        assert.deepEqual([d.total_qty, d.total_weight, d.receiver_name, d.receiver_phone, d.header.tax_text, d.reprint_text],
            ['1.396', '26,25', 'Chị Lan', '0911222333', 'MST: 2901234567', 'BẢN IN LẠI LẦN 1']);
        // Bản chụp mới: printData cho cùng kết quả với buildPx.
        const n = px.buildPx({req, lines, hub: {}, at: AT, set: {i: 1, n: 1}});
        const r = px.printData(n, 1);
        assert.deepEqual([r.lines[0].qty_cell, r.lines[0].price_cell, r.lines[0].amount_cell, r.total_qty, r.receiver_phone],
            [n.lines[0].qty_cell, n.lines[0].price_cell, n.lines[0].amount_cell, n.total_qty, n.receiver_phone]);
        assert.equal(old.lines[0].qty, 1396, 'không đổi bản chụp');
    });

    it('should print real files with the footer on every copy, page numbers restarting per copy, and "1.396" in the quantity cell', {timeout: 300000}, async () => {
        // Chỉ chạy được trên Linux x64 (Aspose) — vùng chứa dựng từ Dockerfile. In ra Excel để đọc chữ hiển thị của ô và thiết lập trang.
        const Cell = require('aspose.cells.node');
        const fs = require('fs');
        const path = require('path');
        const row = (tpl, ro) => ({template: tpl.FILE, sheet: 0, definition: JSON.stringify(tpl.DEFINITION), read_options: JSON.stringify(ro || {})});
        const db = {pool: {query: async (sql, p) => ({rows: [{[px.PRINT_CATEGORY]: row(tplPx, tplPx.READ_OPTIONS), [tokhai.PRINT_CATEGORY]: row(tplTk, tplTk.READ_OPTIONS)}[p[0]]]})}, app: {}};
        const open = buf => {
            const f = path.join(fs.mkdtempSync(path.join(require('os').tmpdir(), 'kv-ft-')), 'x.xlsx');
            fs.writeFileSync(f, buf);
            return new Cell.Workbook(f).getWorksheets();
        };
        const pxLines = Array.from({length: 17}, (_, i) => Object.assign({}, lines[0], {product_code: `SP${i + 1}`, qty: i === 0 ? 1396 : i === 1 ? 1250.5 : 25,
            weight: i === 0 ? 1250.5 : i === 1 ? 1250 : 1}));
        const d = px.buildPx({req, lines: pxLines, hub: {}, at: AT, set: {i: 1, n: 1}});
        const sheets = open((await print.render(db, px.PRINT_CATEGORY, px.printData(d, 1), {copies: px.copies('', d.no), format: 'excel'})).buffer);
        assert.equal(sheets.getCount(), 3);
        const qtyCol = tplPx.col(tplPx.TABLE.find(t => t[0] === 'qty_cell')[2]);
        const wCol = tplPx.col(tplPx.TABLE.find(t => t[0] === 'weight_cell')[2]);
        for (let i = 0; i < 3; i++){
            const ws = sheets.get(i);
            const ps = ws.getPageSetup();
            assert.equal(ws.getName(), `OUT.2610.0077 · Liên ${i + 1}`);
            assert.equal(ps.getFooter(1), tplPx.FOOTER.replace('&N', '2'), 'Trang x/2 trong từng liên');
            assert.equal(ps.getFirstPageNumber(), 1, 'số trang đánh lại từ 1 mỗi liên');
            assert.equal(ps.isAutoFirstPageNumber(), false);
            assert.equal(ws.getCells().get(`${qtyCol}${tplPx.ITEMS_ROW}`).getStringValue(), '1.396');
            assert.equal(ws.getCells().get(`${qtyCol}${tplPx.ITEMS_ROW + 1}`).getStringValue(), '1.250,5');
            assert.equal(ws.getCells().get(`${qtyCol}${tplPx.ITEMS_ROW + 2}`).getStringValue(), '25');
            assert.equal(ws.getCells().get(`${qtyCol}${tplPx.TOTAL_ROW + 16}`).getStringValue(), '3.021,5');
            assert.deepEqual([0, 1, 2].map(k => ws.getCells().get(`${wCol}${tplPx.ITEMS_ROW + k}`).getStringValue()), ['1.250,5', '1.250', '1']);
            assert.equal(ws.getCells().get(`${wCol}${tplPx.TOTAL_ROW + 16}`).getStringValue(), '2.515,5');
            assert.equal(ws.getPrintingPageBreaks(new Cell.ImageOrPrintOptions()).length, 2, '17 dòng: 2 trang mỗi liên');
        }
        const tk = tokhai.buildToKhai({req: {code: 'KV1-1'}, at: AT, no: 'TK-KV1-1', parties: PARTIES,
            lines: [Object.assign({}, LINES[0], {qty: 1396, weight: 1465.8})]});
        const tks = open((await print.render(db, tokhai.PRINT_CATEGORY, tokhai.printData({id: 'x', no: tk.no, data: tk}, 1),
            {copies: tokhai.copies(tk.no), format: 'excel'})).buffer);
        for (let i = 0; i < 2; i++){
            const ws = tks.get(i);
            assert.equal(ws.getName(), `TK-KV1-1 · Liên ${i + 1}`);
            assert.equal(ws.getPageSetup().getFooter(1), tplTk.FOOTER.replace('&N', '1'));
            assert.equal(ws.getPageSetup().getFirstPageNumber(), 1);
            assert.equal(ws.getCells().get(`E${tplTk.ITEMS_ROW}`).getStringValue(), '1.396');
            assert.equal(ws.getCells().get(`E${tplTk.ITEMS_ROW + 1}`).getStringValue(), '1.396');
            assert.equal(ws.getCells().get(`F${tplTk.ITEMS_ROW}`).getStringValue(), '1.465,8');
        }
    });
});

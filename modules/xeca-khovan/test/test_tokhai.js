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
const lines = [{product_code: 'SP01', product_name: 'Dầu ăn', unit: 'chai', qty: 25, weight: 26.25, unit_price: 45000, pack_size: 12,
    expired_date: '2027-05-01'}];

describe('Phiếu xuất kho 03 liên mẫu PX (YCBS-01 §7.2)', () => {

    it('should compute packs "x thùng + y <đơn vị>", amounts, totals and amount in words', () => {
        const d = px.buildPx({req, lines, hub: {receiver_name: 'SAO NGHỆ'}, printedBy: 'Vận hành', at: AT, set: {i: 1, n: 2}});
        assert.equal(d.no, 'OUT.2610.0077');
        assert.equal(d.lines[0].packs, '2 thùng + 1 chai');
        assert.equal(d.lines[0].amount, '1.125.000');
        assert.equal(d.lines[0].kind, 'Bán');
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
    });
});

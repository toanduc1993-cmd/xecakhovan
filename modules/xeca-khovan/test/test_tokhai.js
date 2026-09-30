const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {buildToKhai, settingDefs, vnTime} = require('../lib/tokhai');
const tpl = require('../print-templates/to-khai');

const PARTIES = {
    sender: {name: 'Công ty BTCOM', address: 'Hà Nội', id_no: '0101234567', phone: '024 1234 5678'},
    receiver: {name: 'Kho Sao Nghệ', address: 'Nghi Lộc', id_no: '', phone: ''},
    carrier: {name: 'Nhà xe Sao Nghệ', address: 'Vinh', phone: '0912000111'},
    route: 'Bến Nước Ngầm → Kho Sao Nghệ',
};
const LINES = [
    {id: 'l1', product_code: 'DAUAN1012', product_name: 'Dầu ăn 1L', unit: 'Chai', qty: '11', weight: '11', lot: null},
    {id: 'l2', product_code: 'GAO25', product_name: 'Gạo 5kg', unit: 'Túi', qty: '20', weight: '100'},
    {id: 'l3', product_code: 'MUOI', product_name: 'Muối', unit: 'Gói', qty: '5', weight: null},
];

describe('Tờ khai gửi hàng hóa (Luật Đường bộ 2024 Điều 68)', () => {
    const tk = buildToKhai({req: {code: 'KV1-260930-00021'}, lines: LINES, parties: PARTIES, at: new Date('2026-09-30T03:15:00Z'),
        received: [{request_line: 'l1', qty: 10}, {request_line: 'l2', qty: 20}, {request_line: 'l3', qty: 0}],
        vehiclePlate: '37B-012.34', handedBy: 'Nguyễn Văn A', receivedBy: 'Trần Văn B'});

    it('should list goods by quantity actually received at b9, prorating weight, and skip lines not received', () => {
        assert.deepEqual(tk.lines.map(l => [l.code, l.qty, l.weight_kg]), [['DAUAN1012', 10, 10], ['GAO25', 20, 100]]);
        assert.equal(tk.total_qty, 30);
        assert.equal(tk.total_weight, 110);
    });

    it('should carry the legally required parties, number, Vietnam time and QR', () => {
        assert.equal(tk.no, 'TK-KV1-260930-00021');
        assert.equal(tk.issued_text, '30/09/2026 10:15');
        assert.equal(tk.sender.id_no, '0101234567');
        assert.equal(tk.vehicle_plate, '37B-012.34');
        assert.equal(tk.qrcode, 'xeca:kv=KV1-260930-00021');
        assert.equal(vnTime(new Date('2026-12-31T17:30:00Z')), '01/01/2027 00:30');
    });

    it('should expose editable settings for all parties with URD defaults (D11)', () => {
        const ids = settingDefs().map(s => s.id);
        for (const k of ['sender.name', 'sender.id_no', 'receiver.address', 'carrier.phone', 'route']){
            assert.ok(ids.includes(`xeca-khovan.tokhai.${k}`), k);
        }
        assert.equal(settingDefs().find(s => s.id === 'xeca-khovan.tokhai.sender.name')._value, 'Công ty BTCOM');
    });

    it('should keep ID / phone / plate cells verbatim (no leading-zero loss) in the default template', () => {
        for (const v of ['sender.id_no', 'receiver.id_no', 'sender.phone', 'vehicle_plate']){
            assert.equal(tpl.DEFINITION.find(d => d.value === v).format, '{}', v);
        }
    });

    it('should render the default template to PDF through the print worker', async () => {
        const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tokhai-')), 'tk.pdf');
        const code = await new Promise(resolve => {
            const w = cp.fork(path.join(__dirname, '../../../core/db/models/excel-worker.js'), {silent: true});
            w.on('exit', resolve);
            w.send({print_template: true, data: tk, filepath: out, opts: {format: 'pdf'},
                template: {template: tpl.FILE, sheet: 0, definition: JSON.parse(JSON.stringify(tpl.DEFINITION)), read_options: {}}});
        });
        assert.equal(code, 0);
        assert.ok(fs.statSync(out).size > 5000);
    });
});

/**
 * YCBS-03 Gói C — số kiện LẤY TỪ LILOG, XECA không tự tính (lib/packs.js; docs/xeca/spec/SPEC-ycbs03-goi-C-so-kien.md).
 * Đường thật: tệp mẫu do gói integ-XECA sinh (test/fixtures/goi-c/) -> kiểm dữ liệu nhận / ingest.handleStockShipped -> packs.view;
 * transition.packsStep (đúng hàm act() gọi) -> guard của máy trạng thái -> chứng từ.
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const packs = require('../lib/packs');
const sm = require('../lib/state-machine');
const {packsStep} = require('../lib/transition');
const ingest = require('../lib/ingest');
const px = require('../lib/px');
const tokhai = require('../lib/tokhai');
const {assertValid} = require('../lib/validators');

const DIR = path.join(__dirname, 'fixtures', 'goi-c');
const fixture = name => JSON.parse(fs.readFileSync(path.join(DIR, `${name}.json`), 'utf8'));
const NOW = new Date('2026-12-02T03:00:00.000Z');
const GOODS = [{url: '/attachments/thu/hang.jpg', kind: 'goods'}];
// Dòng yêu cầu chặng 1 sau báo xuất kho (lô 110: 20 chai 1,67 kiện; lô 125: 5 chai 0,42 kiện — đúng số Lilog tách, tổng 2,09).
const L1 = {id: 'l1', source_line_id: '126:110:2027-11-30', product_code: 'NUOC500', product_name: 'Nước suối 500ml', unit: 'CHAI', qty: 20, qty_box: 1.67};
const L2 = {id: 'l2', source_line_id: '126:125:2027-05-31', product_code: 'NUOC500', product_name: 'Nước suối 500ml', unit: 'CHAI', qty: 5, qty_box: 0.42};
const reqOf = (over = {}) => Object.assign({id: 'r1', code: 'KV1-THU-C1', leg: 1, status: sm.S.HN_ACCEPTED, shipped_report_no: 1,
    meta: {packs: {handover: 3, handover_source: 'lilog'}}, source_system: 'lilog-btcom', source_id: '901', version: 3}, over);

function packsDb({on = true, received = {}} = {}){
    return {query: async (sql, p = []) => {
        if (/FROM res_setting/.test(sql)) return {rows: on ? [{_value: 'true'}] : []};
        if (/meta->'packs'->>'received'/.test(sql)) return {rows: received[p[1]] == null ? [] : [{r: String(received[p[1]])}]};
        throw new Error(`câu SQL chưa giả lập: ${sql.slice(0, 60)}`);
    }};
}
/** Đúng trình tự act(): deps -> packsStep -> guard. */
async function act(action, req, input, {lines = [L1, L2], refQty = new Map(), on = true, received = {}, extra = {}} = {}){
    const deps = Object.assign({lines, ref_qty: refQty, now: NOW, actor: 'demo.vanhanh-doitac', docs: {tokhai: {status: 'issued', no: 'TK1'}},
        handover_code: '123456', geo: {}}, extra);
    const pk = await packsStep(packsDb({on, received}), {id: req.id, action, req, lines, deps, input});
    const g = sm.getAction(req.leg, action).guard(req, pk.input, deps, {}) || {};
    return {g, info: pk.info, input: pk.input};
}
const PH7 = GOODS.concat([{url: '/a/tk.jpg', kind: 'tokhai'}]);

describe('YCBS-03 Gói C — số kiện Lilog: lưu và hiển thị nguyên giá trị', () => {
    it('định dạng: tối đa hai chữ số thập phân, dấu phẩy thập phân, bỏ số 0 thừa', () => {
        assert.deepEqual([2.08, 3, 3.0, 1.5, 0.42, 1234.5, null, ''].map(packs.fmt), ['2,08', '3', '3', '1,5', '0,42', '1.234,5', '', '']);
    });

    it('chặng 1 tạo yêu cầu (tệp mẫu gói sinh): dữ liệu qua kiểm nhận; tổng = tổng các dòng; dòng Lilog chưa có số -> cảnh báo', () => {
        const lines = fixture('created_leg1_lines');
        assertValid('ingest', {event_type: 'transport_request.created', event_id: '00000000-0000-4000-8000-0000000000c3', timestamp: NOW.toISOString(),
            source: 'lilog-btcom', version: 'v1', payload: {source_id: '70', source_code: 'VD71', inventory_id: 36, inventory_code: 'CK36', leg: 1,
                owner_code: 'BTCOM', requested_date: '2026-12-03', pickup: {name: 'Kho tổng', address: 'Hà Nội'}, drop_point: {name: 'Kho Sao Nghệ', address: 'Nghi Lộc'},
                hub: {code: 'SN', name: 'Kho Nghi Lộc', partner: 'Sao Nghệ'}, lines}});
        const v = packs.view({meta: {}}, lines.map((l, i) => Object.assign({id: `x${i}`}, l)), [], true);
        assert.deepEqual([v.total, v.total_text, v.missing, v.missing_text], [5.08, '5,08', ['MUOI1'], 'Lilog chưa có số kiện']);
        assert.deepEqual(Object.values(v.lines), ['2,08', '3', '']);
    });

    it('chặng 2 (tệp mẫu gói sinh): hai lô của một dòng phiếu -> số kiện tính một lần (2,08 chứ không 4,16), dòng lô sau để trống', () => {
        const lines = fixture('created_leg2_lines').map((l, i) => Object.assign({id: `y${i}`}, l));
        const v = packs.view({meta: {}}, lines, [], true);
        assert.deepEqual([v.total_text, v.lines.y0, v.lines.y1], ['2,08', '2,08', '']);
        const d = px.buildPx({req: {code: 'KV2-THU', source_inv_code: 'OUT.1', meta: {}, drop_point: {}}, lines: lines.map(l => Object.assign({weight: 1, unit_price: 5000}, l)),
            hub: {}, printedBy: 'x', at: NOW, set: {i: 1, n: 1}, packs_enabled: true});
        assert.deepEqual([d.lines[0].packs, d.lines[1].packs, d.total_packs], ['2,08', '', '2,08'], 'bật: phiếu xuất kho in số Lilog, không "x thùng + y lẻ"');
    });

    it('báo xuất kho có tổng số kiện thực giao (tệp mẫu gói sinh) -> XECA ghi số kiện từng lô đúng như Lilog (1,67 + 0,42 = 2,09), phải nhận 3', async () => {
        const env = fixture('stock_shipped_handover_3');
        const st = {req: reqOf({shipped_report_no: 0, meta: {}}), lines: [{id: 'o1', source_line_id: '126', product_code: 'NUOC500', product_name: 'Nước suối 500ml',
            unit: 'CHAI', qty: 25, qty_box: 2.08}]};
        const client = {query: async (sql, p = []) => {
            const s = sql.replace(/\s+/g, ' ').trim();
            if (/^SELECT \* FROM kv_request WHERE source_system/.test(s)) return {rowCount: 1, rows: [st.req]};
            if (/^SELECT \* FROM kv_request_line WHERE request/.test(s) || /^SELECT id, source_line_id FROM kv_request_line/.test(s)) return {rows: st.lines.slice()};
            if (/^INSERT INTO kv_request_line/.test(s)){ st.lines.push({id: `n${st.lines.length}`, source_line_id: p[2], product_code: p[3], qty: p[6], lot: p[8], qty_box: p[14]}); return {rowCount: 1, rows: []}; }
            if (/^UPDATE kv_request_line SET product_code/.test(s)){ Object.assign(st.lines.find(l => l.id === p[0]), {qty: p[4], lot: p[6], qty_box: p[12]}); return {rowCount: 1, rows: []}; }
            if (/^DELETE FROM kv_request_line/.test(s)){ st.lines = st.lines.filter(l => !p[0].includes(l.id)); return {rowCount: 1, rows: []}; }
            if (/^UPDATE kv_request SET shipped_report_no/.test(s)){ Object.assign(st.req, {shipped_report_no: p[1], meta: JSON.parse(p[3])}); return {rowCount: 1, rows: []}; }
            if (/FROM kv_document/.test(s)) return {rows: []};
            if (/^INSERT INTO kv_checkpoint/.test(s)) return {rowCount: 1, rows: []};
            throw new Error(`câu SQL chưa giả lập: ${s.slice(0, 80)}`);
        }};
        await ingest.handleStockShipped(client, env, {username: 'demo.lilog'});
        const lines = st.lines.filter(l => Number(l.qty) > 0);
        assert.deepEqual(lines.map(l => [l.lot, Number(l.qty), l.qty_box]).sort(), [['110', 20, 1.67], ['125', 5, 0.42]]);
        assert.deepEqual([st.req.meta.packs.handover, st.req.meta.packs.handover_source], [3, 'lilog']);
        const v = packs.view(st.req, lines, [], true);
        assert.deepEqual([v.total_text, v.handover, v.expected], ['2,09', 3, 3]);
        const tk = tokhai.buildToKhai({req: st.req, lines, parties: {sender: {}, receiver: {}, carrier: {}}, no: 'TK1', at: NOW, packs: packs.summary(lines)});
        assert.equal(tokhai.printData({id: 'd', no: 'TK1', data: tk}, 1).total_packs_text, 'Số kiện: 2,09');
    });
});

describe('YCBS-03 Gói C — đếm khi bàn giao theo "Tổng số kiện thực giao" (packsStep -> máy trạng thái)', () => {
    const atB9 = (meta = {packs: {handover: 3}, handover: {code: '123456'}}) => reqOf({status: sm.S.AWAITING_HANDOVER, meta});
    const refB7 = new Map([['l1', 20], ['l2', 5]]);

    it('bước 7 khớp 3 kiện -> một thao tác, số từng dòng tự điền; lệch -> chỉ dẫn "Báo chênh lệch"', async () => {
        const ok = await act('pick_up', reqOf(), {packs_received: 3, photos: PH7});
        assert.deepEqual(ok.g.errors, []);
        assert.deepEqual(ok.input.lines, [{request_line: 'l1', qty: 20}, {request_line: 'l2', qty: 5}]);
        await assert.rejects(act('pick_up', reqOf(), {packs_received: 2, photos: PH7}),
            e => /Số kiện thực nhận 2 khác tổng số kiện thực giao 3 — bấm "Báo chênh lệch"/.test(e.details.join()));
    });

    it('tiêu chí 2: bước 9 nhập 3 -> một thao tác; nhập 2 -> lý do, ảnh, từng dòng, biên bản ghi số kiện', async () => {
        const ok = await act('receive_handover', atB9(), {packs_received: 3, handover_code: '123456', photos: GOODS}, {refQty: refB7, received: {pick_up: 3}});
        assert.deepEqual([ok.g.errors, ok.g.docs, ok.info.expected], [[], [], 3]);
        await assert.rejects(act('receive_handover', atB9(), {packs_received: 2, handover_code: '123456'}, {refQty: refB7, received: {pick_up: 3}}),
            e => /phải nhập lý do/.test(e.details.join()) && /ít nhất 1 ảnh/.test(e.details.join()) && /từng dòng/.test(e.details.join()));
        const diff = await act('receive_handover', atB9(), {packs_received: 2, handover_code: '123456', photos: GOODS, reason: 'Thiếu 1 kiện',
            lines: [{request_line: 'l1', qty: 20}, {request_line: 'l2', qty: 4, reason: 'Thiếu 1 chai'}]}, {refQty: refB7, received: {pick_up: 3}});
        assert.deepEqual([diff.g.errors, diff.g.docs, diff.info], [[], [{kind: 'bbcl', op: 'create', step: 9}], {mode: 'quick', expected: 3, received: 2, diff: true}]);
    });

    it('thủ kho không nhập tổng số kiện thực giao: không xác nhận nhanh — tài xế nhập từng dòng như hiện nay (số kiện chỉ ghi lại)', async () => {
        const req = reqOf({meta: {}});
        const r = await act('pick_up', req, {packs_received: 3, photos: PH7});
        assert.match(r.g.errors.join(' | '), /Thiếu số thực tế cho dòng NUOC500/);
        assert.deepEqual(r.info, {mode: 'quick', expected: null, received: 3, diff: false});
        const lines = await act('pick_up', req, {photos: PH7, lines: [{request_line: 'l1', qty: 20}, {request_line: 'l2', qty: 5}]});
        assert.deepEqual([lines.g.errors, lines.info], [[], null]);
        assert.equal(packs.view(req, [L1, L2], [], true).expected, null);
    });

    it('tiêu chí 3: bước 12 và 18 vẫn bắt nhập từng dòng dù khớp số kiện; số kiện được ghi', async () => {
        const b12 = await act('stock_in', reqOf({status: sm.S.AWAITING_STOCK_IN}), {packs_received: 3}, {refQty: refB7, received: {receive_handover: 3}});
        assert.match(b12.g.errors.join(' | '), /Thiếu số thực tế cho dòng NUOC500/);
        assert.deepEqual(b12.info, {mode: 'count', expected: 3, received: 3, diff: false});
        const b18 = await act('deliver', reqOf({leg: 2, status: sm.S.SHIPPED}), {packs_received: 3, confirm_by: 'Bưu điện'}, {refQty: refB7});
        assert.match(b18.g.errors.join(' | '), /Thiếu số thực tế cho dòng NUOC500/);
        assert.deepEqual([b18.info.expected, b18.info.received], [3, 3]);
    });

    it('chưa bật thiết lập: bỏ qua số kiện (ứng dụng 1.1.0 / máy chủ chưa bật như trước)', async () => {
        const {info, input} = await act('receive_handover', atB9(), {packs_received: 3, handover_code: '123456', photos: GOODS}, {refQty: refB7, on: false});
        assert.deepEqual([info, input.lines], [null, undefined]);
    });
});

describe('YCBS-03 Gói C — chặng 2: Vận hành đối tác nhập "Tổng số kiện thực giao" ở bước 17', () => {
    const req2 = (meta = {}) => reqOf({leg: 2, status: sm.S.ASSIGNED, meta});
    it('nhập 3 (ghi người nhập); để trống = bỏ; tài xế đã nhận phiếu thì không sửa; chưa bật thì từ chối', async () => {
        const ok = await act('set_packs', req2(), {handover_packs: 3});
        assert.deepEqual([ok.g.errors, ok.g.meta.packs.handover, ok.g.meta.packs.handover_by, ok.g.meta.packs.handover_source], [[], 3, 'demo.vanhanh-doitac', 'xeca']);
        const clear = await act('set_packs', req2(ok.g.meta), {handover_packs: null});
        assert.equal(clear.g.meta.packs.handover, undefined);
        assert.match((await act('set_packs', req2(), {handover_packs: 3}, {extra: {docs: {px: {status: 'received_by_driver'}}}})).g.errors.join(), /Tài xế đã nhận phiếu/);
        assert.match((await act('set_packs', req2(), {handover_packs: 3}, {on: false})).g.errors.join(), /Chưa bật số kiện/);
        assert.deepEqual(sm.getAction(2, 'set_packs').roles, [sm.ROLE.OPS3]);
        assert.ok(!sm.getAction(1, 'set_loose_packs'), 'bỏ nhập kiện gom lẻ');
        // Bước 18: phải nhận = tổng số kiện thực giao.
        const b18 = await act('deliver', reqOf({leg: 2, status: sm.S.SHIPPED, meta: ok.g.meta}), {packs_received: 2, confirm_by: 'Bưu điện'});
        assert.deepEqual([b18.info.expected, b18.info.received], [3, 2]);
    });
});

describe('YCBS-03 Gói C — tóm tắt cho ứng dụng (tệp mẫu chi tiết của ứng dụng)', () => {
    const APP = path.resolve(__dirname, '../../../../App-drive/test/fixtures/goi-c/detail_b9_packs.json');
    it('tệp mẫu chi tiết của ứng dụng khớp đúng hàm máy chủ (khi chạy cạnh mã ứng dụng)', {skip: !fs.existsSync(APP) && 'không có mã ứng dụng cạnh XECA'}, () => {
        const d = JSON.parse(fs.readFileSync(APP, 'utf8'));
        assert.deepEqual(d.packs, packs.view(d.request, d.lines, d.checkpoints, true));
        assert.deepEqual([d.packs.total_text, d.packs.lines.l1, d.packs.expected, d.packs.modes.receive_handover], ['2,09', '1,67', 3, 'quick']);
    });
});

describe('YCBS-03 Gói C — thiết lập cài được', () => {
    // Sự cố khi thử 01/12/2026: mô tả thiết lập quá 250 ký tự làm install() dừng giữa chừng (vai trò, mẫu in không cài).
    it('mọi thiết lập mô-đun có tên, mô tả dưới 200 ký tự (cột res_setting.description cho 250)', async () => {
        const written = [];
        const mod = require('../index');
        const db = {getModel: () => ({write: async s => { written.push(s); }}), pool: {query: async () => ({rows: [], rowCount: 0})},
            app: {logger: {info() {}, warn() {}, error() {}}}, hasModel: () => false};
        await mod.install(db).catch(() => {});
        assert.ok(written.some(s => s.id === packs.SETTING), 'có thiết lập số kiện');
        for (const s of written){
            // Cột cho 250 ký tự; giữ dưới 200 để còn khoảng dư khi sửa mô tả (giải thích dài đưa vào hướng dẫn sử dụng).
            assert.ok(String(s.description || '').length < 200, `${s.id}: mô tả ${String(s.description).length} ký tự (phải dưới 200)`);
            assert.ok(String(s.name || '').length <= 250, `${s.id}: tên quá dài`);
        }
    });
});

describe('YCBS-03 Gói C TẮT (xeca-khovan.packs.enabled = false) — in và màn hình như bản đang chạy (sửa 02/12/2026)', () => {
    const pxLines = [
        {id: 'a', product_code: 'NUOC500', product_name: 'Nước suối', unit: 'CHAI', qty: 25, pack_size: 12, qty_box: 2.08, weight: 12.5, unit_price: 5000},
        {id: 'b', product_code: 'GAO25', product_name: 'Gạo', unit: 'BAO', qty: 3, pack_size: 1, qty_box: 3, weight: 75, unit_price: 45000},
        {id: 'c', product_code: 'MUOI1', product_name: 'Muối', unit: 'GOI', qty: 2, pack_size: null, qty_box: null, weight: 2, unit_price: 3000},
        {id: 'd', product_code: 'DAU1L', product_name: 'Dầu', unit: 'CHAI', qty: 6, pack_size: 12, qty_box: 0.5, weight: 6, unit_price: 40000},
    ];
    const build = on => px.buildPx({req: {code: 'KV2-THU', source_inv_code: 'OUT.1', meta: {}, drop_point: {}}, lines: pxLines,
        hub: {}, printedBy: 'x', at: NOW, set: {i: 1, n: 1}, packs_enabled: on});

    it('phiếu xuất kho tắt: cột "Số kiện hàng" = "x thùng + y lẻ" theo quy cách, tổng = số thùng chẵn (số) — đúng như bản đang chạy', () => {
        const d = build(false);
        assert.deepEqual(d.lines.map(l => l.packs), ['2 thùng + 1 CHAI', '3 thùng', '', '6 CHAI']);
        assert.equal(d.total_packs, 5, 'tổng 2 + 3 + 0 thùng chẵn, kiểu số như bản đang chạy');
        assert.equal(typeof d.total_packs, 'number');
        assert.equal(px.packText(25, 12, 'CHAI'), '2 thùng + 1 CHAI');
        assert.equal(px.packText(1.5, 1, 'BAO'), '1 thùng + 0,5 BAO');
    });

    it('phiếu xuất kho bật: số kiện Lilog; số nguyên ghi bằng số (bộ in không đọc "1.234" thành 1,234), số lẻ ghi chữ "2,08"', () => {
        const d = build(true);
        assert.deepEqual(d.lines.map(l => l.packs), ['2,08', 3, '', '0,5']);
        assert.equal(d.total_packs, '', 'một dòng Lilog chưa có số kiện -> tổng trống');
        const big = px.buildPx({req: {code: 'K', meta: {}, drop_point: {}}, lines: [Object.assign({}, pxLines[1], {qty: 1234, qty_box: 1234})],
            hub: {}, printedBy: 'x', at: NOW, set: {i: 1, n: 1}, packs_enabled: true});
        assert.deepEqual([big.lines[0].packs, big.total_packs], [1234, 1234]);
        assert.equal(px.packsCell(2.083), '2,08');
    });

    it('mẫu phiếu xuất kho: ô tổng số kiện không định dạng "{}" (như bản đang chạy — tắt in số, không in chữ)', () => {
        const tpl = require('../print-templates/phieu-xuat-kho');
        const def = tpl.DEFINITION.find(x => x.value === 'total_packs');
        assert.equal(def.format, undefined);
    });

    it('tờ khai tắt: không có tổng số kiện, ô "Số kiện" trống', () => {
        const tk = tokhai.buildToKhai({req: {code: 'KV1-THU', meta: {}}, lines: pxLines, parties: {sender: {}, receiver: {}, carrier: {}}, no: 'TK1', at: NOW, packs: null});
        assert.equal('total_packs' in tk, false);
        assert.equal(tokhai.printData({id: 'd', no: 'TK1', data: tk}, 1).total_packs_text, '');
    });

    it('tắt: không có nút "Tổng số kiện thực giao" (set_packs); bật: có', () => {
        const acts = ['assign_trip', 'set_packs', 'print_px'];
        assert.deepEqual(packs.visibleActions(acts, false), ['assign_trip', 'print_px']);
        assert.deepEqual(packs.visibleActions(acts, true), acts);
    });

    it('chi tiết yêu cầu (đường thật trong model) dùng bộ lọc nút theo thiết lập', () => {
        const src = require('fs').readFileSync(require('path').join(__dirname, '../models/kv.request.js'), 'utf8');
        assert.match(src, /actions = packs\.visibleActions\(sm\.availableActions\(req, null, permOk\), packsOn\)/);
    });
});

/**
 * YCBS-03 đợt 3, Phần 2, việc 12 (C4): gói integ-XECA 2.2.0 tính số kiện từ quy cách khi Lilog để trống và gửi qty_box_source "package".
 * Tệp mẫu do gói sinh: test/fixtures/dot3-goi-tinh/ (gói: test/test_packs_packaging.js). Đặc tả: SPEC-ycbs03-dot3-phan-2-viec-lilog-ve-goi.md mục 3.
 */
describe('Đợt 3 việc 12 — số kiện "gói tính" (tệp mẫu gói sinh)', () => {
    const GT = path.join(__dirname, 'fixtures', 'dot3-goi-tinh');
    const gt = name => JSON.parse(fs.readFileSync(path.join(GT, `${name}.json`), 'utf8'));
    const createdEnv = lines => ({event_type: 'transport_request.created', event_id: '00000000-0000-4000-8000-0000000000d2', timestamp: NOW.toISOString(),
        source: 'lilog-btcom', version: 'v1', payload: {source_id: '70', source_code: 'VD71', inventory_id: 36, inventory_code: 'CK36', leg: 1,
            owner_code: 'BTCOM', requested_date: '2026-12-05', pickup: {name: 'Kho tổng', address: 'Hà Nội'}, drop_point: {name: 'Kho Sao Nghệ', address: 'Nghi Lộc'},
            hub: {code: 'SN', name: 'Kho Nghi Lộc', partner: 'Sao Nghệ'}, lines}});

    it('dữ liệu tạo yêu cầu có qty_box_source qua kiểm nhận; giá trị lạ bị từ chối; lưu "package" chỉ cho dòng gói tính', async () => {
        const lines = gt('created_leg1_goi_tinh');
        assertValid('ingest', createdEnv(lines));
        assert.throws(() => assertValid('ingest', createdEnv([Object.assign({}, lines[0], {qty_box_source: 'tu-dat'})])));
        const saved = [];
        const client = {query: async (sql, p) => { if (/^\s*INSERT INTO kv_request_line/.test(sql)) saved.push([p[3], p[14], p[16]]); return {rowCount: 1, rows: []}; }};
        await ingest._insertLines(client, 'r1', lines);
        assert.deepEqual(saved, [['NUOC500', 2.08, 'package'], ['DAU1L', 3, null], ['MUOI1', null, null]]);
    });

    it('màn hình: dòng gói tính có dấu "(gói tính)", tổng "có số gói tính"; dữ liệu cũ (không có trường) như trước', () => {
        const lines = gt('created_leg1_goi_tinh').map((l, i) => Object.assign({id: `g${i}`}, l));
        const v = packs.view({meta: {}}, lines, [], true);
        assert.deepEqual([v.total_text, v.estimated, v.total_estimated, v.missing], ['5,08', {g0: true}, true, ['MUOI1']]);
        const old = packs.view({meta: {}}, fixture('created_leg1_lines').map((l, i) => Object.assign({id: `x${i}`}, l)), [], true);
        assert.deepEqual([old.estimated, old.total_estimated], [{}, false]);
        const pug = fs.readFileSync(path.join(__dirname, '..', 'views', 'request.pug'), 'utf8');
        assert.match(pug, /\{\{packs\.lines\[l\.id\]\}\}\{\{packs\.estimated && packs\.estimated\[l\.id\] \? ' \(gói tính\)' : ''\}\}/);
        assert.match(pug, /\{\{packs\.total_text\}\}\{\{packs\.total_estimated \? ' \(có số gói tính\)' : ''\}\}/);
    });

    it('báo xuất kho (tệp mẫu gói sinh): lô nhập lại một phần có số gói tính -> XECA lưu số và dấu', async () => {
        const env = gt('stock_shipped_goi_tinh');
        assertValid('ingest', env);
        const st = {req: reqOf({source_id: '64', shipped_report_no: 1, meta: {}}), lines: [{id: 'o1', source_line_id: '201', product_code: 'BIA330',
            product_name: 'Bia lon 330ml', unit: 'LON', qty: 72, qty_box: 3}]};
        st.req.meta.order_lines = [{source_line_id: '201', product_code: 'BIA330', product_name: 'Bia lon 330ml', unit: 'LON', qty: 72, unit_weight: 0.36}];
        const client = {query: async (sql, p = []) => {
            const s = sql.replace(/\s+/g, ' ').trim();
            if (/^SELECT \* FROM kv_request WHERE source_system/.test(s)) return {rowCount: 1, rows: [st.req]};
            if (/^SELECT \* FROM kv_request_line WHERE request/.test(s) || /^SELECT id, source_line_id FROM kv_request_line/.test(s)) return {rows: st.lines.slice()};
            if (/^INSERT INTO kv_request_line/.test(s)){ st.lines.push({id: `n${st.lines.length}`, source_line_id: p[2], product_code: p[3], qty: p[6], lot: p[8], qty_box: p[14], qty_box_source: p[16]}); return {rowCount: 1, rows: []}; }
            if (/^UPDATE kv_request_line SET product_code/.test(s)){ Object.assign(st.lines.find(l => l.id === p[0]), {qty: p[4], lot: p[6], qty_box: p[12], qty_box_source: p[14]}); return {rowCount: 1, rows: []}; }
            if (/^DELETE FROM kv_request_line/.test(s)){ st.lines = st.lines.filter(l => !p[0].includes(l.id)); return {rowCount: 1, rows: []}; }
            if (/^UPDATE kv_request SET shipped_report_no/.test(s)){ Object.assign(st.req, {shipped_report_no: p[1], meta: JSON.parse(p[3])}); return {rowCount: 1, rows: []}; }
            if (/FROM kv_document/.test(s)) return {rows: []};
            if (/^INSERT INTO kv_checkpoint/.test(s)) return {rowCount: 1, rows: []};
            throw new Error(`câu SQL chưa giả lập: ${s.slice(0, 80)}`);
        }};
        await ingest.handleStockShipped(client, env, {username: 'demo.lilog'});
        const lines = st.lines.filter(l => Number(l.qty) > 0);
        assert.deepEqual(lines.map(l => [l.lot, Number(l.qty), l.qty_box, l.qty_box_source]), [['65', 48, 2, 'package']]);
        assert.deepEqual(packs.view(st.req, lines, [], true).estimated, {[lines[0].id]: true});
    });
});

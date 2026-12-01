/**
 * YCBS-03 Gói C — số kiện (lib/packs.js, docs/xeca/spec/SPEC-ycbs03-goi-C-so-kien.md).
 * Đường thật: transition.packsStep (đúng hàm act() gọi) -> guard của máy trạng thái -> chứng từ; báo xuất kho của Lilog (tệp mẫu do
 * gói integ-XECA sinh, test/fixtures/goi-c/) -> ingest.handleStockShipped -> packs.view.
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

const DIR = path.join(__dirname, 'fixtures', 'goi-c');
const CASES = require('./fixtures/goi-c/packs-cases.json');
const fixture = name => JSON.parse(fs.readFileSync(path.join(DIR, `${name}.json`), 'utf8'));
const NOW = new Date('2026-12-02T03:00:00.000Z');
const GOODS = [{url: '/attachments/thu/hang.jpg', kind: 'goods'}];
const LINE = {id: 'l1', source_line_id: '501:L25:2027-12-31', product_code: 'NUOC500', product_name: 'Nước suối 500ml', unit: 'chai',
    qty: 25, pack_size: 12, lot: 'L25', expired_date: '2027-12-31'};
const reqOf = (over = {}) => Object.assign({id: 'r1', code: 'KV1-THU-C1', leg: 1, status: sm.S.HN_ACCEPTED, shipped_report_no: 1, meta: {},
    source_system: 'lilog-btcom', source_id: '901', version: 3}, over);

/** Cơ sở dữ liệu giả cho packsStep: thiết lập số kiện và số thực nhận đã ghi ở bước tham chiếu. */
function packsDb({on = true, received = {}} = {}){
    return {query: async (sql, p = []) => {
        if (/FROM res_setting/.test(sql)) return {rows: on ? [{_value: 'true'}] : []};
        if (/meta->'packs'->>'received'/.test(sql)) return {rows: received[p[1]] == null ? [] : [{r: String(received[p[1]])}]};
        throw new Error(`câu SQL chưa giả lập: ${sql.slice(0, 60)}`);
    }};
}
/** Đúng trình tự act(): deps -> packsStep -> guard. */
async function act(action, req, input, {lines = [LINE], refQty = new Map(), on = true, received = {}, extra = {}} = {}){
    const deps = Object.assign({lines, ref_qty: refQty, now: NOW, actor: 'demo.taixe-doitac', docs: {tokhai: {status: 'handed_over', no: 'TK1'}},
        handover_code: '123456', geo: {}}, extra);
    const pk = await packsStep(packsDb({on, received}), {id: req.id, action, req, lines, deps, input});
    const g = sm.getAction(req.leg, action).guard(req, pk.input, deps, {}) || {};
    return {g, info: pk.info, input: pk.input, deps};
}

describe('YCBS-03 Gói C — hàm tính số kiện dùng chung (tệp ca mẫu hai kho)', () => {
    it('tiêu chí 1: 25 chai, 12 chai một thùng -> "2 thùng + 1 chai"; thêm 1 kiện gom lẻ -> 3 kiện; mọi ca mẫu khớp', () => {
        for (const c of CASES.text) assert.equal(packs.packText(c.qty, c.pack_size, c.unit), c.expect, JSON.stringify(c));
        for (const c of CASES.summary) assert.deepEqual(packs.summary(c.lines, c.opts), c.expect, c.name);
    });

    it('phiếu xuất kho và tờ khai dùng đúng hàm này (dòng "2 thùng + 1 chai", tổng 3 kiện)', () => {
        const req = {code: 'KV2-THU-C1', source_inv_code: 'OUT.C1', meta: {packs: {loose: 1}}, drop_point: {}};
        const line2 = Object.assign({}, LINE, {weight: 12.5, unit_price: 5000});
        const d = px.buildPx({req, lines: [line2], hub: {}, printedBy: 'x', at: NOW, set: {i: 1, n: 1}});
        assert.equal(d.lines[0].packs, '2 thùng + 1 chai');
        assert.equal(d.total_packs, 3);
        const tk = tokhai.buildToKhai({req, lines: [line2], parties: {sender: {}, receiver: {}, carrier: {}}, no: 'TK1', at: NOW,
            packs: packs.summary([line2], {loose: 1})});
        assert.equal(tk.total_packs, 3);
        assert.equal(tokhai.printData({id: 'd', no: 'TK1', data: tk}, 1).total_packs_text, 'Số kiện: 3');
        const off = tokhai.buildToKhai({req, lines: [line2], parties: {sender: {}, receiver: {}, carrier: {}}, no: 'TK1', at: NOW});
        assert.equal(tokhai.printData({id: 'd', no: 'TK1', data: off}, 1).total_packs_text, '', 'chưa bật số kiện: ô trống');
    });
});

describe('YCBS-03 Gói C — đường thật: báo xuất kho của Lilog có kiện gom lẻ -> XECA', () => {
    function fakeIngestDb(req, lines){
        const st = {req: Object.assign({}, req), lines: lines.map(l => Object.assign({}, l)), checkpoints: []};
        return {st, client: {query: async (sql, p = []) => {
            const s = sql.replace(/\s+/g, ' ').trim();
            if (/^SELECT \* FROM kv_request WHERE source_system/.test(s)) return {rowCount: 1, rows: [st.req]};
            if (/^SELECT \* FROM kv_request_line WHERE request/.test(s) || /^SELECT id, source_line_id FROM kv_request_line/.test(s)) return {rows: st.lines};
            // Ghi đúng số và quy cách hàm nhận gửi xuống (tham số $12 = pack_size) — bắt lỗi mất quy cách khi tách dòng theo lô.
            if (/^UPDATE kv_request_line SET product_code/.test(s)){ Object.assign(st.lines.find(l => l.id === p[0]), {qty: p[4], pack_size: p[11]}); return {rowCount: 1, rows: []}; }
            if (/^INSERT INTO kv_request_line/.test(s)) return {rowCount: 1, rows: []};
            if (/^DELETE FROM kv_request_line/.test(s)) return {rowCount: 0, rows: []};
            if (/^UPDATE kv_request SET shipped_report_no/.test(s)){ Object.assign(st.req, {shipped_report_no: p[1], meta: JSON.parse(p[3])}); return {rowCount: 1, rows: []}; }
            if (/FROM kv_document/.test(s)) return {rows: []};
            if (/^INSERT INTO kv_checkpoint/.test(s)){ st.checkpoints.push({action: p[3]}); return {rowCount: 1, rows: []}; }
            throw new Error(`câu SQL chưa giả lập: ${s.slice(0, 80)}`);
        }}};
    }

    it('tiêu chí 1: thủ kho nhập 1 kiện gom lẻ khi "Xuất kho XECA" -> XECA ghi, phải nhận 3 kiện; báo lần sau không kèm số thì giữ', async () => {
        const env = fixture('stock_shipped_loose_1');
        assert.equal(env.payload.loose_packs, 1, 'tệp mẫu do gói sinh có loose_packs');
        // Trước lần báo đầu, dòng yêu cầu mang mã dòng đơn gốc (501); báo xuất kho tách theo lô.
        const {st, client} = fakeIngestDb(reqOf({shipped_report_no: 0, status: sm.S.HN_ACCEPTED}), [Object.assign({}, LINE, {source_line_id: '501'})]);
        await ingest.handleStockShipped(client, env, {username: 'demo.lilog'});
        assert.equal(st.req.meta.packs.loose, 1);
        assert.equal(st.req.meta.packs.loose_source, 'lilog');
        assert.equal(st.lines[0].pack_size, 12, 'sửa lỗi có sẵn: dòng tách theo lô giữ quy cách (trước đây bị ghi rỗng)');
        const v = packs.view(st.req, st.lines, [], true);
        assert.equal(v.lines[LINE.id], '2 thùng + 1 chai');
        assert.deepEqual([v.boxes, v.loose, v.expected, v.text], [2, 1, 3, '3 kiện (2 thùng + 1 kiện gom lẻ)']);
        // Báo lần 2 (sau báo thiếu) từ gói cũ không có loose_packs: giữ số đang có.
        const env2 = JSON.parse(JSON.stringify(env));
        env2.event_id = '00000000-0000-4000-8000-0000000000c2';
        env2.payload.report_no = 2;
        delete env2.payload.loose_packs;
        await ingest.handleStockShipped(client, env2, {username: 'demo.lilog'});
        assert.equal(st.req.meta.packs.loose, 1);
    });
});

describe('YCBS-03 Gói C — dòng chặng 1 từ Lilog có quy cách (tệp mẫu do gói sinh)', () => {
    it('dòng tạo yêu cầu chặng 1 qua kiểm dữ liệu nhận; số kiện tính từ đúng dòng gói gửi: "2 thùng + 1 CHAI", 3 kiện với 1 kiện gom lẻ', () => {
        const {assertValid} = require('../lib/validators');
        const lines = fixture('created_leg1_lines');
        assertValid('ingest', {event_type: 'transport_request.created', event_id: '00000000-0000-4000-8000-0000000000c3', timestamp: NOW.toISOString(),
            source: 'lilog-btcom', version: 'v1', payload: {source_id: '70', source_code: 'VD71', inventory_id: 36, inventory_code: 'CK36', leg: 1,
                owner_code: 'BTCOM', requested_date: '2026-12-03', pickup: {name: 'Kho tổng', address: 'Hà Nội'}, drop_point: {name: 'Kho Sao Nghệ', address: 'Nghi Lộc'},
                hub: {code: 'SN', name: 'Kho Nghi Lộc', partner: 'Sao Nghệ'}, lines: [lines[0]]}});
        assert.equal(packs.packText(lines[0].qty, lines[0].pack_size, lines[0].unit), '2 thùng + 1 CHAI');
        assert.equal(packs.packText(lines[1].qty, lines[1].pack_size, lines[1].unit), '3 thùng');
        assert.deepEqual(packs.summary([lines[0]], {loose: 1}).total, 3);
        assert.deepEqual(packs.summary(lines, {loose: 1}).missing, ['GAOX']);
    });
});

describe('YCBS-03 Gói C — đường thật: tài xế xác nhận theo kiện (packsStep -> máy trạng thái)', () => {
    const atB9 = () => reqOf({status: sm.S.AWAITING_HANDOVER, meta: {packs: {loose: 1}, handover: {code: '123456'}}});
    const refB7 = new Map([[LINE.id, 25]]);

    it('tiêu chí 2: bước 9 nhập đúng 3 kiện -> một thao tác, số từng dòng tự điền, không biên bản', async () => {
        const {g, info, input} = await act('receive_handover', atB9(), {packs_received: 3, handover_code: '123456', photos: GOODS},
            {refQty: refB7, received: {pick_up: 3}});
        assert.deepEqual(g.errors, []);
        assert.deepEqual(input.lines, [{request_line: LINE.id, qty: 25}]);
        assert.deepEqual(g.lines.map(l => [l.request_line, l.qty]), [[LINE.id, 25]]);
        assert.deepEqual(info, {mode: 'quick', expected: 3, received: 3, diff: false});
        assert.deepEqual(g.docs, []);
    });

    it('tiêu chí 2: bước 9 nhập 2 kiện -> bắt buộc lý do, ảnh, từng dòng; đủ thì có biên bản chênh lệch (ghi số kiện)', async () => {
        await assert.rejects(act('receive_handover', atB9(), {packs_received: 2, handover_code: '123456'}, {refQty: refB7, received: {pick_up: 3}}),
            e => e.message === 'VALIDATION' && /phải nhập lý do/.test(e.details.join()) && /ít nhất 1 ảnh/.test(e.details.join()) && /từng dòng/.test(e.details.join()));
        const {g, info} = await act('receive_handover', atB9(), {packs_received: 2, handover_code: '123456', photos: GOODS, reason: 'Thiếu 1 kiện gom lẻ',
            lines: [{request_line: LINE.id, qty: 24, reason: 'Thiếu 1 chai'}]}, {refQty: refB7, received: {pick_up: 3}});
        assert.deepEqual(g.errors, []);
        assert.deepEqual(info, {mode: 'quick', expected: 3, received: 2, diff: true});
        assert.deepEqual(g.docs, [{kind: 'bbcl', op: 'create', step: 9}]);
        // Lệch kiện mà từng dòng khớp (đếm nhầm kiện) vẫn lập biên bản.
        const same = await act('receive_handover', atB9(), {packs_received: 2, handover_code: '123456', photos: GOODS, reason: 'Gộp 2 thùng',
            lines: [{request_line: LINE.id, qty: 25}]}, {refQty: refB7, received: {pick_up: 3}});
        assert.deepEqual(same.g.docs, [{kind: 'bbcl', op: 'create', step: 9}]);
    });

    it('bước 7: khớp kiện -> nhận hàng một thao tác; lệch kiện -> chỉ dẫn "Báo chênh lệch"', async () => {
        const req = reqOf({meta: {packs: {loose: 1}}});
        const ok = await act('pick_up', req, {packs_received: 3, photos: GOODS.concat([{url: '/a/tk.jpg', kind: 'tokhai'}])},
            {extra: {docs: {tokhai: {status: 'issued', no: 'TK1'}}}});
        assert.deepEqual(ok.g.errors, []);
        assert.deepEqual(ok.input.lines, [{request_line: LINE.id, qty: 25}]);
        await assert.rejects(act('pick_up', req, {packs_received: 2, photos: GOODS}, {extra: {docs: {tokhai: {status: 'issued', no: 'TK1'}}}}),
            e => /Số kiện thực nhận 2 khác số kiện đã xuất 3 — bấm "Báo chênh lệch"/.test(e.details.join()));
    });

    it('tiêu chí 3: bước 12 và 18 vẫn bắt nhập từng dòng dù số kiện khớp; số kiện được ghi', async () => {
        const b12 = reqOf({status: sm.S.AWAITING_STOCK_IN, meta: {packs: {loose: 1}}});
        const r12 = await act('stock_in', b12, {packs_received: 3}, {refQty: refB7, received: {receive_handover: 3}});
        assert.match(r12.g.errors.join(' | '), /Thiếu số thực tế cho dòng NUOC500/);
        assert.deepEqual(r12.info, {mode: 'count', expected: 3, received: 3, diff: false});
        const b18 = reqOf({leg: 2, status: sm.S.SHIPPED, meta: {packs: {loose: 1}}});
        const r18 = await act('deliver', b18, {packs_received: 3, confirm_by: 'Bưu điện'}, {refQty: new Map([[LINE.id, 25]])});
        assert.match(r18.g.errors.join(' | '), /Thiếu số thực tế cho dòng NUOC500/);
        assert.equal(r18.info.received, 3);
    });

    it('chưa bật thiết lập: bỏ qua số kiện, làm như trước (ứng dụng cũ không gửi số kiện)', async () => {
        const {info, input} = await act('receive_handover', atB9(), {packs_received: 3, handover_code: '123456', photos: GOODS}, {refQty: refB7, on: false});
        assert.equal(info, null);
        assert.equal(input.lines, undefined);
        const old = await act('receive_handover', atB9(), {handover_code: '123456', photos: GOODS, lines: [{request_line: LINE.id, qty: 25}]}, {refQty: refB7});
        assert.deepEqual([old.g.errors, old.info], [[], null], 'bật thiết lập, ứng dụng cũ gửi từng dòng: vẫn được');
    });
});

describe('YCBS-03 Gói C — người vận hành nhập số kiện', () => {
    it('chặng 1: Vận hành XECA nhập kiện gom lẻ trước bước 7 (ghi người nhập); không sửa tổng', async () => {
        const {g} = await act('set_loose_packs', reqOf({status: sm.S.HN_ASSIGNED}), {loose_packs: 1}, {extra: {actor: 'demo.vanhanh-xeca'}});
        assert.deepEqual(g.errors, []);
        assert.equal(g.meta.packs.loose, 1);
        assert.equal(g.meta.packs.loose_source, 'xeca');
        const t = await act('set_loose_packs', reqOf(), {loose_packs: 1, total_packs: 5});
        assert.match(t.g.errors.join(), /Chặng 1 không sửa tổng số kiện/);
        assert.deepEqual(sm.getAction(1, 'set_loose_packs').roles, [sm.ROLE.OPSX]);
        assert.ok(!sm.getAction(1, 'set_loose_packs').from.includes(sm.S.PICKED_UP), 'chỉ trước bước 7');
    });

    it('chặng 2: Vận hành đối tác nhập kiện gom lẻ, sửa tổng (lệch số tính phải có lý do); tài xế đã nhận phiếu thì không sửa', async () => {
        const req = reqOf({leg: 2, status: sm.S.ASSIGNED, meta: {packs: {loose: 1}}});
        const noReason = await act('set_packs', req, {total_packs: 4});
        assert.match(noReason.g.errors.join(), /Tổng số kiện 4 khác số tính theo quy cách 3: phải nhập lý do/);
        const ok = await act('set_packs', req, {total_packs: 4, reason: 'Hàng dễ vỡ tách thêm 1 kiện'}, {extra: {actor: 'demo.vanhanh-doitac'}});
        assert.deepEqual(ok.g.errors, []);
        assert.deepEqual([ok.g.meta.packs.total, ok.g.meta.packs.total_by, ok.g.meta.packs.loose], [4, 'demo.vanhanh-doitac', 1]);
        assert.equal(packs.view(Object.assign({}, req, {meta: ok.g.meta}), [LINE], [], true).text, '4 kiện (sửa tay; tính theo quy cách: 3)');
        const clear = await act('set_packs', Object.assign({}, req, {meta: ok.g.meta}), {total_packs: null});
        assert.equal(clear.g.meta.packs.total, undefined);
        const locked = await act('set_packs', req, {loose_packs: 2}, {extra: {docs: {px: {status: 'received_by_driver'}}}});
        assert.match(locked.g.errors.join(), /Tài xế đã nhận phiếu xuất kho/);
        assert.deepEqual(sm.getAction(2, 'set_packs').roles, [sm.ROLE.OPS3]);
    });

    it('chưa bật thiết lập: hai thao tác bị từ chối', async () => {
        const {g} = await act('set_loose_packs', reqOf(), {loose_packs: 1}, {on: false});
        assert.match(g.errors.join(), /Chưa bật số kiện/);
    });
});

describe('YCBS-03 Gói C — tóm tắt cho màn hình và ứng dụng', () => {
    const APP = path.resolve(__dirname, '../../../../App-drive/test/fixtures/goi-c/detail_b9_packs.json');
    it('tệp mẫu chi tiết của ứng dụng khớp đúng hàm máy chủ (khi chạy cạnh mã ứng dụng)', {skip: !fs.existsSync(APP) && 'không có mã ứng dụng cạnh XECA'}, () => {
        const d = JSON.parse(fs.readFileSync(APP, 'utf8'));
        assert.deepEqual(d.packs, packs.view(d.request, d.lines, d.checkpoints, true));
        assert.deepEqual([d.packs.lines.l1, d.packs.expected, d.packs.modes.receive_handover], ['2 thùng + 1 chai', 3, 'quick']);
    });

    it('phải nhận = số thực nhận gần nhất đã ghi; cách nhập theo thao tác chỉ khi bật; thiếu quy cách thì cảnh báo', () => {
        const req = reqOf({meta: {packs: {loose: 1}}});
        const v = packs.view(req, [LINE], [{action: 'pick_up', meta: {packs: {received: 3}}}, {action: 'receive_handover', meta: {packs: {received: 2}}}], true);
        assert.deepEqual([v.expected, v.last_received], [2, {action: 'receive_handover', received: 2}]);
        assert.deepEqual(v.modes, {pick_up: 'quick', receive_handover: 'quick', report_pickup_diff: 'record', stock_in: 'count', deliver: 'count'});
        const off = packs.view(req, [LINE], [], false);
        assert.deepEqual([off.enabled, off.modes], [false, {}]);
        const miss = packs.view(reqOf(), [Object.assign({}, LINE, {pack_size: null})], [], true);
        assert.deepEqual([miss.expected, miss.missing], [null, ['NUOC500']]);
    });
});

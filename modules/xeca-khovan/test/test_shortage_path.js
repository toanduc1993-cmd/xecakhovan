/**
 * YCBS-03 Gói J — kiểm thử ĐI ĐƯỜNG THẬT cho từng tiêu chí nghiệm thu (tài liệu mục 8.5 + hai kịch bản thêm), phía XECA:
 *   hành động của tài xế (máy trạng thái: report_pickup_diff / pick_up) -> lib/shortage.prepare (đúng hàm lib/transition.js gọi)
 *   -> envelope sự kiện gửi Lilog -> tệp mẫu test/fixtures/goi-j/<kịch bản>.json.
 * Gói integ-xeca đưa CÙNG tệp mẫu qua bộ xử lý thật của Lilog (handleEvent) — test/test_shortage_path.js của gói; tệp mẫu hai bên
 * phải giống nhau (gói so khi chạy cạnh mã XECA). Ghi lại tệp mẫu: XK_WRITE_FIXTURES=1 node --test test/test_shortage_path.js
 * Chiều ngược (Lilog -> XECA): báo xuất kho lần mới, "Không đồng ý", lệnh huỷ đi qua đúng hàm nhận của lib/ingest.js với kho giả.
 * Phần ghi DB thật của transition.act nằm ở it_flow.js (ca Gói J).
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sm = require('../lib/state-machine');
const sh = require('../lib/shortage');
const {envelope} = require('../lib/transition');
const ingest = require('../lib/ingest');

const DIR = path.join(__dirname, 'fixtures', 'goi-j');
const NOW = new Date('2026-12-01T12:00:00.000Z');
const USER = {username: 'demo.taixe-xeca'};
const PHOTOS = [{url: '/attachments/thu/thieu.jpg', kind: 'goods'}];
const line = (id, origin, code, name, unit, lot, exp, qty) => ({id, source_line_id: `${origin}:${lot}:${exp}`, product_code: code, product_name: name,
    unit, lot, expired_date: exp, qty});
// Dữ liệu giống bộ thử VD63–VD69 (dòng yêu cầu sau báo xuất kho lần 1).
const SCENARIOS = {
    tc1_mot_mat_hang_bang_0: {source_id: '62', lines: [line('a', 101, 'GAO25', 'Gạo 25kg', 'Bao', '1', '2027-03-31', 2),
        line('b', 102, 'BIA330', 'Bia Hà Nội lon 330ml', 'Lon', '65', '2027-06-30', 48), line('c', 103, 'DAU1L', 'Dầu ăn Neptune 1L', 'Chai', '66', '2027-09-30', 12),
        line('d', 104, 'DUONG1', 'Đường Biên Hoà 1kg', 'Túi', '67', '2027-12-31', 20)], received: {c: 0}},
    tc2_72_nhan_48: {source_id: '63', lines: [line('a', 201, 'BIA330', 'Bia Hà Nội lon 330ml', 'Lon', '65', '2027-06-30', 72)], received: {a: 48}},
    tc3_24_nhan_20: {source_id: '64', lines: [line('a', 301, 'BIA330', 'Bia Hà Nội lon 330ml', 'Lon', '65', '2027-06-30', 24)], received: {a: 20}},
    tc5_tat_lilog_2_nhan_1: {source_id: '66', lines: [line('a', 501, 'GAO25', 'Gạo 25kg', 'Bao', '1', '2027-03-31', 2)], received: {a: 1}},
    kdy_6_nhan_4: {source_id: '67', lines: [line('a', 601, 'DAU1L', 'Dầu ăn Neptune 1L', 'Chai', '66', '2027-09-30', 6)], received: {a: 4}},
    zero_moi_dong_bang_0: {source_id: '68', lines: [line('a', 701, 'GAO25', 'Gạo 25kg', 'Bao', '1', '2027-03-31', 1),
        line('b', 702, 'DUONG1', 'Đường Biên Hoà 1kg', 'Túi', '67', '2027-12-31', 5)], received: {a: 0, b: 0}},
};
const reqOf = sc => ({id: `req-${sc.source_id}`, code: `KV1-THU-${sc.source_id}`, leg: 1, status: sm.S.HN_ACCEPTED, shipped_report_no: 1,
    source_system: 'lilog-btcom', source_id: sc.source_id, meta: {}});
const input = sc => ({lines: sc.lines.map(l => sc.received[l.id] === undefined ? {request_line: l.id, qty: l.qty}
    : {request_line: l.id, qty: sc.received[l.id], reason: 'Tài xế báo thiếu khi nhận'}), photos: PHOTOS});
const guard = (action, req, inp, lines, extra = {}) => sm.getAction(1, action).guard(req, inp,
    Object.assign({lines, ref_qty: new Map(), docs: {tokhai: {status: 'issued'}}, now: NOW}, extra), {});

/** Đường thật phía XECA: báo chênh lệch -> máy trạng thái -> prepare -> envelope (bỏ event_id, timestamp để so tệp mẫu). */
function report(name, mode = 'approve'){
    const sc = SCENARIOS[name];
    const req = reqOf(sc);
    const g = guard('report_pickup_diff', req, input(sc), sc.lines);
    assert.deepEqual(g.errors, [], name);
    const plan = sh.prepare({action: 'report_pickup_diff', req, cpLines: g.lines, lines: sc.lines, mode, now: NOW, user: USER});
    if (!plan) return {req, plan, env: null};
    const cp = {step: 7, to_status: req.status, actor: USER.username, server_time: NOW.toISOString(), late_sync: false, photos: PHOTOS};
    const env = sh.decorate(envelope(plan.eventType, req, cp, g.lines, new Map(sc.lines.map(l => [l.id, l])), 3, 'http://127.0.0.1:3413'), req, plan.info);
    const stable = JSON.parse(JSON.stringify(Object.assign({}, env, {event_id: undefined, timestamp: undefined})));
    const file = path.join(DIR, `${name}.json`);
    if (process.env.XK_WRITE_FIXTURES){ fs.mkdirSync(DIR, {recursive: true}); fs.writeFileSync(file, JSON.stringify(stable, null, 2) + '\n'); }
    assert.deepEqual(stable, JSON.parse(fs.readFileSync(file, 'utf8')), `${name}: sự kiện khác tệp mẫu — chạy lại với XK_WRITE_FIXTURES=1 và chép sang gói`);
    return {req, plan, env};
}

/** Kho giả cho các hàm nhận của lib/ingest.js: một yêu cầu, dòng, chứng từ, điểm kiểm. */
function fakeClient(req, lines, docs = []){
    const st = {req: Object.assign({}, req), lines: lines.map(l => Object.assign({}, l)), docs: docs.map(d => Object.assign({}, d)), checkpoints: []};
    const client = {query: async (sql, p = []) => {
        const s = sql.replace(/\s+/g, ' ').trim();
        if (/^SELECT \* FROM kv_request WHERE source_system/.test(s)) return {rowCount: 1, rows: [st.req]};
        if (/^SELECT \* FROM kv_request_line WHERE request/.test(s) || /^SELECT id, source_line_id FROM kv_request_line/.test(s)) return {rows: st.lines};
        if (/^UPDATE kv_request_line SET product_code/.test(s)){ Object.assign(st.lines.find(l => l.id === p[0]), {qty: p[4], lot: p[6]}); return {rowCount: 1, rows: []}; }
        if (/^DELETE FROM kv_request_line/.test(s)){ st.lines = st.lines.filter(l => !p[0].includes(l.id)); return {rowCount: 1, rows: []}; }
        if (/^UPDATE kv_request SET shipped_report_no/.test(s)){ Object.assign(st.req, {shipped_report_no: p[1], meta: JSON.parse(p[3])}); return {rowCount: 1, rows: []}; }
        if (/^UPDATE kv_request SET meta/.test(s)){ st.req.meta = JSON.parse(p[1]); return {rowCount: 1, rows: []}; }
        if (/^UPDATE kv_request SET status/.test(s)){ Object.assign(st.req, {status: p[1], meta: JSON.parse(p[2])}); return {rowCount: 1, rows: []}; }
        if (/FROM kv_document/.test(s)) return {rows: st.docs};
        if (/^UPDATE kv_document SET status/.test(s)){ const d = st.docs.find(x => x.id === p[0]); if (d) d.status = p[1]; return {rowCount: 1, rows: []}; }
        if (/^INSERT INTO kv_checkpoint/.test(s)){ st.checkpoints.push({action: p[3], reason: p[7]}); return {rowCount: 1, rows: []}; }
        throw new Error(`câu SQL chưa giả lập: ${s.slice(0, 80)}`);
    }};
    return {st, client};
}
const lilogEnv = (type, payload) => ({event_type: type, event_id: '00000000-0000-4000-8000-000000000001', timestamp: NOW.toISOString(),
    source: 'lilog-btcom', version: 'v1', payload});
const LILOG = {username: 'demo.lilog'};

describe('YCBS-03 Gói J — đường thật phía XECA: tài xế báo ở bước 7 -> sự kiện gửi Lilog', () => {
    it('tiêu chí 1: 4 mặt hàng, DAU1L = 0 -> một dòng thiếu (12 -> 0), lần báo 1, có ảnh; khoá nhận hàng', () => {
        const {env, plan, req} = report('tc1_mot_mat_hang_bang_0');
        assert.deepEqual(env.payload.lines.map(l => [l.product_code, l.lot, l.shipped, l.received, l.source_line_id]), [['DAU1L', '66', 12, 0, '103']]);
        assert.deepEqual([env.payload.report_no, env.payload.all_zero, env.payload.photos[0].url], [1, undefined, 'http://127.0.0.1:3413/attachments/thu/thieu.jpg']);
        const waiting = Object.assign({}, req, {meta: {shortage: plan.metaShortage}});
        assert.match(guard('pick_up', waiting, input({lines: SCENARIOS.tc1_mot_mat_hang_bang_0.lines, received: {}}), SCENARIOS.tc1_mot_mat_hang_bang_0.lines).errors[0],
            /^Đang chờ Lilog cập nhật số xuất kho/);
    });

    it('tiêu chí 2: 72 lon nhận 48 -> dòng thiếu 72 / 48', () => {
        assert.deepEqual(report('tc2_72_nhan_48').env.payload.lines.map(l => [l.shipped, l.received]), [[72, 48]]);
    });

    it('tiêu chí 3: 24 nhận 20 -> sự kiện để gửi lại (gói gửi ba lần qua bộ xử lý thật)', () => {
        assert.deepEqual(report('tc3_24_nhan_20').env.payload.lines.map(l => [l.shipped, l.received]), [[24, 20]]);
    });

    it('tiêu chí 4: nhập 12 khi đã xuất 10 -> máy trạng thái chặn, câu báo nói cách xử lý, không có sự kiện', () => {
        const lines = [line('a', 401, 'DUONG1', 'Đường Biên Hoà 1kg', 'Túi', '67', '2027-12-31', 10)];
        const req = reqOf({source_id: '65'});
        const g = guard('report_pickup_diff', req, {lines: [{request_line: 'a', qty: 12, reason: 'thừa'}], photos: PHOTOS}, lines);
        assert.deepEqual(g.errors, ['Dòng DUONG1: 12 vượt số đã xuất 10. Chỉ nhận đúng số đã xuất; hàng thừa để lại kho và báo thủ kho xuất bổ sung trên Lilog nếu cần gửi thêm.']);
        const pu = guard('pick_up', req, {lines: [{request_line: 'a', qty: 12}], photos: PHOTOS}, lines);
        assert.match(pu.errors.join(' | '), /12 vượt số đã xuất 10\. Chỉ nhận đúng số đã xuất/);
    });

    it('tiêu chí 5: thiết lập XECA vẫn approve -> vẫn gửi (Lilog tắt thì Lilog tự làm tay); XECA tắt -> không gửi gì', () => {
        assert.ok(report('tc5_tat_lilog_2_nhan_1').env);
        const sc = SCENARIOS.tc5_tat_lilog_2_nhan_1;
        const g = guard('report_pickup_diff', reqOf(sc), input(sc), sc.lines);
        assert.equal(sh.prepare({action: 'report_pickup_diff', req: reqOf(sc), cpLines: g.lines, lines: sc.lines, mode: 'off', now: NOW, user: USER}), null);
    });

    it('kịch bản thêm "Không đồng ý": sự kiện 6 / 4; Lilog báo không đồng ý -> mở khoá, có lý do; nhận đủ 6 được', async () => {
        const {req, plan} = report('kdy_6_nhan_4');
        const sc = SCENARIOS.kdy_6_nhan_4;
        const {st, client} = fakeClient(Object.assign({}, req, {meta: {shortage: plan.metaShortage}}), sc.lines);
        const r = await ingest.handleShortageDeclined(client, lilogEnv('transport_request.shortage_declined',
            {source_id: sc.source_id, report_no: 1, reason: 'Đã giao đủ, tài xế đếm nhầm', by: 'admin'}), LILOG);
        assert.equal(r.notify.action, 'lilog_shortage_declined');
        assert.deepEqual(st.checkpoints, [{action: 'lilog_shortage_declined', reason: 'Đã giao đủ, tài xế đếm nhầm'}]);
        assert.equal(sh.pending(st.req), false);
        assert.deepEqual(guard('pick_up', st.req, {lines: [{request_line: 'a', qty: 6}], photos: [{url: 'x', kind: 'goods'}, {url: 'y', kind: 'tokhai'}]}, sc.lines).errors, []);
    });

    it('kịch bản thêm "mọi dòng bằng 0": sự kiện all_zero; khoá chờ huỷ; Lilog huỷ -> XECA huỷ dù đã xuất kho', async () => {
        const {req, plan, env} = report('zero_moi_dong_bang_0');
        assert.deepEqual([env.payload.all_zero, env.payload.lines.length, plan.notifyAction], [true, 2, 'pickup_empty']);
        const waiting = Object.assign({}, req, {meta: {shortage: plan.metaShortage}});
        assert.match(guard('pick_up', waiting, {lines: [], photos: []}, SCENARIOS.zero_moi_dong_bang_0.lines).errors[0], /chờ BTCOM huỷ đơn/);
        const {st, client} = fakeClient(waiting, SCENARIOS.zero_moi_dong_bang_0.lines, [{id: 'tk', kind: 'tokhai', status: 'issued'}]);
        const r = await ingest.handleCancelled(client, lilogEnv('transport_request.cancelled', {source_id: '68', reason: 'Không có hàng'}), LILOG);
        assert.equal(r.status, sm.S.CANCELLED);
        // Đơn đã xuất kho mà KHÔNG phải báo không có hàng: vẫn khoá như cũ.
        const other = fakeClient(Object.assign({}, req), SCENARIOS.zero_moi_dong_bang_0.lines);
        await assert.rejects(ingest.handleCancelled(other.client, lilogEnv('transport_request.cancelled', {source_id: '68'}), LILOG), e => e.code === 'LOCKED');
        assert.equal(st.req.status, sm.S.CANCELLED);
    });
});

describe('YCBS-03 Gói J — đường thật phía XECA: Lilog báo xuất kho lần mới sau khi nhập lại (tiêu chí 1, 2, 6)', () => {
    it('tiêu chí 1: báo lần 2 không có dòng DAU1L -> còn 3 mặt hàng, tờ khai cũ huỷ, hết chờ', async () => {
        const {req, plan} = report('tc1_mot_mat_hang_bang_0');
        const sc = SCENARIOS.tc1_mot_mat_hang_bang_0;
        const {st, client} = fakeClient(Object.assign({}, req, {meta: {shortage: plan.metaShortage, order_lines: [
            {source_line_id: '101', product_code: 'GAO25', product_name: 'Gạo 25kg', unit: 'Bao', qty: 2, unit_weight: 25},
            {source_line_id: '102', product_code: 'BIA330', product_name: 'Bia', unit: 'Lon', qty: 48, unit_weight: 0.36},
            {source_line_id: '103', product_code: 'DAU1L', product_name: 'Dầu', unit: 'Chai', qty: 12, unit_weight: 0.95},
            {source_line_id: '104', product_code: 'DUONG1', product_name: 'Đường', unit: 'Túi', qty: 20, unit_weight: 1}]}}),
        sc.lines, [{id: 'tk', kind: 'tokhai', status: 'issued'}]);
        const r = await ingest.handleStockShipped(client, lilogEnv('transport_request.stock_shipped', {
            source_id: sc.source_id, report_no: 2, lines: [
                {source_line_id: '101', lot: '1', expired_date: '2027-03-31', qty: 2}, {source_line_id: '102', lot: '65', expired_date: '2027-06-30', qty: 48},
                {source_line_id: '103', lot: '66', expired_date: '2027-09-30', qty: 0}, {source_line_id: '104', lot: '67', expired_date: '2027-12-31', qty: 20}]}), LILOG);
        assert.equal(r.notify.action, 'lilog_adjusted');
        assert.deepEqual(st.lines.map(l => l.product_code), ['GAO25', 'BIA330', 'DUONG1']);
        assert.equal(st.docs[0].status, 'cancelled');
        assert.deepEqual([st.req.shipped_report_no, st.req.meta.shortage], [2, undefined]);
    });

    it('tiêu chí 2 và 6: báo lần 2 còn 48 -> hết chờ; có tờ khai mới thì nhận hàng 48 được', async () => {
        const {req, plan} = report('tc2_72_nhan_48');
        const sc = SCENARIOS.tc2_72_nhan_48;
        const {st, client} = fakeClient(Object.assign({}, req, {meta: {shortage: plan.metaShortage, order_lines: [
            {source_line_id: '201', product_code: 'BIA330', product_name: 'Bia', unit: 'Lon', qty: 72, unit_weight: 0.36}]}}), sc.lines);
        await ingest.handleStockShipped(client, lilogEnv('transport_request.stock_shipped',
            {source_id: sc.source_id, report_no: 2, lines: [{source_line_id: '201', lot: '65', expired_date: '2027-06-30', qty: 48}]}), LILOG);
        assert.deepEqual([st.lines.map(l => Number(l.qty)), sh.pending(st.req)], [[48], false]);
        const ok = guard('pick_up', st.req, {lines: [{request_line: 'a', qty: 48}], photos: [{url: 'x', kind: 'goods'}, {url: 'y', kind: 'tokhai'}]}, st.lines);
        assert.deepEqual(ok.errors, []);
    });
});

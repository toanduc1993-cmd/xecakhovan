const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const sm = require('../lib/state-machine');
const sh = require('../lib/shortage');
const sla = require('../lib/sla');
const {envelope} = require('../lib/transition');

// Dòng yêu cầu sau báo xuất kho lần 1 (T2: dòng theo lô).
const L = [
    {id: 'a', source_line_id: '62:1:2027-03-31', lot: '1', expired_date: '2027-03-31', product_code: 'GAO25', product_name: 'Gạo 25kg', unit: 'Bao', qty: 72},
    {id: 'b', source_line_id: '63:-', lot: null, expired_date: null, product_code: 'DAU1L', product_name: 'Dầu ăn', unit: 'Thùng', qty: 10},
];
const byId = new Map(L.map(l => [l.id, l]));

describe('YCBS-03 Gói J — XECA: phân loại số tài xế báo ở bước 7', () => {
    it('should keep only short lines (with shipped / received) and flag all-zero', () => {
        const r = sh.classify([{request_line: 'a', qty: 48, reason: 'thiếu'}, {request_line: 'b', qty: 12}], byId);
        assert.deepEqual(r.short, [{source_line_id: '62', lot: '1', expired_date: '2027-03-31', product_code: 'GAO25', product_name: 'Gạo 25kg',
            unit: 'Bao', qty: 48, shipped: 72, received: 48, reason: 'thiếu'}]);
        assert.equal(r.over, undefined, 'không còn dòng "nhiều hơn" (máy trạng thái chặn trước)');
        assert.equal(r.allZero, false);
        const z = sh.classify([{request_line: 'a', qty: 0}, {request_line: 'b', qty: 0}], byId);
        assert.deepEqual([z.short.length, z.allZero], [2, true]);
        assert.equal(sh.classify([{request_line: 'a', qty: 72}, {request_line: 'b', qty: 10}], byId).short.length, 0);
    });

    it('should read the setting off / approve / auto (default off; "true" = approve)', () => {
        assert.deepEqual(['', null, 'false', 'off', 'approve', 'auto', 'true', 'AUTO', 'lạ'].map(sh.parseMode),
            ['off', 'off', 'off', 'off', 'approve', 'auto', 'approve', 'auto', 'off']);
    });

    it('should put report_no and short lines into the event, keeping the standard envelope', () => {
        const req = {code: 'KV1-1', source_system: 'lilog-btcom', source_id: '48', leg: 1, shipped_report_no: 1};
        const cp = {step: 7, to_status: sm.S.HN_ACCEPTED, actor: 'taixe.xeca', server_time: '2026-12-02T02:00:00Z', photos: [], late_sync: false};
        const info = sh.classify([{request_line: 'a', qty: 48}, {request_line: 'b', qty: 10}], byId);
        const env = sh.decorate(envelope(sh.EVENT, req, cp, [{request_line: 'a', qty: 48}], byId, 3, ''), req, info);
        assert.equal(env.event_type, 'transport_request.pickup_shortage');
        assert.deepEqual([env.payload.report_no, env.payload.seq, env.payload.lines.length, env.payload.over_lines, env.payload.all_zero],
            [1, 3, 1, undefined, undefined]);
        assert.deepEqual([env.payload.lines[0].shipped, env.payload.lines[0].received], [72, 48]);
    });
});

describe('YCBS-03 Gói J — XECA: chờ Lilog, khoá nhận hàng, nhãn, cảnh báo', () => {
    const wait = (extra = {}) => ({shortage: Object.assign({report_no: 1, at: '2026-12-02T02:00:00Z', mode: 'approve', all_zero: false}, extra)});

    it('should be pending only while Lilog has not sent a newer report nor declined', () => {
        assert.equal(sh.pending({shipped_report_no: 1, meta: wait()}), true);
        assert.equal(sh.pending({shipped_report_no: 2, meta: wait()}), false, 'đã có báo xuất kho lần 2');
        assert.equal(sh.pending({shipped_report_no: 1, meta: wait({declined_at: '2026-12-02T02:05:00Z'})}), false, 'thủ kho không đồng ý');
        assert.equal(sh.pending({shipped_report_no: 1, meta: {}}), false);
    });

    it('should refuse pick_up while waiting, with a clear text; all lines zero: wait for cancellation', () => {
        const run = meta => sm.getAction(1, 'pick_up').guard({leg: 1, status: sm.S.HN_ACCEPTED, shipped_report_no: 1, meta}, {}, {lines: L, docs: {}});
        assert.match(run(wait()).errors[0], /^Đang chờ Lilog cập nhật số xuất kho sau khi báo thiếu/);
        assert.match(run(wait({all_zero: true})).errors[0], /chờ BTCOM huỷ đơn/);
        assert.doesNotMatch(run(wait({declined_at: 'x'})).errors[0], /Đang chờ Lilog/, 'không đồng ý: mở khoá');
    });

    it('should show "Đang chờ Lilog cập nhật số xuất kho" as the status text for web and app', () => {
        assert.equal(sh.statusTextOf({shipped_report_no: 1, meta: wait()}, 'Tài xế XECA đã nhận việc'), 'Đang chờ Lilog cập nhật số xuất kho');
        assert.equal(sh.statusTextOf({shipped_report_no: 2, meta: wait()}, 'Tài xế XECA đã nhận việc'), 'Tài xế XECA đã nhận việc');
    });

    it('should alert XECA and BTCOM once after 15 minutes (approve) or 5 minutes (auto), not for all-zero', () => {
        const req = (mode, extra) => ({leg: 1, status: sm.S.HN_ACCEPTED, shipped_report_no: 1, meta: wait(Object.assign({mode}, extra))});
        const at = m => new Date(Date.parse('2026-12-02T02:00:00Z') + m * 60000);
        const due = (r, m) => sla.evaluate(r, at(m), new Set()).filter(d => d.rule.startsWith('shortage_wait'));
        assert.equal(due(req('approve'), 14).length, 0);
        assert.deepEqual(due(req('approve'), 15).map(d => [d.rule, d.milestone, d.targets.join()]),
            [['shortage_wait_approve', 'shortage-2026-12-02T02:00:00Z', 'xeca,btcom']]);
        assert.equal(due(req('auto'), 4).length, 0);
        assert.equal(due(req('auto'), 5)[0].rule, 'shortage_wait_auto');
        assert.equal(due(req('auto', {all_zero: true}), 60).length, 0);
        assert.equal(due(Object.assign(req('auto'), {shipped_report_no: 2}), 60).length, 0, 'đã có báo mới: thôi cảnh báo');
    });
});

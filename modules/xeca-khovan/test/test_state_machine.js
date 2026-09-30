const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const sm = require('../lib/state-machine');

const {S, LEG, ROLE} = sm;
const L1 = {id: 'l1', product_code: 'SP01', qty: 10};
const L2 = {id: 'l2', product_code: 'SP02', qty: 5};
const NOW = new Date('2026-10-01T08:00:00+07:00');

function deps(extra = {}){
    return Object.assign({lines: [L1, L2], ref_qty: new Map(), drivers_ok: true, trip: null, trip_weight: 0,
        geo: {station: {lat: 20.9636, lng: 105.8436}, warehouse: {lat: 18.8, lng: 105.6}, radius_m: 500}, now: NOW}, extra);
}
function run(leg, action, req, input, d = deps(), ctx = {}){
    const a = sm.getAction(leg, action);
    assert.ok(a, `thiếu action ${leg}:${action}`);
    return a.guard(Object.assign({leg, status: a.from[0], meta: {}}, req), input, d, ctx);
}
const fullLines = (q1 = 10, q2 = 5, extra = {}) => [
    Object.assign({request_line: 'l1', qty: q1}, extra), Object.assign({request_line: 'l2', qty: q2}, extra)];

describe('KvRequest state machine — định nghĩa', () => {
    it('should define every URD step 3..20 exactly on the right leg', () => {
        const steps1 = new Set(sm.actionsFor(LEG.HN_TO_SN).map(a => a.step));
        const steps2 = new Set(sm.actionsFor(LEG.SN_TO_POST).map(a => a.step));
        for (const s of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) assert.ok(steps1.has(s), `leg1 thiếu bước ${s}`);
        for (const s of [15, 16, 17, 18, 19, 20]) assert.ok(steps2.has(s), `leg2 thiếu bước ${s}`);
    });

    it('should assign steps 5-8 to XECA roles, not BTCOM (quyết định 28/09)', () => {
        assert.deepEqual(sm.getAction(1, 'assign_hn').roles, [ROLE.OPSX]);
        for (const a of ['accept_hn', 'pick_up', 'request_handover']){
            assert.deepEqual(sm.getAction(1, a).roles, [ROLE.DRV_HN]);
        }
    });

    it('should lock source edits from pick_up (leg1) and ship (leg2)', () => {
        assert.equal(sm.isLocked(1, S.HN_ACCEPTED), false);
        assert.equal(sm.isLocked(1, S.PICKED_UP), true);
        assert.equal(sm.isLocked(2, S.ASSIGNED), false);
        assert.equal(sm.isLocked(2, S.SHIPPED), true);
        assert.equal(sm.isLocked(2, S.CANCELLED), true);
    });

    it('should list only actions allowed by status and role', () => {
        const req = {leg: 1, status: S.WAITING_CONFIRM};
        assert.deepEqual(sm.availableActions(req, [ROLE.OPS3]).sort(), ['confirm', 'reject']);
        assert.deepEqual(sm.availableActions(req, [ROLE.DRV_HN]), []);
    });
});

describe('KvRequest chặng 1 — guard', () => {
    it('should reject confirm when sn_driver missing', () => {
        const r = run(1, 'confirm', {}, {});
        assert.match(r.errors[0], /tài xế Sao Nghệ/);
    });

    it('should reject reject-without-reason', () => {
        assert.equal(run(1, 'reject', {}, {}).errors.length, 1);
        assert.equal(run(1, 'reject', {}, {reason: 'Quá tải'}).errors.length, 0);
    });

    it('should reject schedule earlier than now + 4h', () => {
        const r = run(1, 'schedule', {requested_date: '2026-10-01'}, {pickup_time: '2026-10-01T10:00:00+07:00'});
        assert.ok(r.errors.some(e => /4 giờ/.test(e)));
    });

    it('should require reason when pickup date is more than 1 day off requested date', () => {
        const input = {pickup_time: '2026-10-05T08:00:00+07:00'};
        assert.ok(run(1, 'schedule', {requested_date: '2026-10-01'}, input).errors.some(e => /lệch quá 1 ngày/.test(e)));
        assert.equal(run(1, 'schedule', {requested_date: '2026-10-01'}, Object.assign({reason: 'Xe hỏng'}, input)).errors.length, 0);
    });

    it('should require hn_arrive_time at least 30 minutes before pickup_time', () => {
        const req = {pickup_time: '2026-10-02T14:00:00+07:00'};
        assert.ok(run(1, 'assign_hn', req, {hn_driver: 7, hn_arrive_time: '2026-10-02T13:45:00+07:00'}).errors.length > 0);
        assert.equal(run(1, 'assign_hn', req, {hn_driver: 7, hn_arrive_time: '2026-10-02T13:15:00+07:00'}).errors.length, 0);
    });

    it('should require all lines, photo and warehouse keeper confirmation at pick_up (b7)', () => {
        const r = run(1, 'pick_up', {}, {lines: [{request_line: 'l1', qty: 10}]});
        assert.ok(r.errors.some(e => /Thiếu số thực tế cho dòng SP02/.test(e)));
        assert.ok(r.errors.some(e => /ảnh/.test(e)));
        assert.ok(r.errors.some(e => /thủ kho/.test(e)));
        const ok = run(1, 'pick_up', {}, {lines: fullLines(), photos: [{url: '/a.jpg', kind: 'goods'}],
            confirm_method: 'pin', confirm_by: 'Nguyễn Văn Kho'});
        assert.deepEqual(ok.errors, []);
        assert.equal(ok.lines.length, 2);
    });

    it('should reject pick_up quantity above requested and diff without reason', () => {
        const r = run(1, 'pick_up', {}, {lines: fullLines(11, 4), photos: [{url: '/a'}], confirm_method: 'pin', confirm_by: 'K'});
        assert.ok(r.errors.some(e => /vượt/.test(e)));
        assert.ok(r.errors.some(e => /SP02 lệch .* lý do/.test(e)));
    });

    it('should reject unknown and duplicated lines', () => {
        const r = run(1, 'pick_up', {}, {lines: [...fullLines(), {request_line: 'l1', qty: 1}, {request_line: 'zz', qty: 1}],
            photos: [{url: '/a'}], confirm_method: 'pin', confirm_by: 'K'});
        assert.ok(r.errors.some(e => /trùng/.test(e)));
        assert.ok(r.errors.some(e => /zz không thuộc/.test(e)));
    });

    it('should enforce 500 m geofence at station unless a reason is given (b8)', () => {
        const far = {lat: 21.03, lng: 105.85};
        assert.ok(run(1, 'request_handover', {}, {}, deps(), far).errors[0].includes('phải ghi lý do'));
        assert.equal(run(1, 'request_handover', {}, {reason: 'Bàn giao tại kho tổng'}, deps(), far).errors.length, 0);
        const near = {lat: 20.9637, lng: 105.8437};
        const ok = run(1, 'request_handover', {}, {}, deps(), near);
        assert.equal(ok.errors.length, 0);
        assert.match(ok.meta.handover.code, /^\d{6}$/);
    });

    it('should require coordinates for geofence when no reason', () => {
        assert.match(run(1, 'request_handover', {}, {}, deps(), {}).errors[0], /toạ độ/);
    });

    it('should compare b9 quantities with b7 and require photo on diff', () => {
        const d = deps({ref_qty: new Map([['l1', 9], ['l2', 5]])});
        const over = run(1, 'receive_handover', {meta: {handover: {code: '123456'}}}, {lines: fullLines(10, 5)}, d);
        assert.ok(over.errors.some(e => /vượt số đã nhận tại kho tổng 9/.test(e)));
        const diff = run(1, 'receive_handover', {meta: {handover: {code: '123456'}}},
            {lines: [{request_line: 'l1', qty: 8, reason: 'Móp thùng'}, {request_line: 'l2', qty: 5}]}, d);
        assert.ok(diff.errors.some(e => /ít nhất 1 ảnh/.test(e)));
    });

    it('should reject a wrong handover code', () => {
        const d = deps({ref_qty: new Map([['l1', 10], ['l2', 5]])});
        const r = run(1, 'receive_handover', {meta: {handover: {code: '123456'}}}, {lines: fullLines(), handover_code: '654321'}, d);
        assert.ok(r.errors.includes('Mã bàn giao không đúng'));
        const ok = run(1, 'receive_handover', {meta: {handover: {code: '123456'}}}, {lines: fullLines(), handover_code: '123456'}, d);
        assert.deepEqual(ok.errors, []);
    });

    it('should require lot and expiry at stock_in (b12) and close with follow-up step 13', () => {
        const d = deps({ref_qty: new Map([['l1', 10], ['l2', 5]])});
        const r = run(1, 'stock_in', {}, {lines: fullLines()}, d);
        assert.ok(r.errors.some(e => /thiếu số lô/.test(e)));
        const ok = run(1, 'stock_in', {}, {lines: fullLines(10, 5, {lot: 'L1', expired_date: '2027-01-01'})}, d);
        assert.deepEqual(ok.errors, []);
        assert.equal(sm.getAction(1, 'stock_in').to, S.CLOSED);
        assert.equal(sm.getAction(1, 'stock_in').follow_up_step, 13);
    });
});

describe('KvRequest chặng 2 — guard', () => {
    it('should block assign_trip when trip capacity would be exceeded', () => {
        const d = deps({trip: {id: 't', status: 'draft', capacity_kg: 1000}, trip_weight: 900});
        assert.match(run(2, 'assign_trip', {total_weight: 150}, {trip: 't'}, d).errors[0], /Vượt tải/);
        assert.equal(run(2, 'assign_trip', {total_weight: 100}, {trip: 't'}, d).errors.length, 0);
    });

    it('should block assign_trip on a closed trip', () => {
        const d = deps({trip: {id: 't', status: 'closed', capacity_kg: null}});
        assert.match(run(2, 'assign_trip', {total_weight: 1}, {trip: 't'}, d).errors[0], /đã chốt/);
    });

    it('should require printed delivery slip before ship (b17)', () => {
        const r = run(2, 'ship', {meta: {}}, {lines: fullLines()});
        assert.ok(r.errors.includes('Vận hành chưa in phiếu giao'));
        assert.deepEqual(run(2, 'ship', {meta: {printed_at: NOW.toISOString()}}, {lines: fullLines()}).errors, []);
    });

    it('should reject a leg-2 ship that differs from the order quantity (b17)', () => {
        const r = run(2, 'ship', {meta: {printed_at: NOW.toISOString()}}, {lines: fullLines(10, 4, {reason: 'Thiếu'})});
        assert.ok(r.errors.some(e => /đúng số lượng lệnh/.test(e)));
    });

    it('should require receiver name and coordinates at deliver (b18)', () => {
        const d = deps({ref_qty: new Map([['l1', 10], ['l2', 5]])});
        const r = run(2, 'deliver', {}, {lines: fullLines()}, d, {});
        assert.ok(r.errors.some(e => /người nhận/.test(e)));
        assert.ok(r.errors.some(e => /toạ độ/.test(e)));
    });

    it('should turn a fully refused delivery into returned (b18 ngoại lệ)', () => {
        const d = deps({ref_qty: new Map([['l1', 10], ['l2', 5]])});
        const r = run(2, 'deliver', {}, {lines: fullLines(0, 0, {reason: 'Bưu điện từ chối'}), confirm_by: 'Chị Lan'}, d, {lat: 18.7, lng: 105.7});
        assert.deepEqual(r.errors, []);
        assert.equal(r.to, S.RETURNED);
        assert.equal(r.event, 'transport_request.returned');
    });

    it('should require receipt and goods photos at complete (b19)', () => {
        assert.equal(run(2, 'complete', {}, {photos: [{url: '/a', kind: 'goods'}]}).errors.length, 1);
        assert.equal(run(2, 'complete', {}, {photos: [{url: '/a', kind: 'goods'}, {url: '/b', kind: 'receipt'}]}).errors.length, 0);
    });

    it('should validate lot change proposals and keep status (to = null)', () => {
        assert.equal(sm.getAction(2, 'propose_lot_change').to, null);
        const r = run(2, 'propose_lot_change', {}, {lines: [{request_line: 'l1'}]});
        assert.ok(r.errors.some(e => /lý do/.test(e)));
        assert.ok(r.errors.some(e => /ảnh/.test(e)));
        const ok = run(2, 'propose_lot_change', {}, {lines: [{request_line: 'l1', reason: 'Lô hỏng', suggested_lot: 'L9'}], photos: [{url: '/x'}]});
        assert.deepEqual(ok.errors, []);
        assert.equal(ok.lines[0].lot, 'L9');
    });
});

describe('checkPhotos', () => {
    it('should reject photos without url or with unknown kind', () => {
        assert.equal(sm.checkPhotos(undefined).length, 0);
        assert.equal(sm.checkPhotos('x').length, 1);
        assert.equal(sm.checkPhotos([{kind: 'goods'}]).length, 1);
        assert.equal(sm.checkPhotos([{url: '/a', kind: 'selfie'}]).length, 1);
    });
});

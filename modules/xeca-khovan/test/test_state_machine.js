const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const sm = require('../lib/state-machine');

const {S, LEG, ROLE} = sm;
const L1 = {id: 'l1', product_code: 'SP01', qty: 10, lot: 'LOT1', expired_date: '2027-01-01'};
const L2 = {id: 'l2', product_code: 'SP02', qty: 5, lot: 'LOT2', expired_date: '2027-01-01'};
const TK = {id: 'tk', kind: 'tokhai', no: 'TK-KV1-1', status: 'issued'};
const GOODS = {url: '/g.jpg', kind: 'goods'};
const TKPHOTO = {url: '/t.jpg', kind: 'tokhai'};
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

    it('should lock source edits once Lilog reported the stock shipped (leg1) and from ship (leg2) — YCBS-01 §5.8', () => {
        assert.equal(sm.isLocked(1, S.HN_ACCEPTED), false);
        assert.equal(sm.isLocked(1, S.HN_ACCEPTED, {shipped_report_no: 1}), true);
        assert.equal(sm.isLocked(1, S.PICKED_UP), true);
        assert.equal(sm.isLocked(2, S.ASSIGNED), false);
        assert.equal(sm.isLocked(2, S.SHIPPED), true);
        assert.equal(sm.isLocked(2, S.CANCELLED), true);
    });

    it('should list only actions allowed by status and role', () => {
        const req = {leg: 1, status: S.WAITING_CONFIRM};
        assert.deepEqual(sm.availableActions(req, [ROLE.OPS3]).sort(), ['confirm', 'reject', 'set_receiver']);
        assert.deepEqual(sm.availableActions(req, [ROLE.DRV_HN]), []);
    });

    it('should label statuses with the hub partner name (YC1-14)', () => {
        assert.equal(sm.statusText('waiting_confirm', 'Sao Nghệ'), 'Chờ Sao Nghệ xác nhận');
        assert.equal(sm.statusText('rejected', 'Sao Nghệ'), 'Sao Nghệ từ chối');
        assert.equal(sm.statusText('in_transit', 'Sao Nghệ'), 'Đang về kho Sao Nghệ');
        assert.equal(sm.statusText('archived'), 'Đã nhận 02 liên');
        assert.equal(sm.STATUS_TEXT.confirmed, 'Đối tác đã xác nhận');
    });

    it('should derive the same 6-digit handover code from request + tờ khai, and a verifiable hash (T4)', () => {
        const a = sm.handoverCode('secret', 'req-1', 'TK-KV1-1');
        assert.match(a, /^\d{6}$/);
        assert.equal(sm.handoverCode('secret', 'req-1', 'TK-KV1-1'), a);
        assert.notEqual(sm.handoverCode('secret', 'req-1', 'TK-KV1-1-A'), a);
        assert.equal(sm.handoverHash(a, 'req-1'), sm.handoverHash(a, 'req-1'));
        assert.notEqual(sm.handoverHash(a, 'req-1'), sm.handoverHash(a, 'req-2'));
    });

    it('should keep phase-2 actions (refuse at station) out of default role permissions (D02)', () => {
        const access = require('../lib/access');
        assert.ok(!Object.values(access.PERMS_BY_ROLE).flat().includes('kv_b09_refuse_handover'));
    });
});

describe('KvRequest chặng 1 — guard', () => {
    it('should reject confirm when sn_driver missing', () => {
        const r = run(1, 'confirm', {}, {});
        assert.match(r.errors[0], /tài xế đối tác/);
    });

    it('should reject reject-without-reason', () => {
        assert.equal(run(1, 'reject', {}, {}).errors.length, 1);
        assert.equal(run(1, 'reject', {}, {reason: 'Quá tải'}).errors.length, 0);
    });

    // 20/12/2026 (anh Toàn): bỏ mọi điều kiện thời gian chặn thao tác ở bước 4 và bước 5.
    it('should accept a pickup time right after now and 5 days off the requested date without reason (b4)', () => {
        const input = {pickup_time: new Date(NOW.getTime() + 60 * 1000).toISOString()};
        const r = run(1, 'schedule', {requested_date: '2026-09-26'}, input);
        assert.deepEqual(r.errors, []);
        assert.equal(r.patch.pickup_time, input.pickup_time);
        assert.deepEqual(run(1, 'schedule', {requested_date: '2026-10-06'}, {pickup_time: '2026-10-01T08:30:00+07:00'}).errors, []);
    });

    it('should still require a valid pickup date-time (b4)', () => {
        assert.deepEqual(run(1, 'schedule', {}, {}).errors, ['Phải chọn ngày giờ nhận hàng tại bến']);
        assert.deepEqual(run(1, 'schedule', {}, {pickup_time: 'không phải ngày'}).errors, ['Phải chọn ngày giờ nhận hàng tại bến']);
    });

    it('should accept assigning the XECA driver close to (or after) the pickup time (b5)', () => {
        const req = {pickup_time: '2026-10-01T08:10:00+07:00'};
        assert.deepEqual(run(1, 'assign_hn', req, {hn_driver: 7, hn_arrive_time: '2026-10-01T08:05:00+07:00'}).errors, []);
        assert.deepEqual(run(1, 'assign_hn', req, {hn_driver: 7, hn_arrive_time: '2026-10-01T08:10:00+07:00'}).errors, []);
        const late = deps({now: new Date('2026-10-01T08:30:00+07:00')});
        assert.deepEqual(run(1, 'assign_hn', req, {hn_driver: 7, hn_arrive_time: '2026-10-01T08:40:00+07:00'}, late).errors, []);
    });

    it('should still require a valid XECA driver and the arrival time (b5)', () => {
        const req = {pickup_time: '2026-10-01T08:10:00+07:00'};
        assert.deepEqual(run(1, 'assign_hn', req, {hn_arrive_time: '2026-10-01T08:00:00+07:00'}).errors, ['Phải chọn tài xế XECA']);
        assert.ok(run(1, 'assign_hn', req, {hn_driver: 7, hn_arrive_time: '2026-10-01T08:00:00+07:00'}, deps({drivers_ok: false}))
            .errors.some(e => /không phải Tài xế XECA/.test(e)));
        assert.deepEqual(run(1, 'assign_hn', req, {hn_driver: 7}).errors, ['Phải nhập giờ tài xế XECA có mặt tại bến']);
    });

    it('should accept a bus trip of at most 50 characters at b4', () => {
        const input = {pickup_time: '2026-10-02T08:00:00+07:00', bus_trip: 'Nhà xe Sao Nghệ 13:30'};
        assert.equal(run(1, 'schedule', {}, input).patch.bus_trip, 'Nhà xe Sao Nghệ 13:30');
        assert.ok(run(1, 'schedule', {}, Object.assign({}, input, {bus_trip: 'x'.repeat(51)})).errors.some(e => /50 ký tự/.test(e)));
    });

    it('should require the station receiver before the XECA driver accepts (b6)', () => {
        // ycbs03.4: thiếu cả người nhận lẫn số trong hồ sơ tài xế đối tác -> câu nói cách khai số.
        assert.match(run(1, 'accept_hn', {}, {}).errors[0], /chưa có số điện thoại — báo vận hành đối tác khai số/);
        assert.deepEqual(run(1, 'accept_hn', {receiver_name: 'Anh Tú', receiver_phone: '0912345678'}, {}).errors, []);
    });

    it('should let partner ops set the station receiver without changing status (b3)', () => {
        const a = sm.getAction(1, 'set_receiver');
        assert.equal(a.to, null);
        const r = run(1, 'set_receiver', {}, {receiver: {name: 'Anh Tú', phone: '0912 345 678', note: 'Cổng sau'}});
        assert.deepEqual(r.errors, []);
        assert.equal(r.patch.receiver_phone, '0912345678');
        assert.ok(r.patch.receiver_changed_at);
        assert.ok(run(1, 'set_receiver', {}, {receiver: {phone: 'abc'}}).errors.some(e => /không hợp lệ/.test(e)));
    });

    // Bản "luồng đúng tròn" (22/12/2026, quyết định 1): tờ khai điện tử do XECA tự cấp — bước 7 không còn chặn "Chưa có tờ khai".
    it('should block pick_up before Lilog reports the stock shipped; no longer waits for a printed tờ khai (D08)', () => {
        assert.match(run(1, 'pick_up', {shipped_report_no: 0}, {}).errors[0], /chưa xuất phiếu chuyển kho/);
        assert.ok(!run(1, 'pick_up', {shipped_report_no: 1}, {}, deps({docs: {}})).errors.some(e => /tờ khai/i.test(e)));
    });

    // Bản "luồng đúng tròn": bỏ điều kiện "Bắt buộc ảnh tờ khai đã ký". App 1.1.0 / 1.1.1 vẫn gửi kèm ảnh loại tokhai — vẫn nhận.
    it('should require equal quantities and a goods photo at pick_up — signed tờ khai photo no longer required, no PIN/OTP (D07)', () => {
        const d = deps({docs: {tokhai: TK}});
        const r = run(1, 'pick_up', {shipped_report_no: 1}, {lines: fullLines(10, 4, {reason: 'Thiếu'})}, d);
        assert.ok(r.errors.some(e => /Báo chênh lệch/.test(e)));
        assert.ok(r.errors.some(e => /ảnh hàng/.test(e)));
        assert.ok(!r.errors.some(e => /ảnh tờ khai/.test(e)));
        for (const photos of [[GOODS], [GOODS, TKPHOTO]]){
            const ok = run(1, 'pick_up', {shipped_report_no: 1}, {lines: fullLines(), photos}, d);
            assert.deepEqual(ok.errors, []);
            assert.deepEqual(ok.docs, [{kind: 'tokhai', op: 'handed_over'}]);
        }
    });

    it('should reject unknown and duplicated lines', () => {
        const r = run(1, 'pick_up', {shipped_report_no: 1}, {lines: [...fullLines(), {request_line: 'l1', qty: 1}, {request_line: 'zz', qty: 1}],
            photos: [GOODS, TKPHOTO]}, deps({docs: {tokhai: TK}}));
        assert.ok(r.errors.some(e => /trùng/.test(e)));
        assert.ok(r.errors.some(e => /zz không thuộc/.test(e)));
    });

    it('should accept a pickup discrepancy report only with a diff, reasons and a photo (b7)', () => {
        const none = run(1, 'report_pickup_diff', {shipped_report_no: 1}, {lines: fullLines(), photos: [GOODS]});
        assert.ok(none.errors.some(e => /Không có dòng nào lệch/.test(e)));
        const ok = run(1, 'report_pickup_diff', {shipped_report_no: 1},
            {lines: [{request_line: 'l1', qty: 8, reason: 'Thiếu 2'}, {request_line: 'l2', qty: 5}], photos: [GOODS]});
        assert.deepEqual(ok.errors, []);
        assert.equal(sm.getAction(1, 'report_pickup_diff').to, null);
    });

    it('should enforce 500 m geofence at station unless a reason is given (b8)', () => {
        const far = {lat: 21.03, lng: 105.85};
        assert.ok(run(1, 'request_handover', {}, {}, deps(), far).errors[0].includes('phải ghi lý do'));
        assert.equal(run(1, 'request_handover', {}, {reason: 'Bàn giao tại kho tổng'}, deps(), far).errors.length, 0);
        const near = {lat: 20.9637, lng: 105.8437};
        const ok = run(1, 'request_handover', {}, {}, deps(), near);
        assert.equal(ok.errors.length, 0);
        assert.match(ok.meta.handover.code, /^\d{6}$/);
        assert.equal(run(1, 'request_handover', {}, {}, deps({handover_code: '424242'}), near).meta.handover.code, '424242');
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

    it('should require the handover code and a goods photo at b9, and open a discrepancy report on diff', () => {
        const d = deps({ref_qty: new Map([['l1', 10], ['l2', 5]])});
        const req = {meta: {handover: {code: '123456'}}};
        assert.ok(run(1, 'receive_handover', req, {lines: fullLines(), photos: [GOODS]}, d).errors.some(e => /Phải nhập mã bàn giao/.test(e)));
        assert.ok(run(1, 'receive_handover', req, {lines: fullLines(), handover_code: '654321', photos: [GOODS]}, d).errors
            .includes('Mã bàn giao không đúng'));
        const ok = run(1, 'receive_handover', req, {lines: fullLines(), handover_code: '123456', photos: [GOODS]}, d);
        assert.deepEqual(ok.errors, []);
        assert.deepEqual(ok.docs, []);
        const diff = run(1, 'receive_handover', req, {lines: [{request_line: 'l1', qty: 9, reason: 'Vỡ'}, {request_line: 'l2', qty: 5}],
            handover_code: '123456', photos: [GOODS]}, d);
        assert.deepEqual(diff.errors, []);
        assert.deepEqual(diff.docs, [{kind: 'bbcl', op: 'create', step: 9}]);
    });

    it('should accept the derived handover code when b8 has not synced yet (both drivers offline)', () => {
        const d = deps({ref_qty: new Map([['l1', 10], ['l2', 5]]), handover_code: '777777'});
        assert.deepEqual(run(1, 'receive_handover', {meta: {}}, {lines: fullLines(), handover_code: '777777', photos: [GOODS]}, d).errors, []);
    });

    it('should let the XECA driver confirm a pending b9 discrepancy report', () => {
        assert.match(run(1, 'confirm_diff_report', {}, {}, deps({docs: {}})).errors[0], /Không có biên bản/);
        const ok = run(1, 'confirm_diff_report', {}, {}, deps({docs: {bbcl9: {status: 'pending'}}}));
        assert.deepEqual(ok.docs, [{kind: 'bbcl', op: 'confirm', step: 9}]);
    });

    it('should reject lot / expiry sent by the user at stock_in — they come from Lilog (YC1-06)', () => {
        const d = deps({ref_qty: new Map([['l1', 10], ['l2', 5]])});
        const r = run(1, 'stock_in', {}, {lines: fullLines(10, 5, {lot: 'L1', expired_date: '2027-01-01'})}, d);
        assert.match(r.errors[0], /lấy từ Lilog/);
        const ok = run(1, 'stock_in', {}, {lines: fullLines()}, d);
        assert.deepEqual(ok.errors, []);
        assert.equal(ok.line_flags.get('l1').stock_in_status, 'stocked');
        assert.equal(sm.getAction(1, 'stock_in').to, S.CLOSED);
        assert.equal(sm.getAction(1, 'stock_in').follow_up_step, 13);
    });

    it('should not stock expired lines, require a photo and open a b12 report; flag lines without expiry', () => {
        const lines = [Object.assign({}, L1, {expired_date: '2026-09-30'}), Object.assign({}, L2, {expired_date: null})];
        const d = deps({lines, ref_qty: new Map([['l1', 10], ['l2', 5]])});
        const noPhoto = run(1, 'stock_in', {}, {lines: fullLines()}, d);
        assert.ok(noPhoto.errors.some(e => /bắt buộc ảnh/.test(e)));
        const r = run(1, 'stock_in', {}, {lines: fullLines(), photos: [GOODS]}, d);
        assert.deepEqual(r.errors, []);
        assert.equal(r.lines.find(l => l.request_line === 'l1').qty, 0);
        assert.equal(r.line_flags.get('l1').stock_in_status, 'expired');
        assert.equal(r.line_flags.get('l2').missing_expiry, true);
        assert.deepEqual(r.docs, [{kind: 'bbcl', op: 'create', step: 12}]);
    });

    it('should not stock damaged lines and require a description', () => {
        const d = deps({ref_qty: new Map([['l1', 10], ['l2', 5]])});
        const bad = run(1, 'stock_in', {}, {lines: [{request_line: 'l1', qty: 10, damaged: true}, {request_line: 'l2', qty: 5}], photos: [GOODS]}, d);
        assert.ok(bad.errors.some(e => /hỏng: phải mô tả/.test(e)));
        const ok = run(1, 'stock_in', {}, {lines: [{request_line: 'l1', qty: 10, damaged: true, reason: 'Ướt'}, {request_line: 'l2', qty: 5}],
            photos: [GOODS]}, d);
        assert.deepEqual(ok.errors, []);
        assert.equal(ok.line_flags.get('l1').stock_in_status, 'damaged');
        assert.equal(ok.lines.find(l => l.request_line === 'l1').qty, 0);
    });

    it('should block stock_in when a line has no lot from Lilog', () => {
        const d = deps({lines: [Object.assign({}, L1, {lot: null}), L2], ref_qty: new Map([['l1', 10], ['l2', 5]])});
        assert.ok(run(1, 'stock_in', {}, {lines: fullLines()}, d).errors.some(e => /thiếu lô từ Lilog/.test(e)));
    });

    // Sự cố KV1-261115-00006: đơn tạo theo flow cũ (trước golive YCBS-01) chờ b12, dòng đơn không có lô.
    describe('đơn theo flow cũ (SPEC-ycbs01 §6.5)', () => {
        const noLot = deps({lines: [Object.assign({}, L1, {lot: null, expired_date: null}), Object.assign({}, L2, {lot: null, expired_date: null})],
            ref_qty: new Map([['l1', 10], ['l2', 5]])});
        const stockIn = req => run(1, 'stock_in', req, {lines: fullLines()}, noLot);

        it('should stock in lines without lot when created before 09:00 17/11/2026 without a stock report', () => {
            const r = stockIn({created_at: '2026-11-15T16:32:06.840Z', shipped_report_no: null});
            assert.deepEqual(r.errors, []);
            assert.equal(r.line_flags.get('l1').stock_in_status, 'stocked');
            assert.equal(r.line_flags.get('l1').missing_expiry, true);
        });

        it('should still require lots for requests created at or after 09:00 17/11/2026', () => {
            assert.ok(stockIn({created_at: '2026-11-17T02:00:00.000Z', shipped_report_no: 0}).errors.some(e => /thiếu lô từ Lilog/.test(e)));
            assert.ok(stockIn({created_at: '2026-11-17T01:59:59.999Z', shipped_report_no: 0}).errors.length === 0);
        });

        it('should still require lots for old requests that already have a stock report (flow mới)', () => {
            assert.ok(stockIn({created_at: '2026-11-15T16:32:06.840Z', shipped_report_no: 1}).errors.some(e => /thiếu lô từ Lilog/.test(e)));
        });

        it('should keep the other b12 rules for old requests: short quantity needs a photo', () => {
            const r = run(1, 'stock_in', {created_at: '2026-11-15T16:32:06.840Z'}, {lines: fullLines(8, 5)}, noLot);
            assert.ok(r.errors.length > 0);
            assert.ok(!r.errors.some(e => /thiếu lô từ Lilog/.test(e)));
        });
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

    it('should require the driver to have received the printed PX before ship (b17)', () => {
        const r = run(2, 'ship', {meta: {}}, {lines: fullLines()}, deps({docs: {px: {status: 'printed'}}}));
        assert.ok(r.errors.some(e => /chưa nhận phiếu xuất kho/.test(e)));
        assert.deepEqual(run(2, 'ship', {}, {lines: fullLines()}, deps({docs: {px: {status: 'received_by_driver'}}})).errors, []);
    });

    it('should reject a leg-2 ship that differs from the order quantity (b17)', () => {
        const r = run(2, 'ship', {}, {lines: fullLines(10, 4, {reason: 'Thiếu'})}, deps({docs: {px: {status: 'received_by_driver'}}}));
        assert.ok(r.errors.some(e => /đúng số lượng lệnh/.test(e)));
    });

    it('should block print_px on missing PX data and require a reason to reprint', () => {
        assert.deepEqual(run(2, 'print_px', {}, {}, deps({px_errors: ['Thiếu quy cách'], docs: {}})).errors, ['Thiếu quy cách']);
        assert.ok(run(2, 'print_px', {}, {}, deps({docs: {px: {status: 'printed'}}})).errors.some(e => /In lại phải ghi lý do/.test(e)));
        assert.deepEqual(run(2, 'print_px', {}, {reason: 'Kẹt giấy'}, deps({docs: {px: {status: 'printed'}}})).errors, []);
        assert.ok(run(2, 'print_px', {}, {reason: 'x'}, deps({docs: {px: {status: 'received_by_driver'}}})).errors.some(e => /đã nhận phiếu/.test(e)));
    });

    it('should let the driver receive only the printed PX of this order', () => {
        assert.match(run(2, 'receive_px', {}, {}, deps({docs: {}})).errors[0], /chưa in/);
        const d = deps({docs: {px: {status: 'printed', no: 'OUT.1'}}});
        assert.match(run(2, 'receive_px', {}, {px_no: 'OUT.2'}, d).errors[0], /không phải phiếu/);
        assert.deepEqual(run(2, 'receive_px', {}, {px_no: 'OUT.1'}, d).docs, [{kind: 'px', op: 'received_by_driver'}]);
    });

    it('should record a failed delivery attempt with reason, coordinates and photo (b18)', () => {
        const r = run(2, 'delivery_failed', {}, {}, deps(), {});
        assert.ok(r.errors.some(e => /lý do/.test(e)));
        assert.ok(r.errors.some(e => /toạ độ/.test(e)));
        assert.ok(r.errors.some(e => /ảnh/.test(e)));
        const ok = run(2, 'delivery_failed', {}, {reason: 'Bưu điện đóng cửa', photos: [GOODS]}, deps(), {lat: 18.7, lng: 105.7});
        assert.deepEqual(ok.errors, []);
        assert.deepEqual(ok.charge, {kind: 'failed_attempt'});
        assert.equal(sm.getAction(2, 'delivery_failed').to, null);
    });

    it('should return the shipment to the warehouse with photos (b18)', () => {
        const d = deps({ref_qty: new Map([['l1', 10], ['l2', 5]])});
        assert.ok(run(2, 'return_to_warehouse', {}, {lines: fullLines()}, d).errors.some(e => /ảnh/.test(e)));
        const ok = run(2, 'return_to_warehouse', {}, {lines: fullLines(), photos: [GOODS]}, d);
        assert.deepEqual(ok.errors, []);
        assert.equal(sm.getAction(2, 'return_to_warehouse').to, S.RETURNED);
    });

    it('should track the PX copies: two returned at b20, then copy 3 by XECA', () => {
        assert.deepEqual(run(2, 'archive', {}, {}).docs, [{kind: 'px', op: 'two_returned'}]);
        assert.match(run(2, 'receive_copy3', {}, {}, deps({docs: {px: {status: 'received_by_driver'}}})).errors[0], /Chưa nhận 02 liên/);
        assert.deepEqual(run(2, 'receive_copy3', {}, {}, deps({docs: {px: {status: 'two_returned'}}})).docs, [{kind: 'px', op: 'copy3_received'}]);
    });

    it('should let XECA ops add a note in any status', () => {
        assert.ok(sm.getAction(1, 'add_note').from.includes(S.CLOSED));
        assert.ok(run(1, 'add_note', {}, {}).errors.length);
        assert.deepEqual(run(2, 'add_note', {}, {notes: 'Đã gọi bưu điện'}).errors, []);
    });

    it('should require receiver name and coordinates at deliver (b18)', () => {
        const d = deps({ref_qty: new Map([['l1', 10], ['l2', 5]])});
        const r = run(2, 'deliver', {}, {lines: fullLines()}, d, {});
        assert.ok(r.errors.some(e => /người nhận/.test(e)));
        assert.ok(r.errors.some(e => /toạ độ/.test(e)));
    });

    it('should turn a fully refused delivery into returned (b18 ngoại lệ)', () => {
        const d = deps({ref_qty: new Map([['l1', 10], ['l2', 5]])});
        const r = run(2, 'deliver', {}, {lines: fullLines(0, 0, {reason: 'Bưu điện từ chối'}), confirm_by: 'Chị Lan', photos: [GOODS]}, d, {lat: 18.7, lng: 105.7});
        assert.deepEqual(r.errors, []);
        assert.equal(r.to, S.RETURNED);
        assert.equal(r.event, 'transport_request.returned');
        assert.deepEqual(r.charge, {kind: 'returned'});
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
        assert.equal(sm.checkPhotos([{url: '/a', kind: 'tokhai'}]).length, 0);
    });

    it('should allow at most 10 photos per action (YCBS-01 §12.4)', () => {
        const ten = Array.from({length: 10}, (_, i) => ({url: `/${i}`}));
        assert.equal(sm.checkPhotos(ten).length, 0);
        assert.ok(sm.checkPhotos(ten.concat([{url: '/x'}])).some(e => /Tối đa 10/.test(e)));
    });
});

describe('YCBS-03 Gói H — sự kiện rejected gửi Lilog có lý do (tài liệu yêu cầu mục 4.4 việc 1)', () => {
    const {envelope} = require('../lib/transition');
    for (const leg of [1, 2]){
        it(`should require a reason to reject (leg ${leg}) and put it in the rejected event`, () => {
            const def = sm.ACTIONS[`${leg}:reject`];
            assert.equal(def.event, 'transport_request.rejected');
            assert.ok(def.guard({}, {}).errors.length > 0, 'thiếu lý do thì không từ chối được');
            assert.deepEqual(def.guard({}, {reason: 'Kho không đủ xe'}).errors, []);
            const e = envelope(def.event, {code: 'KV2-1', source_system: 'lilog-btcom', source_id: '8', leg}, {step: def.step, to_status: 'rejected',
                server_time: '2026-12-01T03:00:00Z', actor: 'demo.vanhanh-doitac', reason: 'Kho không đủ xe'}, [], new Map(), 1, '');
            assert.equal(e.payload.reason, 'Kho không đủ xe');
            assert.equal(e.payload.status, 'rejected');
        });
    }
});

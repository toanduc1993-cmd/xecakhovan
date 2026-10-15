const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const sm = require('../lib/state-machine');
const { afterPickup, assertPickupSynced } = require('../lib/transition');

function fakeClient(row){
    return { query: async () => ({ rows: row ? [row] : [] }) };
}

const action = name => Object.values(sm.ACTIONS).find(a => a.leg === sm.LEG.HN_TO_SN && a.name === name);

// Sự cố TRF.2610.0004: Lilog xuất 1/2 dòng ở b7 nhưng tài xế vẫn đi tới b12 (SPEC §3.1).
describe('Chặng 1 — chặn b8–b12 khi Lilog chưa xuất kho xong ở b7', () => {
    it('should áp dụng cho đúng các action b8–b12 của chặng 1', () => {
        const blocked = Object.values(sm.ACTIONS).filter(afterPickup).map(a => a.name).sort();
        assert.deepEqual(blocked, ['receive_handover', 'refuse_handover', 'request_handover', 'request_stock_in', 'start_transit', 'stock_in']);
    });

    it('should NOT chặn b7 và các bước trước, cũng như chặng 2', () => {
        assert.equal(afterPickup(action('pick_up')), false);
        assert.equal(afterPickup(action('confirm')), false);
        assert.equal(Object.values(sm.ACTIONS).filter(a => a.leg === sm.LEG.SN_TO_POST).some(afterPickup), false);
    });

    it('should cho đi tiếp khi picked_up đã gửi Lilog thành công', async () => {
        await assertPickupSynced(fakeClient({ status: 'sent', last_error: null }), 'r1');
    });

    it('should reject với WAITING_SOURCE khi picked_up còn pending, kèm lỗi phía Lilog', async () => {
        await assert.rejects(
            assertPickupSynced(fakeClient({ status: 'pending', last_error: 'Lilog BTCOM trả HTTP 500' }), 'r1'),
            e => e.code === 'WAITING_SOURCE' && e.details.some(d => d.includes('HTTP 500')));
    });

    it('should reject với WAITING_SOURCE khi picked_up đã dead', async () => {
        await assert.rejects(assertPickupSynced(fakeClient({ status: 'dead', last_error: null }), 'r1'),
            e => e.code === 'WAITING_SOURCE' && e.details.length === 1);
    });

    it('should không chặn khi chưa có sự kiện picked_up (dữ liệu cũ trước khi có outbox)', async () => {
        await assertPickupSynced(fakeClient(null), 'r1');
    });
});

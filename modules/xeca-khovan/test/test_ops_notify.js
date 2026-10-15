const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const sm = require('../lib/state-machine');
const { opsTasks, notifyOne, telegramChats, formatMessage } = require('../lib/notifier');

const tasks = (leg, status, meta) => opsTasks({ leg, status, meta }).map(t => `${t.name}:${t.perm}`);

// URD b2: đơn mới tự về hệ thống phải báo vận hành đối tác (SPEC §6.5).
describe('Thông báo hệ thống cho vận hành — việc chính theo trạng thái', () => {
    it('should báo xác nhận / từ chối khi có đơn mới (b2, b14)', () => {
        assert.deepEqual(tasks(1, sm.S.WAITING_CONFIRM), ['confirm:kv_b03_confirm', 'reject:kv_b03_reject']);
        assert.deepEqual(tasks(2, sm.S.WAITING_CONFIRM), ['confirm:kv_b15_confirm', 'reject:kv_b15_reject']);
    });

    it('should báo phân công tài xế XECA, nhập kho, gắn chuyến, in tờ khai, lưu trữ', () => {
        assert.deepEqual(tasks(1, sm.S.SCHEDULED), ['assign_hn:kv_b05_assign_hn']);
        assert.deepEqual(tasks(1, sm.S.AWAITING_STOCK_IN), ['stock_in:kv_b12_stock_in']);
        assert.deepEqual(tasks(2, sm.S.CONFIRMED), ['assign_trip:kv_b16_assign_trip']);
        assert.deepEqual(tasks(2, sm.S.ASSIGNED), ['mark_printed:kv_b17_mark_printed']);
        assert.deepEqual(tasks(2, sm.S.COMPLETED), ['archive:kv_b20_archive']);
    });

    it('should NOT báo thao tác phụ hay việc của tài xế', () => {
        assert.deepEqual(tasks(1, sm.S.CONFIRMED), [], 'chỉ còn đổi tài xế (phụ) và việc tài xế b4');
        assert.deepEqual(tasks(1, sm.S.HN_ASSIGNED), []);
        assert.deepEqual(tasks(2, sm.S.ASSIGNED, { printed_at: '2026-10-15T00:00:00Z' }), [], 'đã in thì không báo in lại');
    });
});

// SPEC §6: mỗi đối tác có nhóm Telegram riêng (kv_hub.telegram_chat), luôn kèm nhóm vận hành XECA.
describe('Telegram — nhóm vận hành XECA + nhóm của kho trung chuyển', () => {
    const silent = { warn() {}, error() {}, info() {} };
    function fakeDb({ ops, hub }){
        return {
            app: { logger: silent },
            pool: { query: async (sql) => {
                if (sql.includes('FROM res_setting')) return { rowCount: ops ? 1 : 0, rows: ops ? [{ _value: ops }] : [] };
                if (sql.includes('JOIN kv_hub h')) return { rowCount: hub ? 1 : 0, rows: hub ? [hub] : [] };
                return { rowCount: 0, rows: [] };
            } },
        };
    }
    const tg = (fail = []) => {
        const sent = [];
        return { sent, send: async m => { if (fail.includes(m.channel_id)) throw new Error('blocked'); sent.push(m); } };
    };
    const n = { request_id: 'r1', code: 'KV1-261015-00023', step: 2, action: 'ingest', to_status: 'waiting_confirm', actor: 'lilog' };
    const hubSN = { name: 'Xeca Sao Nghệ', partner: 'Sao Nghệ', telegram_chat: '-1002' };

    it('should gửi cả nhóm XECA và nhóm của kho, ghi rõ đối tác', async () => {
        const p = tg();
        assert.deepEqual(await notifyOne(fakeDb({ ops: '-1001', hub: hubSN }), 'telegram', n, p), { sent: 2, failed: 0 });
        assert.deepEqual(p.sent.map(m => m.channel_id), ['-1001', '-1002']);
        assert.match(p.sent[0].message, /Kho: Sao Nghệ · Xeca Sao Nghệ/);
    });

    it('should gửi một lần khi hai nhóm trùng, và chỉ nhóm kho khi chưa đặt nhóm XECA', async () => {
        assert.deepEqual(telegramChats('-1001', ' -1001 '), ['-1001']);
        assert.deepEqual(telegramChats('-', '-1002'), ['-1002']);
        assert.deepEqual(telegramChats(null, null), []);
        const p = tg();
        await notifyOne(fakeDb({ ops: null, hub: hubSN }), 'telegram', n, p);
        assert.deepEqual(p.sent.map(m => m.channel_id), ['-1002']);
    });

    it('should KHÔNG retry khi một nhóm đã nhận (tránh gửi lặp), chỉ retry khi mọi nhóm lỗi', async () => {
        const partial = tg(['-1002']);
        assert.deepEqual(await notifyOne(fakeDb({ ops: '-1001', hub: hubSN }), 'telegram', n, partial), { sent: 1, failed: 1 });
        await assert.rejects(notifyOne(fakeDb({ ops: '-1001', hub: hubSN }), 'telegram', n, tg(['-1001', '-1002'])), /blocked/);
    });

    it('should bỏ qua khi chưa có nhóm nào', async () => {
        assert.deepEqual(await notifyOne(fakeDb({ ops: null, hub: { name: 'K', partner: 'P', telegram_chat: null } }), 'telegram', n, tg()),
            { skipped: true });
    });

    it('should giữ định dạng cũ khi không có kho (cảnh báo SLA / outbox)', () => {
        assert.doesNotMatch(formatMessage({ code: 'x', step: 0, action: 'outbox_dead', to_status: 'dead', actor: 'system' }), /Kho:/);
    });
});

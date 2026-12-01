const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const sm = require('../lib/state-machine');
const { opsTasks, notifyOne, telegramChats, formatMessage, fmtTime, planPush } = require('../lib/notifier');

const tasks = (leg, status, meta) => opsTasks({ leg, status, meta }).map(t => `${t.name}:${t.perm}`);

// URD b2: đơn mới tự về hệ thống phải báo vận hành đối tác (SPEC §6.5).
describe('Thông báo hệ thống cho vận hành — việc chính theo trạng thái', () => {
    it('should báo xác nhận / từ chối khi có đơn mới (b2, b14)', () => {
        assert.deepEqual(tasks(1, sm.S.WAITING_CONFIRM), ['confirm:kv_b03_confirm', 'reject:kv_b03_reject']);
        assert.deepEqual(tasks(2, sm.S.WAITING_CONFIRM), ['confirm:kv_b15_confirm', 'reject:kv_b15_reject']);
    });

    it('should báo phân công tài xế XECA, nhập kho, gắn chuyến, in phiếu xuất kho, nhận 02 liên, nhận liên 3', () => {
        assert.deepEqual(tasks(1, sm.S.SCHEDULED), ['assign_hn:kv_b05_assign_hn']);
        assert.deepEqual(tasks(1, sm.S.AWAITING_STOCK_IN), ['stock_in:kv_b12_stock_in']);
        assert.deepEqual(tasks(2, sm.S.CONFIRMED), ['assign_trip:kv_b16_assign_trip']);
        assert.deepEqual(tasks(2, sm.S.ASSIGNED), ['print_px:kv_b17_print_px']);
        assert.deepEqual(tasks(2, sm.S.COMPLETED), ['archive:kv_b20_archive']);
        assert.deepEqual(tasks(2, sm.S.ARCHIVED), ['receive_copy3:kv_b20_receive_copy3']);
    });

    it('should NOT báo thao tác phụ hay việc của tài xế', () => {
        assert.deepEqual(tasks(1, sm.S.CONFIRMED), [], 'chỉ còn đổi tài xế (phụ) và việc tài xế b4');
        assert.deepEqual(tasks(1, sm.S.HN_ASSIGNED), []);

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

// URD b2 / SPEC §6.5: vận hành chưa đọc thông báo chuông web sau 5 phút thì nhắc lại một lần — chỉ qua Telegram.
describe('Thông báo hệ thống — nhắc lại sau 5 phút nếu chưa đọc', () => {
    const { handleOpsRemind, markOpsRead, OPS_REMIND_PREFIX } = require('../lib/reminders');
    const { enqueueOpsRemind, REMIND_DELAY_MS, Q } = require('../lib/queues');
    const KEY = 'r1:4';
    const JOB = { request_id: 'r1', status: sm.S.WAITING_CONFIRM, kv_key: KEY };
    const MSG = '[XECA KV1-1] Đơn mới — Chờ xác nhận. Cần: Xác nhận / Từ chối';
    const USERS = { 10: 'vh_sn', 11: 'vh.xeca' };

    /** sys_notification + Redis + Telegram giả: đủ cho adapter system / handleOpsRemind / markOpsRead. */
    function notiDb({ status = sm.S.WAITING_CONFIRM, rows = [], ops = '-1001', hub = { name: 'Kho Nghi Lộc', partner: 'Sao Nghệ', telegram_chat: '-1002' } } = {}){
        const noti = rows.map((r, i) => Object.assign({ id: i + 1, is_read: false, message: MSG }, r));
        const jobs = [], redis = new Map();
        const pool = { query: async (sql, params = []) => {
            if (sql.includes('FROM res_setting')) return { rowCount: 1, rows: [{ _value: ops }] };
            if (sql.includes('JOIN kv_hub h')) return { rows: hub ? [hub] : [] };
            if (sql.includes('FROM kv_request')) return { rows: status ? [{ id: 'r1', code: 'KV1-1', status, leg: 1, version: 4, hub: null }] : [] };
            if (sql.includes('JOIN account a ON a.id = n.receiver')){
                return { rows: noti.filter(n => n.meta.kv_key === params[0] && !n.is_read)
                    .map(n => ({ message: n.message, username: USERS[n.receiver] })).sort((x, y) => x.username.localeCompare(y.username)) };
            }
            if (sql.includes('INSERT INTO sys_notification')){ noti.push({ receiver: params[1] }); return { rowCount: 1 }; }
            if (sql.startsWith('UPDATE sys_notification')){
                const hit = noti.filter(n => n.receiver === params[0] && !n.is_read && n.meta.request_id === params[1]);
                hit.forEach(n => { n.is_read = true; });
                return { rowCount: hit.length };
            }
            throw new Error('unexpected sql ' + sql);
        } };
        const db = {
            pool, app: { logger: { warn(){}, error(){} } },
            redis: {
                async set(k, v, ex, ttl, nx){ if (nx === 'NX' && redis.has(k)) return null; redis.set(k, v); return 'OK'; },
                async del(k){ return redis.delete(k) ? 1 : 0; },
            },
            createJob: async (q, data, opts) => { jobs.push({ q, data, opts }); },
        };
        return { noti, jobs, redis, db };
    }
    const original = (receiver, extra = {}) => Object.assign({ receiver, meta: { kv_key: KEY, request_id: 'r1' } }, extra);
    const bot = (fail = []) => {
        const sent = [];
        return { sent, send: async m => { if (fail.includes(m.channel_id)) throw new Error('blocked'); sent.push(m); } };
    };

    it('should queue one delayed job per notification version (5 minutes, fixed jobId)', async () => {
        const { db, jobs } = notiDb();
        await enqueueOpsRemind(db, JOB);
        assert.equal(jobs[0].q, Q.REMIND);
        assert.equal(jobs[0].data.kind, 'ops_remind');
        assert.equal(jobs[0].opts.delay, 5 * 60 * 1000);
        assert.equal(REMIND_DELAY_MS.ops_remind, 5 * 60 * 1000);
        assert.equal(jobs[0].opts.jobId, `kv-ops-remind-${KEY}`);
    });

    it('should remind via Telegram only (XECA ops + hub group), listing who has not read, without a new system notification', async () => {
        const { db, noti } = notiDb({ rows: [original(10), original(11, { is_read: true })] });
        const tg = bot();
        const out = await handleOpsRemind(db, JOB, { telegram: tg });
        assert.deepEqual(out, { unread: 1, sent: 2, failed: 0 });
        assert.deepEqual(tg.sent.map(m => m.channel_id), ['-1001', '-1002']);
        assert.ok(tg.sent[0].message.startsWith(OPS_REMIND_PREFIX));
        assert.match(tg.sent[0].message, /Cần: Xác nhận \/ Từ chối/);
        assert.match(tg.sent[0].message, /Chưa đọc: vh\\_sn$/, 'username escape Markdown');
        assert.equal(noti.length, 2, 'không tạo thông báo hệ thống mới');
    });

    it('should remind only once even if the job runs again', async () => {
        const { db } = notiDb({ rows: [original(10)] });
        const tg = bot();
        await handleOpsRemind(db, JOB, { telegram: tg });
        assert.deepEqual(await handleOpsRemind(db, JOB, { telegram: tg }), { skipped: 'already_reminded' });
        assert.equal(tg.sent.length, 2);
    });

    it('should release the lock so the job retries when every group fails', async () => {
        const { db, redis } = notiDb({ rows: [original(10)] });
        await assert.rejects(handleOpsRemind(db, JOB, { telegram: bot(['-1001', '-1002']) }), /blocked/);
        assert.equal(redis.size, 0);
        assert.equal((await handleOpsRemind(db, JOB, { telegram: bot() })).sent, 2);
    });

    it('should NOT remind when everyone has read it, someone handled it (status changed) or the request is gone', async () => {
        const tg = bot();
        const read = notiDb({ rows: [original(10, { is_read: true })] });
        assert.deepEqual(await handleOpsRemind(read.db, JOB, { telegram: tg }), { skipped: 'read' });
        const changed = notiDb({ status: sm.S.CONFIRMED, rows: [original(10)] });
        assert.deepEqual(await handleOpsRemind(changed.db, JOB, { telegram: tg }), { skipped: 'status_changed' });
        const gone = notiDb({ status: null });
        assert.deepEqual(await handleOpsRemind(gone.db, JOB, { telegram: tg }), { skipped: 'request_missing' });
        assert.equal(tg.sent.length, 0);
    });

    it('should treat opening the request detail as read — only for that user and that request', async () => {
        const { db, noti } = notiDb({ rows: [original(10), original(11), original(10, { meta: { kv_key: 'r2:1', request_id: 'r2' } })] });
        assert.equal(await markOpsRead(db.pool, 'r1', 10), 1);
        assert.equal(noti[1].is_read, false, 'người khác vẫn chưa đọc');
        assert.equal(noti[2].is_read, false, 'yêu cầu khác không đổi');
        const tg = bot();
        await handleOpsRemind(db, JOB, { telegram: tg });
        assert.match(tg.sent[0].message, /Chưa đọc: vh\.xeca$/);
        assert.equal(await markOpsRead(db.pool, 'r1', null), 0);
    });

    it('should schedule the reminder after sending, but not for the "no recipient" warning', async () => {
        const accounts = [];
        const { db, jobs } = notiDb();
        const base = db.pool.query;
        db.pool.query = async (sql, params) => {
            if (sql.includes("meta->>'kv_key' = $1 LIMIT 1")) return { rowCount: 0, rows: [] };
            if (sql.includes('FROM account a JOIN account_role')) return { rows: accounts };
            return base(sql, params);
        };
        const n = { request_id: 'r1', step: 2, action: 'ingest' };
        assert.deepEqual(await notifyOne(db, 'system', n), { sent: 0, warned: 0 });
        assert.equal(jobs.length, 0);

        accounts.push({ id: 10, username: 'vh.xeca', party_id: null, granted: 'kv_view_all,kv_b03_confirm' });
        assert.deepEqual(await notifyOne(db, 'system', n), { sent: 1 });
        assert.deepEqual(jobs.map(j => j.data), [{ kind: 'ops_remind', request_id: 'r1', status: sm.S.WAITING_CONFIRM, kv_key: KEY }]);
    });
});

// Tài xế chốt ngày giờ (b4) / vận hành đặt giờ có mặt (b5): thông báo ghi kèm các mốc giờ (SPEC §6).
describe('Thông báo — kèm ngày giờ đã chốt', () => {
    const at = { pickup_time: '2026-10-16T02:00:00Z', hn_arrive_time: '2026-10-16T01:30:00Z' };

    it('should định dạng giờ Việt Nam', () => {
        assert.equal(fmtTime('2026-10-16T02:00:00Z'), '09:00 16/10/2026');
        assert.equal(fmtTime(null), '');
    });

    it('should ghi giờ nhận tại bến trong tin Telegram ở b4, giờ có mặt ở b5', () => {
        const b4 = formatMessage({ code: 'KV1-1', step: 4, to_status: 'scheduled', actor: 'taixe.sn01' }, null, { pickup_time: at.pickup_time });
        assert.match(b4, /Nhận tại bến: 09:00 16\/10\/2026/);
        const b5 = formatMessage({ code: 'KV1-1', step: 5, to_status: 'hn_assigned', actor: 'ops' }, null, at);
        assert.match(b5, /Tài xế XECA có mặt tại bến: 08:30 16\/10\/2026/);
    });

    it('should NOT thêm giờ ở các bước khác', () => {
        assert.doesNotMatch(formatMessage({ code: 'KV1-1', step: 7, to_status: 'picked_up', actor: 'x' }, null, at), /Nhận tại bến/);
    });

    it('should kèm giờ trong push nhận việc của tài xế XECA', () => {
        const [p] = planPush(Object.assign({ leg: 1, status: sm.S.HN_ASSIGNED, hn_driver: 29, sn_driver: 22 }, at));
        assert.equal(p.body, 'Cần làm: Nhận việc — Nhận tại bến: 09:00 16/10/2026 · Tài xế XECA có mặt tại bến: 08:30 16/10/2026');
    });
});

describe('YCBS-03 Gói H — đối tác từ chối: báo ngay nhóm BTCOM và nhóm XECA, kèm mã vận đơn, mã yêu cầu, lý do (quyết định 6)', () => {
    const {targetsFor} = require('../lib/notifier');

    it('should send the reject message to the BTCOM group too, with the Lilog waybill code and the reason', () => {
        const n = {code: 'KV2-261201-00125', step: 15, action: 'reject', to_status: 'rejected', actor: 'demo.vanhanh-doitac',
            source_code: 'VD9', reason: 'Kho không đủ xe ngày này'};
        assert.deepEqual(targetsFor(n), ['xeca', 'hub', 'btcom']);
        const msg = formatMessage(n, {partner: 'Sao Nghệ', name: 'Kho Nghi Lộc'});
        assert.match(msg, /KV2-261201-00125/);
        assert.match(msg, /Sao Nghệ từ chối/);
        assert.match(msg, /Vận đơn Lilog: VD9/);
        assert.match(msg, /Lý do: Kho không đủ xe ngày này/);
    });

    it('should carry the code and reason in the 2-working-day reminder, and not change other messages', () => {
        const r = formatMessage({code: 'KV1-1', step: 0, action: 'sla', to_status: 'rejected', actor: 'system', rule: 'rejected_daily',
            sla: 'Đơn bị đối tác từ chối quá 02 ngày làm việc', source_code: 'VD12', reason: 'Sai ngày'});
        assert.match(r, /Vận đơn Lilog: VD12\nLý do: Sai ngày/);
        const other = formatMessage({code: 'KV1-1', step: 3, action: 'confirm', to_status: 'confirmed', actor: 'x', source_code: 'VD1', reason: 'y'});
        assert.doesNotMatch(other, /Vận đơn Lilog|Lý do/);
        assert.deepEqual(targetsFor({action: 'confirm', to_status: 'confirmed'}), ['xeca', 'hub']);
    });
});

const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const FcmProvider = require('../providers/fcm');
const {planPush, notifyOne, notify, pushOutcome} = require('../lib/notifier');
const queues = require('../lib/queues');
const {S} = require('../lib/state-machine');

const silent = {info(){}, warn(){}, error(){}, debug(){}};
const HN = 101;
const SN = 202;

describe('FCM — ai nhận thông báo (planPush)', () => {
    it('should push the XECA driver after assignment (b5 → b6 Nhận việc)', () => {
        assert.deepEqual(planPush({leg: 1, status: S.HN_ASSIGNED, hn_driver: HN, sn_driver: SN}),
            [{party: HN, body: 'Cần làm: Nhận việc', role: 'drv_hn', action: 'accept_hn'}]);
    });

    it('should push the Sao Nghệ driver when the handover is requested (b8 → b9)', () => {
        assert.deepEqual(planPush({leg: 1, status: S.AWAITING_HANDOVER, hn_driver: HN, sn_driver: SN}),
            [{party: SN, body: 'Cần làm: Nhận hàng tại bến', role: 'drv_sn', action: 'receive_handover'}]);
    });

    it('should use the trip driver on leg 2', () => {
        const plan = planPush({leg: 2, status: S.ASSIGNED, hn_driver: null, sn_driver: 999}, SN);
        assert.ok(plan.every(p => p.party === SN));
    });

    it('should notify every assigned driver when cancelled', () => {
        assert.deepEqual(planPush({leg: 1, status: S.CANCELLED, hn_driver: HN, sn_driver: SN}).map(p => p.party).sort(), [HN, SN]);
    });

    it('should push nobody when no driver has a next action', () => {
        assert.deepEqual(planPush({leg: 1, status: S.AWAITING_STOCK_IN, hn_driver: HN, sn_driver: SN}), []);
    });
});

/** DB giả cho adapter fcm. */
function fcmDb({req, devices}){
    const deleted = [];
    const pushes = [];
    return {
        deleted,
        pushes,
        app: {logger: silent},
        hasModel: () => false,
        pool: {query: async (sql, params) => {
            if (sql.startsWith('SELECT id, code, leg, status')) return {rows: req ? [req] : []};
            if (sql.startsWith('SELECT token, username FROM kv_device WHERE party_id')){
                return {rows: devices.filter(d => d.party_id === params[0])};
            }
            if (sql.startsWith('UPDATE kv_notice SET push_status')){
                pushes.push({party: params[1], status: params[3], sent: params[4], error: params[5]});
                return {rowCount: 1, rows: []};
            }
            if (sql.startsWith('INSERT INTO kv_notice')) return {rowCount: 0, rows: []};
            if (sql.startsWith('DELETE FROM kv_device')){ deleted.push(...params[0]); return {rowCount: params[0].length}; }
            return {rows: []};
        }},
    };
}

describe('FCM — adapter gửi', () => {
    const req = {id: 'r1', code: 'KV1-260929-00014', leg: 1, status: S.AWAITING_HANDOVER, hn_driver: HN, sn_driver: SN, trip: null};

    it('should send per account with request data and drop invalid tokens', async () => {
        const db = fcmDb({req, devices: [
            {token: 'tok-sn-phone', username: 'taixe.sn01', party_id: SN},
            {token: 'tok-sn-old', username: 'taixe.sn01', party_id: SN},
            {token: 'tok-hn', username: 'taixe.xeca', party_id: HN},
        ]});
        const sent = [];
        const provider = {send: async (tokens, msg) => { sent.push({tokens, msg}); return {sent: 1, failed: 1, invalid: ['tok-sn-old']}; }};
        const out = await notifyOne(db, 'fcm', {request_id: 'r1', code: req.code, actor: 'taixe.xeca'}, provider);
        assert.equal(sent.length, 1, 'chỉ tài xế Sao Nghệ có việc b9');
        assert.deepEqual(sent[0].tokens, ['tok-sn-phone', 'tok-sn-old']);
        assert.deepEqual(sent[0].msg.data, {type: 'kv_request', request_id: 'r1', code: req.code, username: 'taixe.sn01'});
        assert.equal(sent[0].msg.body, 'Cần làm: Nhận hàng tại bến');
        assert.deepEqual(db.deleted, ['tok-sn-old']);
        assert.equal(out.invalid, 1);
        assert.deepEqual(db.pushes, [{party: SN, status: 'sent', sent: 1, error: '1 máy lỗi'}]);
    });

    it('should not push the actor who just acted', async () => {
        const db = fcmDb({req: Object.assign({}, req, {status: S.PICKED_UP}), devices: [{token: 'tok-hn', username: 'taixe.xeca', party_id: HN}]});
        const sent = [];
        await notifyOne(db, 'fcm', {request_id: 'r1', actor: 'taixe.xeca'}, {send: async t => { sent.push(t); return {sent: 1, failed: 0, invalid: []}; }});
        assert.equal(sent.length, 0);
        assert.deepEqual(db.pushes.map(p => p.status), ['actor']);
    });

    it('should record no_device / no_provider so ops see why a driver got nothing', async () => {
        const noDev = fcmDb({req, devices: []});
        await notifyOne(noDev, 'fcm', {request_id: 'r1', actor: 'x'}, {send: async () => ({sent: 0, failed: 0, invalid: [], errors: []})});
        assert.deepEqual(noDev.pushes.map(p => p.status), ['no_device']);
        const noProv = fcmDb({req, devices: [{token: 'tok-sn', username: 'taixe.sn01', party_id: SN}]});
        const out = await notifyOne(noProv, 'fcm', {request_id: 'r1', actor: 'x'}); // hasModel = false -> không có provider
        assert.equal(out.skipped, true);
        assert.deepEqual(noProv.pushes.map(p => p.status), ['no_provider']);
    });

    // Sự cố 06/10/2026: staging không đẩy được, lỗi chỉ nằm trong log container.
    it('should record the error message on kv_notice and still rethrow for Bull retry', async () => {
        const db = fcmDb({req, devices: [{token: 'tok-sn', username: 'taixe.sn01', party_id: SN}]});
        await assert.rejects(notifyOne(db, 'fcm', {request_id: 'r1', actor: 'x'},
            {send: async () => { throw new Error('connect ETIMEDOUT oauth2.googleapis.com:443'); }}), /ETIMEDOUT/);
        assert.deepEqual(db.pushes, [{party: SN, status: 'error', sent: 0, error: 'connect ETIMEDOUT oauth2.googleapis.com:443'}]);
    });

    it('should classify push results', () => {
        const base = {devices: 1, excluded: 0, sent: 0, failed: 0, errors: [], mode: 'fcm'};
        assert.equal(pushOutcome(Object.assign({}, base, {mode: 'log'})).status, 'logged');
        assert.deepEqual(pushOutcome(Object.assign({}, base, {failed: 1, errors: ['messaging/third-party-auth-error']})),
            {status: 'failed', sent: 0, error: 'messaging/third-party-auth-error'});
        assert.deepEqual(pushOutcome(Object.assign({}, base, {sent: 1})), {status: 'sent', sent: 1, error: null});
        assert.equal(pushOutcome(Object.assign({}, base, {devices: 2, excluded: 2})).status, 'actor');
        assert.equal(pushOutcome(Object.assign({}, base, {devices: 0})).status, 'no_device');
    });

    it('should skip SLA / outbox alerts without request_id', async () => {
        assert.deepEqual(await notifyOne(fcmDb({devices: []}), 'fcm', {code: 'x', step: 0}, {send: async () => { throw new Error('no'); }}), {skipped: true});
    });

    it('should isolate adapter failures in notify() and rethrow in notifyOne() for retry', async () => {
        const db = fcmDb({req, devices: [{token: 'tok-sn', username: 'taixe.sn01', party_id: SN}]});
        const boom = {send: async () => { throw new Error('FCM down'); }};
        const out = await notify(db, {request_id: 'r1', actor: 'x'}, {telegram: {send: async () => {}}, fcm: boom});
        assert.equal(out.fcm.error, 'FCM down');
        await assert.rejects(notifyOne(db, 'fcm', {request_id: 'r1', actor: 'x'}, boom), /FCM down/);
    });

    it('should enqueue one kv-notify job per channel', async () => {
        const jobs = [];
        await queues.enqueueNotify({redis: {}, createJob: async (q, data) => jobs.push(data.adapter)}, {code: 'x'});
        assert.deepEqual(jobs, ['telegram', 'fcm', 'system']);
    });
});

describe('Provider xeca-fcm', () => {
    it('should expose provider metadata', () => {
        const cfg = FcmProvider.get_config();
        assert.equal(cfg.id, 'xeca-fcm');
        assert.deepEqual(Object.keys(cfg.config_template).sort(), ['mode', 'service_account']);
    });

    it('should only log in mode=log', async () => {
        const p = new FcmProvider({mode: 'log', logger: silent, _messaging: {sendEachForMulticast: async () => { throw new Error('không được gọi'); }}});
        assert.deepEqual(await p.send(['a'.repeat(30)], {title: 't', body: 'b'}), {sent: 0, failed: 0, invalid: [], errors: [], mode: 'log'});
    });

    it('should batch 500 tokens, stringify data and report only token errors as invalid', async () => {
        const batches = [];
        const messaging = {sendEachForMulticast: async m => {
            batches.push(m);
            return {successCount: m.tokens.length - 2, failureCount: 2, responses: m.tokens.map((t, i) => (i === 0
                ? {success: false, error: {code: 'messaging/registration-token-not-registered'}}
                : i === 1 ? {success: false, error: {code: 'messaging/internal-error'}} : {success: true}))};
        }};
        const tokens = Array.from({length: 501}, (_, i) => `token-${i}`);
        const p = new FcmProvider({mode: 'fcm', service_account: '{}', logger: silent, _messaging: messaging});
        const r = await p.send(tokens, {title: 'XECA', body: 'b', data: {n: 1, x: null}});
        assert.deepEqual(batches.map(b => b.tokens.length), [500, 1]);
        assert.deepEqual(batches[0].data, {n: '1', x: ''});
        assert.deepEqual(r.invalid, ['token-0', 'token-500']);
        assert.equal(r.failed, 4);
        assert.deepEqual(r.errors, ['messaging/registration-token-not-registered', 'messaging/internal-error'], 'mã lỗi không lặp');
    });

    // Sự cố lab 06/10/2026: tường lửa bỏ gói tới googleapis.com -> sendEachForMulticast chờ mãi, job kv-notify treo.
    it('should fail with a timeout instead of hanging when FCM never answers', async () => {
        const p = new FcmProvider({mode: 'fcm', service_account: '{}', timeout_ms: 30, logger: silent,
            _messaging: {sendEachForMulticast: () => new Promise(() => {})}});
        await assert.rejects(p.send(['a'.repeat(30)], {title: 't', body: 'b'}), /FCM: quá 0.03s không phản hồi.*googleapis/);
    });

    it('should refuse mode=fcm without service account', async () => {
        const p = new FcmProvider({mode: 'fcm', logger: silent});
        await assert.rejects(p.send(['a'.repeat(30)], {title: 't', body: 'b'}), /service_account/);
    });
});

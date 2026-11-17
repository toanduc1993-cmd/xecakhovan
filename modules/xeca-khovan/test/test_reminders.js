const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const {handleRemind, skipReason, parseUsernames, markSeen} = require('../lib/reminders');
const {recordNotice} = require('../lib/notifier');
const {S, ROLE} = require('../lib/state-machine');
const sm = require('../lib/state-machine');

const silent = {info(){}, warn(){}, error(){}, debug(){}};
const REQ = {id: 'r1', code: 'KV1-260930-00020', status: S.HN_ASSIGNED};
const notice = (over = {}) => Object.assign({id: 'n1', request: 'r1', party_id: 29, role: ROLE.DRV_HN, action: 'accept_hn',
    body: 'Cần làm: Nhận việc', status_at_send: S.HN_ASSIGNED, seen_at: null, reminded_at: null, escalated_at: null}, over);

/** DB giả cho job nhắc. */
function remindDb({n, req = REQ, settings = {}, devices = []}){
    const updates = [];
    return {
        updates,
        app: {logger: silent},
        hasModel: () => false,
        pool: {query: async (sql, params) => {
            if (sql.startsWith('SELECT * FROM kv_notice')) return {rows: n ? [n] : []};
            if (sql.startsWith('SELECT id, code, status FROM kv_request')) return {rows: req ? [req] : []};
            if (sql.startsWith('SELECT name FROM res_party')) return {rows: [{name: 'Nguyễn Văn A'}]};
            if (sql.startsWith('SELECT _value FROM res_setting')){
                const v = settings[params[0]];
                return {rowCount: v ? 1 : 0, rows: v ? [{_value: v}] : []};
            }
            if (sql.startsWith('SELECT d.token, d.username FROM kv_device d') && /party_id/.test(sql)) return {rows: devices.filter(d => d.party_id === params[0])};
            if (sql.startsWith('SELECT d.token, d.username FROM kv_device d') && /ANY/.test(sql)) return {rows: devices.filter(d => params[0].includes(d.username))};
            updates.push({sql, params});
            return {rowCount: 1, rows: []};
        }},
    };
}
const fcmSpy = () => {
    const sent = [];
    return {sent, send: async (tokens, msg) => { sent.push({tokens, msg}); return {sent: tokens.length, failed: 0, invalid: []}; }};
};

describe('Nhắc lại — khi nào bỏ qua (URD 8.2)', () => {
    it('should skip when seen, already done, or the driver already acted', () => {
        assert.equal(skipReason(notice({seen_at: new Date()}), REQ, 'remind'), 'seen');
        assert.equal(skipReason(notice({reminded_at: new Date()}), REQ, 'remind'), 'already_reminded');
        assert.equal(skipReason(notice({escalated_at: new Date()}), REQ, 'escalate'), 'already_escalated');
        assert.equal(skipReason(notice(), Object.assign({}, REQ, {status: S.HN_ACCEPTED}), 'remind'), 'status_changed');
        assert.equal(skipReason(notice(), REQ, 'remind'), null);
    });

    it('should parse backup usernames and ignore "-"', () => {
        assert.deepEqual(parseUsernames(' TruongCa.XECA , ops2,, '), ['truongca.xeca', 'ops2']);
        assert.deepEqual(parseUsernames('-'), []);
    });
});

describe('Nhắc lại — 5 phút và 15 phút', () => {
    const devices = [{token: 'tok-drv', username: 'taixe.xeca', party_id: 29}, {token: 'tok-lead', username: 'truongca.xeca', party_id: 40}];

    it('should re-push once to the driver after 5 minutes and mark reminded', async () => {
        const db = remindDb({n: notice(), devices});
        const fcm = fcmSpy();
        const r = await handleRemind(db, {notice_id: 'n1', kind: 'remind'}, {fcm});
        assert.equal(r.reminded, true);
        assert.deepEqual(fcm.sent[0].tokens, ['tok-drv']);
        assert.equal(fcm.sent[0].msg.body, 'Nhắc lại: Cần làm: Nhận việc');
        assert.ok(db.updates.some(u => /reminded_at = NOW\(\)/.test(u.sql)));
    });

    it('should NOT remind after the driver opened the request', async () => {
        const fcm = fcmSpy();
        const r = await handleRemind(remindDb({n: notice({seen_at: new Date()}), devices}), {notice_id: 'n1', kind: 'remind'}, {fcm});
        assert.deepEqual(r, {skipped: 'seen'});
        assert.equal(fcm.sent.length, 0);
    });

    it('should escalate to the ops Telegram group and configured backup accounts after 15 minutes', async () => {
        const db = remindDb({n: notice(), devices,
            settings: {'xeca-khovan.telegram.ops_group': '-100123', 'xeca-khovan.notify.backup.xeca': 'truongca.xeca'}});
        const fcm = fcmSpy();
        const msgs = [];
        const r = await handleRemind(db, {notice_id: 'n1', kind: 'escalate'}, {fcm, telegram: {send: async m => msgs.push(m)}});
        assert.equal(r.telegram, true);
        assert.match(msgs[0].message, /CHƯA XEM sau 15 phút: tài xế XECA Nguyễn Văn A/);
        assert.deepEqual(fcm.sent[0].tokens, ['tok-lead'], 'chỉ gửi tài khoản dự phòng, không gửi lại tài xế');
        assert.equal(fcm.sent[0].msg.data.username, 'truongca.xeca');
        assert.ok(db.updates.some(u => /escalated_at = NOW\(\)/.test(u.sql)));
    });

    it('should use the Sao Nghệ backup list for Sao Nghệ drivers', async () => {
        const db = remindDb({n: notice({role: ROLE.DRV_SN}), devices,
            settings: {'xeca-khovan.notify.backup.xeca': 'truongca.xeca', 'xeca-khovan.notify.backup.3pl': 'lead.sn'}});
        const fcm = fcmSpy();
        await handleRemind(db, {notice_id: 'n1', kind: 'escalate'}, {fcm, telegram: {send: async () => {}}});
        assert.equal(fcm.sent.length, 0, 'lead.sn chưa có máy; không được gửi nhầm dự phòng XECA');
    });
});

describe('Thông báo việc — ghi và đã xem', () => {
    it('should record a notice and schedule 5/15-minute jobs only once per request version', async () => {
        const jobs = [];
        let inserted = 0;
        const db = {redis: {}, createJob: async (q, data, opts) => jobs.push([data.kind, opts.delay, opts.jobId]),
            pool: {query: async () => (inserted++ === 0 ? {rowCount: 1, rows: [{id: 'x'}]} : {rowCount: 0, rows: []})}};
        const item = {party: 29, role: ROLE.DRV_HN, action: 'accept_hn', body: 'Cần làm: Nhận việc'};
        assert.equal(await recordNotice(db, {id: 'r1', status: S.HN_ASSIGNED, version: 5}, item), true);
        assert.equal(await recordNotice(db, {id: 'r1', status: S.HN_ASSIGNED, version: 5}, item), false, 'job kv-notify chạy lại');
        assert.deepEqual(jobs.map(j => [j[0], j[1]]), [['remind', 300000], ['escalate', 900000]]);
        assert.match(jobs[0][2], /^kv-remind-.+-remind$/);
    });

    it('should mark only this party notices as seen', async () => {
        const calls = [];
        await markSeen({query: async (sql, p) => { calls.push(p); return {rowCount: 2}; }}, 'r1', 22);
        assert.deepEqual(calls[0], ['r1', 22]);
        assert.equal(await markSeen({query: async () => { throw new Error('không được gọi'); }}, 'r1', null), 0);
    });
});

describe('Ngoại tuyến — mã bàn giao b8 do app sinh (SPEC §6.3)', () => {
    const def = sm.getAction(1, 'request_handover');
    const deps = {geo: {station: null, radius_m: 500}, now: new Date()};
    it('should keep the device-generated code and generate one when missing or malformed', () => {
        assert.equal(def.guard({}, {handover_code: '042917', reason: 'x'}, deps, {}).meta.handover.code, '042917');
        assert.match(def.guard({}, {reason: 'x'}, deps, {}).meta.handover.code, /^\d{6}$/);
        assert.notEqual(def.guard({}, {handover_code: '12ab', reason: 'x'}, deps, {}).meta.handover.code, '12ab');
    });
});

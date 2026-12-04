/**
 * YCBS-03 đợt 3, việc nhỏ (mục 19; đặc tả Gói H mục 9 để sau) — nút "Gửi lại" sự kiện gửi Lilog đã dừng (lib/outbox.js resendOn, deadOf,
 * resendDeadNow; models/kv.request.js resend_dead, detail dead_events; views/request.pug). Thiết lập xeca-khovan.outbox.resend_button
 * mặc định tắt: chi tiết không có khóa dead_events, trang không có khối, hàm từ chối.
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const outbox = require('../lib/outbox');

const said = re => e => re.test([e.message].concat(e.details || []).join(' '));

function pool(on, dead = []){
    const calls = [];
    return {calls, query: async (sql, params) => {
        calls.push({sql: sql.replace(/\s+/g, ' '), params});
        if (/FROM res_setting/.test(sql)) return {rowCount: on == null ? 0 : 1, rows: on == null ? [] : [{_value: String(on)}]};
        if (/SET status = 'pending'/.test(sql)) return {rowCount: dead.length, rows: dead.map(d => ({id: d.id, seq: d.seq}))};
        if (/status = 'dead' ORDER BY seq/.test(sql)) return {rowCount: dead.length, rows: dead};
        return {rowCount: 0, rows: []};
    }};
}

describe('Việc nhỏ — gửi lại sự kiện đã dừng', () => {
    it('thiết lập mặc định tắt (không có dòng hoặc false)', async () => {
        assert.equal(await outbox.resendOn(pool(null)), false);
        assert.equal(await outbox.resendOn(pool(false)), false);
        assert.equal(await outbox.resendOn(pool(true)), true);
        assert.equal(outbox.RESEND_SETTING, 'xeca-khovan.outbox.resend_button');
    });

    it('gửi lại: đưa về chờ gửi, ghi người bấm, xếp lượt theo seq với mã việc mới (không trùng việc cũ đã lỗi)', async () => {
        const p = pool(true, [{id: 'b', seq: 5}, {id: 'a', seq: 4}]);
        const queued = [];
        const ids = await outbox.resendDeadNow({pool: p}, 'r1', 'demo.quantri', {enqueue: async (db, id, job) => queued.push([id, job]), now: 1796372000000});
        assert.deepEqual(ids, ['a', 'b']);
        assert.deepEqual(queued.map(q => q[0]), ['a', 'b']);
        assert.match(queued[0][1], /^kv-outbox-a-resend-1796372000000$/);
        const mark = p.calls.find(c => /SET last_error/.test(c.sql));
        assert.deepEqual(mark.params[0], ['a', 'b']);
        assert.match(mark.params[1], /gửi lại bằng tay: demo\.quantri/);
        assert.deepEqual(await outbox.resendDeadNow({pool: pool(true, [])}, 'r1', 'x', {enqueue: async () => assert.fail('không xếp')}), []);
    });

    it('danh sách sự kiện đã dừng không trả nội dung sự kiện (payload)', async () => {
        const p = pool(true, [{id: 'a', seq: 4, event_type: 'transport_request.delivered'}]);
        await outbox.deadOf(p, 'r1');
        assert.doesNotMatch(p.calls[0].sql, /payload/);
    });

    it('hàm resend_dead: tắt thì từ chối; quyền kv_manage', async () => {
        const KvRequest = require('../models/kv.request');
        const auth = require('../auth');
        const m = Object.create(KvRequest.prototype);
        m.pool = pool(false);
        await assert.rejects(m.resend_dead('r1'), said(/Chưa bật nút gửi lại sự kiện đã dừng/));
        assert.equal(m.permissions().resend_dead, auth.MANAGE.id);
    });

    it('chi tiết: chỉ có dead_events khi bật và người xem có kv_manage; trang chỉ có khối khi có sự kiện đã dừng', () => {
        const src = fs.readFileSync(path.join(__dirname, '..', 'models', 'kv.request.js'), 'utf8');
        assert.match(src, /const deadEvents = can\(auth\.MANAGE\.id\) && await outbox\.resendOn\(this\.pool\) \? await outbox\.deadOf\(this\.pool, id\) : null;/);
        assert.match(src, /\.\.\.\(deadEvents \? \{dead_events: deadEvents\} : \{\}\),/);
        const pug = fs.readFileSync(path.join(__dirname, '..', 'views', 'request.pug'), 'utf8');
        assert.match(pug, /div\.mb-3\.p-2\(v-if="dead && dead\.length"/);
    });
});

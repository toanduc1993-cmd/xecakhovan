/**
 * Tin tổng hợp hằng ngày 12:00 vào nhóm Zalo vận hành (lib/zalo-daily.js, ycbs03.3) và tên bưu điện trong tin giao bưu điện.
 * Gửi qua máy chủ Zalo GIẢ (http cục bộ) — không gọi Zalo thật.
 */
const {describe, it, before, after, beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const ZaloBot = require('../providers/zalo-bot');
const zalo = require('../lib/zalo');
const daily = require('../lib/zalo-daily');
const basic = require('../lib/zalo-basic');
const worker = require('../worker');
const {S, LEG, ACTIONS} = require('../lib/state-machine');

const TOKEN = '1774:TESTTOKEN-khong-that';
const silent = {info(){}, warn(){}, error(){}, debug(){}};

/** Máy chủ Zalo giả: POST /bot<TOKEN>/<hàm>; kịch bản lỗi theo hàm; ghi mọi yêu cầu. */
function fakeZalo(){
    const srv = {calls: [], script: {}, url: null};
    srv.server = http.createServer((req, res) => {
        let raw = '';
        req.on('data', c => { raw += c; });
        req.on('end', () => {
            const m = req.url.match(/^\/bot(.*)\/(\w+)$/);
            const method = m ? m[2] : '';
            srv.calls.push({method, body: raw ? JSON.parse(raw) : {}});
            res.setHeader('Content-Type', 'application/json');
            const next = (srv.script[method] || []).shift();
            if (next && next.error_code){
                res.statusCode = next.http || 200;
                return res.end(JSON.stringify({ok: false, error_code: next.error_code, description: next.description || 'lỗi giả'}));
            }
            res.end(JSON.stringify({ok: true, result: {message_id: `m${srv.calls.length}`, date: Date.now()}}));
        });
    });
    srv.reset = () => { srv.calls.length = 0; srv.script = {}; };
    srv.sends = () => srv.calls.filter(c => c.method === 'sendMessage');
    return srv;
}
const srv = fakeZalo();
before(() => new Promise(r => srv.server.listen(0, '127.0.0.1', () => { srv.url = `http://127.0.0.1:${srv.server.address().port}`; r(); })));
after(() => new Promise(r => srv.server.close(r)));
beforeEach(() => { srv.reset(); ZaloBot._resetThrottle(); });

const bot = () => new ZaloBot({mode: 'bot', token: TOKEN, baseURL: srv.url, logger: silent, min_interval_ms: 0, retries: 1, retry_delay_ms: 1});

const ON = {'xeca-khovan.zalo.enabled': 'true', 'xeca-khovan.zalo.ops_group': 'zgr-chinhthuc1', 'xeca-khovan.zalo.ops_events': 'basic',
    'xeca-khovan.zalo.daily_summary': 'true', 'xeca-khovan.zalo.daily_sent': '-'};

/**
 * db giả: res_setting (cả câu UPDATE giành quyền — làm đúng điều kiện WHERE như Postgres, mỗi câu một bước nguyên tử), kv_request / kv_hub,
 * kv_zalo_usage. Ghi lại SQL đọc đơn.
 */
function fakeDb({settings = {}, rows = [], partners = ['Sao Nghệ']} = {}){
    const db = {settings: Object.assign({}, ON, settings), usage: {sent: 0, failed: 0}, sql: []};
    db.app = {logger: silent};
    const like = (v, pat) => new RegExp('^' + pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$').test(v);
    db.pool = {query: async (sql, p = []) => {
        const q = sql.replace(/\s+/g, ' ').trim();
        if (/^SELECT _value FROM res_setting WHERE id = \$1/.test(q)){
            const v = db.settings[p[0]];
            return {rowCount: v == null ? 0 : 1, rows: v == null ? [] : [{_value: v}]};
        }
        if (/^SELECT 1 FROM res_setting WHERE id = \$1/.test(q)) return {rowCount: db.settings[p[0]] == null ? 0 : 1, rows: []};
        if (/^UPDATE res_setting SET _value = \$2, updated_at = NOW\(\) WHERE id = \$1 AND \(_value NOT LIKE \$3 OR _value = \$4\)/.test(q)){
            const v = db.settings[p[0]];
            if (v == null || !(!like(v, p[2]) || v === p[3])) return {rowCount: 0, rows: []};
            db.settings[p[0]] = p[1];
            return {rowCount: 1, rows: [{id: p[0]}]};
        }
        if (/^UPDATE res_setting SET _value = \$2, updated_at = NOW\(\) WHERE id = \$1 AND _value = \$3$/.test(q)){
            if (db.settings[p[0]] !== p[2]) return {rowCount: 0};
            db.settings[p[0]] = p[1];
            return {rowCount: 1};
        }
        if (/FROM kv_request r LEFT JOIN kv_hub h/.test(q)){
            db.sql.push({q, p});
            const [l1, l2] = p;
            return {rows: rows.filter(r => (Number(r.leg) === 1 && l1.includes(r.status)) || (Number(r.leg) === 2 && l2.includes(r.status)))
                .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))};
        }
        if (/FROM kv_hub WHERE active/.test(q)) return {rows: partners.map(partner => ({partner}))};
        if (/^INSERT INTO kv_zalo_usage/.test(q)){ db.usage.sent += p[2]; db.usage.failed += p[3]; return {rowCount: 1}; }
        if (/FROM account a JOIN account_role/.test(q)) return {rows: []};
        return {rows: [], rowCount: 0};
    }};
    return db;
}

let seq = 0;
const R = (leg, status, kg = '10', over = {}) => Object.assign({code: `KV${leg}-261225-${String(++seq).padStart(5, '0')}`, leg, status,
    total_weight: kg, created_at: new Date(Date.UTC(2026, 11, 1, 0, seq)), partner: 'Sao Nghệ'}, over);
// 12:00:00 25/12/2026 giờ Việt Nam = 05:00:00Z
const NOON = new Date('2026-12-25T05:00:00Z');
const text = (rows, partners = ['Sao Nghệ'], now = NOON) => daily.summaryText({rows, partners}, now);
const section = (t, i) => t.split('\n').find(l => l.startsWith(`${i}. `));

describe('Tin tổng hợp: bốn mục theo trạng thái hiện tại', () => {
    it('mỗi trạng thái của state-machine.js thuộc đúng một nhóm: mục 1–4, "Khác", để ngoài tin (anh Toàn chốt) hoặc đã kết thúc', () => {
        // Trạng thái có thể có của mỗi chặng: from / to của các thao tác ĐỔI trạng thái (add_note nhận mọi trạng thái của cả hai chặng nên
        // không tính) + waiting_confirm (ingest) + cancelled (Lilog huỷ).
        const FINISHED = {[LEG.HN_TO_SN]: [S.CLOSED, S.CANCELLED], [LEG.SN_TO_POST]: [S.RETURNED, S.ARCHIVED, S.CANCELLED]};
        for (const leg of [LEG.HN_TO_SN, LEG.SN_TO_POST]){
            const all = new Set([S.WAITING_CONFIRM, S.CANCELLED]);
            const outgoing = new Set();
            for (const a of Object.values(ACTIONS).filter(x => x.leg === leg && x.to)){
                a.from.forEach(s => all.add(s));
                all.add(a.to);
                a.from.filter(s => s !== a.to).forEach(s => outgoing.add(s));
            }
            const groups = [
                ...daily.SECTIONS.filter(s => s.leg === leg).map(s => s.statuses),
                leg === daily.OTHER.leg ? [daily.OTHER.waiting, daily.OTHER.refused, daily.OTHER.rejected] : [daily.OTHER.rejected],
                daily.NOT_COUNTED[leg] || [],
                FINISHED[leg],
            ];
            const flat = groups.flat();
            assert.equal(flat.length, new Set(flat).size, `chặng ${leg}: một trạng thái nằm ở hai nhóm`);
            assert.deepEqual([...all].sort(), [...flat].sort(), `chặng ${leg}: trạng thái chưa được xếp nhóm`);
            // "Đã kết thúc" thật sự không còn thao tác nào đổi trạng thái.
            for (const s of FINISHED[leg]) assert.ok(!outgoing.has(s), `chặng ${leg}: ${s} còn thao tác đi tiếp`);
        }
    });

    const CASES = [
        [1, LEG.HN_TO_SN, [S.CONFIRMED, S.SCHEDULED, S.HN_ASSIGNED, S.HN_ACCEPTED, S.PICKED_UP]],
        [2, LEG.HN_TO_SN, [S.AWAITING_HANDOVER]],
        [3, LEG.HN_TO_SN, [S.HANDED_OVER, S.IN_TRANSIT, S.AWAITING_STOCK_IN]],
        [4, LEG.SN_TO_POST, [S.WAITING_CONFIRM, S.CONFIRMED, S.ASSIGNED, S.SHIPPED]],
    ];
    for (const [i, leg, statuses] of CASES){
        for (const st of statuses){
            it(`chặng ${leg} ${st} → mục ${i}`, () => {
                const r = R(leg, st, '12.5');
                const t = text([r]);
                assert.equal(section(t, i).replace(/^\d\. [^:]+: /, ''), '1 đơn · 12,5 kg');
                assert.ok(t.includes(`   ${r.code.slice(-5)}`));
                for (const j of [1, 2, 3, 4].filter(x => x !== i)) assert.match(section(t, j), /: 0 đơn$/);
                assert.doesNotMatch(t, /^Khác/m);
            });
        }
    }

    it('cùng mã trạng thái khác chặng không lẫn: confirmed chặng 1 → mục 1, chặng 2 → mục 4', () => {
        const t = text([R(1, S.CONFIRMED), R(2, S.CONFIRMED), R(2, S.CONFIRMED)]);
        assert.match(section(t, 1), /: 1 đơn · /);
        assert.match(section(t, 4), /: 2 đơn · /);
    });

    it('đã kết thúc và chặng 2 delivered / completed: để ngoài tin (cả bốn mục 0 → "Không còn đơn tồn")', () => {
        const rows = [R(1, S.CLOSED), R(1, S.CANCELLED), R(2, S.DELIVERED), R(2, S.COMPLETED), R(2, S.ARCHIVED),
            R(2, S.RETURNED), R(2, S.CANCELLED)];
        assert.equal(text(rows), '[XECA] Đơn chưa xong lúc 12:00 25/12/2026\nKhông còn đơn tồn');
    });

    it('đơn bị từ chối, cả hai chặng: vào dòng "Khác" — "N đơn bị từ chối, chờ BTCOM xử lý"', () => {
        const t = text([R(1, S.REJECTED), R(2, S.REJECTED), R(2, S.REJECTED)]);
        assert.equal(t, '[XECA] Đơn chưa xong lúc 12:00 25/12/2026\nKhông còn đơn tồn\nKhác: 3 đơn bị từ chối, chờ BTCOM xử lý');
        assert.equal(text([R(1, S.WAITING_CONFIRM), R(1, S.HANDOVER_REFUSED), R(2, S.REJECTED), R(2, S.SHIPPED)]).split('\n').pop(),
            'Khác: 1 đơn chờ Sao Nghệ xác nhận, 1 đơn bị từ chối tại bến, 1 đơn bị từ chối, chờ BTCOM xử lý');
        assert.match(section(text([R(2, S.REJECTED), R(2, S.SHIPPED)]), 4), /: 1 đơn · /);
    });

    it('chỉ đọc đơn của các trạng thái được đếm, không giới hạn ngày tạo, cũ → mới', async () => {
        const db = fakeDb({rows: [R(1, S.CLOSED), R(1, S.PICKED_UP)]});
        const data = await daily.load(db);
        assert.equal(data.rows.length, 1);
        const {q, p} = db.sql[0];
        assert.match(q, /ORDER BY r\.created_at, r\.code$/);
        assert.doesNotMatch(q, /created_at\s*[<>]=?|INTERVAL|NOW\(\)/i);
        assert.ok(!p[0].includes(S.CLOSED) && p[0].includes(S.REJECTED) && p[0].includes(S.HANDOVER_REFUSED) && p[0].includes(S.WAITING_CONFIRM));
        assert.ok(!p[1].includes(S.DELIVERED) && !p[1].includes(S.COMPLETED) && p[1].includes(S.REJECTED) && p[1].includes(S.WAITING_CONFIRM));
        // Không đọc họ tên, số điện thoại, địa chỉ người nhận.
        assert.doesNotMatch(q, /receiver|drop_point|contact|phone/i);
    });
});

describe('Tin tổng hợp: nội dung', () => {
    it('đúng mẫu của anh Toàn (25/12/2026)', () => {
        seq = 40;
        const rows = [R(1, S.IN_TRANSIT, '1000', {code: 'KV1-261220-00044'}), R(1, S.SCHEDULED, '953.3', {code: 'KV1-261221-00046'}),
            R(1, S.HANDED_OVER, '844', {code: 'KV1-261222-00056'}), R(1, S.CONFIRMED, '1000', {code: 'KV1-261224-00057'}),
            R(1, S.CONFIRMED, '1000', {code: 'KV1-261224-00058'}), R(1, S.CONFIRMED, '1000', {code: 'KV1-261224-00059'}),
            R(1, S.CONFIRMED, '1000', {code: 'KV1-261224-00060'})];
        assert.equal(text(rows), [
            '[XECA] Đơn chưa xong lúc 12:00 25/12/2026',
            '1. XECA chưa giao ra bến: 5 đơn · 4.953,3 kg',
            '   (4 đơn chờ Sao Nghệ hẹn giờ)',
            '   00046, 00057, 00058, 00059, 00060',
            '2. Sao Nghệ chưa nhận tại bến: 0 đơn',
            '3. Đã nhận ở bến, chưa nhập kho: 2 đơn · 1.844 kg',
            '   00044, 00056',
            '4. Chưa giao bưu điện: 0 đơn',
        ].join('\n'));
    });

    it('không có đơn confirmed: không có dòng hẹn giờ', () => {
        assert.doesNotMatch(text([R(1, S.SCHEDULED)]), /hẹn giờ/);
    });

    it('tối đa 10 mã, cũ → mới, rồi "và N đơn khác"', () => {
        seq = 100;
        const rows = Array.from({length: 13}, () => R(2, S.SHIPPED, '1'));
        const t = text(rows);
        assert.match(section(t, 4), /: 13 đơn · 13 kg$/);
        assert.ok(t.includes('   00101, 00102, 00103, 00104, 00105, 00106, 00107, 00108, 00109, 00110 và 3 đơn khác'));
        assert.equal(text(rows.slice(0, 10)).includes('đơn khác'), false);
    });

    it('dòng "Khác" chỉ khi có: chờ đối tác xác nhận, bị từ chối tại bến', () => {
        const t = text([R(1, S.WAITING_CONFIRM), R(1, S.WAITING_CONFIRM), R(1, S.HANDOVER_REFUSED), R(1, S.PICKED_UP)]);
        assert.equal(t.split('\n').pop(), 'Khác: 2 đơn chờ Sao Nghệ xác nhận, 1 đơn bị từ chối tại bến');
        assert.equal(text([R(1, S.HANDOVER_REFUSED)]).split('\n').pop(), 'Khác: 1 đơn bị từ chối tại bến');
        assert.doesNotMatch(text([R(1, S.PICKED_UP)]), /Khác/);
    });

    it('tên đối tác lấy từ kho trung chuyển, không ghi cứng "Sao Nghệ"', () => {
        const t = text([R(1, S.CONFIRMED), R(1, S.WAITING_CONFIRM)], ['Văn Minh']);
        assert.match(t, /2\. Văn Minh chưa nhận tại bến: 0 đơn/);
        assert.match(t, /\(1 đơn chờ Văn Minh hẹn giờ\)/);
        assert.match(t, /Khác: 1 đơn chờ Văn Minh xác nhận/);
        assert.doesNotMatch(t, /Sao Nghệ/);
        assert.match(text([], ['Sao Nghệ', 'Văn Minh']), /^\[XECA\]/);
        assert.match(text([R(1, S.AWAITING_HANDOVER)], ['Sao Nghệ', 'Văn Minh']), /2\. Sao Nghệ \/ Văn Minh chưa nhận tại bến/);
        assert.match(text([R(1, S.AWAITING_HANDOVER, '1', {partner: null})], []), /2\. Đối tác chưa nhận tại bến/);
    });

    it('giờ trong tin theo giờ Việt Nam; nút thử ghi "(tin thử)"', () => {
        assert.equal(text([], [], new Date('2026-12-25T17:05:00Z')).split('\n')[0], '[XECA] Đơn chưa xong lúc 00:05 26/12/2026');
        assert.equal(daily.summaryText({rows: [], partners: []}, NOON, {test: true}).split('\n')[0],
            '[XECA] Đơn chưa xong lúc 12:00 25/12/2026 (tin thử)');
    });
});

describe('Tin tổng hợp: gửi đúng một tin mỗi ngày (máy chủ Zalo giả)', () => {
    it('lịch: 12:00 giờ Việt Nam mỗi ngày (cả chủ nhật, ngày lễ), trong hàng đợi kv-daily có sẵn', async () => {
        assert.deepEqual(daily.JOB_OPTS.repeat, {cron: '0 12 * * *', tz: 'Asia/Ho_Chi_Minh'});
        assert.equal(daily.JOB_OPTS.jobId, 'kv-zalo-daily-summary');
        const added = [];
        const processors = [];
        worker.listen({redis: {}, app: {logger: silent}, queue: name => ({name, on(){},
            process: fn => processors.push({name, fn}), add: async (data, opts) => { added.push({name, data, opts}); }})});
        const z = added.filter(a => a.data && a.data.kind === worker.ZALO_SUMMARY);
        assert.equal(z.length, 1);
        assert.equal(z[0].name, 'kv-daily');
        assert.equal(processors.filter(p => p.name === 'kv-daily').length, 1, 'một hàm xử lý cho kv-daily');
    });

    it('job kv-daily: {kind: zalo_summary} → tin tổng hợp; job 01:30 (không kind) → việc hằng ngày cũ', async () => {
        const db = fakeDb({settings: {'xeca-khovan.zalo.daily_summary': 'false'}});
        assert.deepEqual(await worker.runDailyJob(db, {data: {kind: 'zalo_summary'}}, NOON), {skipped: 'disabled'});
        // Job 01:30 đi vào runDaily (tự khoá tài khoản mở kết nối riêng — chặn ở đó để biết đã vào đúng việc cũ).
        db.pool.connect = async () => { throw new Error('runDaily: khoá tài khoản'); };
        await assert.rejects(worker.runDailyJob(db, {data: {}}, NOON), /runDaily: khoá tài khoản/);
        assert.equal(srv.sends().length, 0);
    });

    it('12:00: gửi một tin vào nhóm đã lưu, đếm vào số tin tháng, đánh dấu ngày đã gửi', async () => {
        const db = fakeDb({rows: [R(1, S.PICKED_UP)]});
        const r = await daily.run(db, NOON, {provider: bot()});
        assert.equal(r.state, 'sent');
        assert.equal(r.day, '2026-12-25');
        assert.equal(srv.sends().length, 1);
        assert.equal(srv.sends()[0].body.chat_id, 'zgr-chinhthuc1');
        assert.match(srv.sends()[0].body.text, /^\[XECA\] Đơn chưa xong lúc 12:00 25\/12\/2026\n1\. XECA chưa giao ra bến: 1 đơn/);
        assert.equal(db.usage.sent, 1);
        assert.equal(db.settings['xeca-khovan.zalo.daily_sent'], '2026-12-25:sent');
    });

    it('chạy lại (khởi động lại, Bull chạy lại job) trong ngày: không gửi lặp; ngày sau gửi tiếp', async () => {
        const db = fakeDb();
        await daily.run(db, NOON, {provider: bot()});
        const again = await daily.run(db, new Date('2026-12-25T05:10:00Z'), {provider: bot()});
        assert.equal(again.skipped, 'already');
        assert.equal(srv.sends().length, 1);
        const next = await daily.run(db, new Date('2026-12-26T05:00:00Z'), {provider: bot()});
        assert.equal(next.state, 'sent');
        assert.equal(srv.sends().length, 2);
    });

    it('hai máy lệch đồng hồ (11:59:59 và 12:00:01) cùng chạy: chỉ một tin, cùng lượt của ngày 25/12', async () => {
        const db = fakeDb();
        const rs = await Promise.all([daily.run(db, new Date('2026-12-25T04:59:59Z'), {provider: bot()}),
            daily.run(db, new Date('2026-12-25T05:00:01Z'), {provider: bot()})]);
        assert.equal(srv.sends().length, 1);
        assert.deepEqual(rs.map(r => r.day), ['2026-12-25', '2026-12-25']);
        assert.equal(db.settings['xeca-khovan.zalo.daily_sent'], '2026-12-25:sent');
    });

    it('hai máy cùng chạy job lúc 12:00: chỉ một tin', async () => {
        const db = fakeDb();
        const rs = await Promise.all([daily.run(db, NOON, {provider: bot()}), daily.run(db, NOON, {provider: bot()}),
            daily.run(db, NOON, {provider: bot()})]);
        assert.equal(srv.sends().length, 1);
        assert.equal(rs.filter(r => r.state === 'sent').length, 1);
        assert.equal(rs.filter(r => r.skipped === 'already').length, 2);
    });

    it('máy gửi dừng giữa chừng (đang "sending"): máy khác / lần chạy lại KHÔNG gửi — thà thiếu một tin còn hơn gửi lặp', async () => {
        const db = fakeDb({settings: {'xeca-khovan.zalo.daily_sent': '2026-12-25:sending:may-1'}});
        const r = await daily.run(db, NOON, {provider: bot()});
        assert.equal(r.skipped, 'already');
        assert.equal(srv.sends().length, 0);
    });

    it('lỗi tạm thời (503) khi chưa gửi được: ném ra cho Bull gửi lại; lần gửi lại tới nhóm đúng một tin', async () => {
        const db = fakeDb();
        srv.script.sendMessage = [{error_code: 503, http: 503}, {error_code: 503, http: 503}];
        await assert.rejects(daily.run(db, NOON, {provider: bot()}));
        assert.equal(db.settings['xeca-khovan.zalo.daily_sent'], '2026-12-25:failed');
        const r = await daily.run(db, new Date('2026-12-25T05:03:00Z'), {provider: bot()});
        assert.equal(r.state, 'sent');
        // Hai lần 503 không tới nhóm; tin tới nhóm đúng một lần.
        assert.equal(srv.sends().length, 3);
        assert.equal(db.usage.sent, 1);
        const third = await daily.run(db, new Date('2026-12-25T05:06:00Z'), {provider: bot()});
        assert.equal(third.skipped, 'already');
    });

    it('lỗi không gửi lại (400): không ném, không gửi lặp', async () => {
        const db = fakeDb();
        srv.script.sendMessage = [{error_code: 400, http: 400}];
        const r = await daily.run(db, NOON, {provider: bot()});
        assert.equal(r.state, 'failed');
        assert.equal(srv.sends().length, 1);
    });

    it('ranh giới giờ Việt Nam: cửa sổ 11:55:00–12:30:00 (đồng hồ hai máy lệch vài giây); ngoài cửa sổ không gửi, không gửi bù', async () => {
        const cases = [['2026-12-25T04:54:59Z', false], ['2026-12-25T04:55:00Z', true], ['2026-12-25T04:59:59Z', true],
            ['2026-12-25T05:00:00Z', true], ['2026-12-25T05:30:00Z', true], ['2026-12-25T05:30:01Z', false], ['2026-12-25T12:00:00Z', false]];
        for (const [iso, ok] of cases){
            srv.reset();
            const r = await daily.run(fakeDb(), new Date(iso), {provider: bot()});
            assert.equal(srv.sends().length, ok ? 1 : 0, iso);
            if (!ok) assert.equal(r.skipped, 'outside_window', iso);
        }
        // Lượt của "ngày" theo ngày Việt Nam: đã gửi 25/12 thì 12:00 26/12 vẫn gửi.
        assert.equal(daily.inWindow(new Date('2026-12-25T05:15:00Z')), true);
        assert.equal(zalo.vnDay(new Date('2026-12-25T17:30:00Z')), '2026-12-26');
    });

    it('tắt thì không gửi: tắt riêng tin tổng hợp (mặc định), tắt cả nhóm Zalo, chưa có chat.id', async () => {
        for (const settings of [{'xeca-khovan.zalo.daily_summary': undefined}, {'xeca-khovan.zalo.daily_summary': 'false'},
            {'xeca-khovan.zalo.enabled': 'false'}, {'xeca-khovan.zalo.ops_group': '-'}]){
            const db = fakeDb({settings});
            const r = await daily.run(db, NOON, {provider: bot()});
            assert.ok(r.skipped, JSON.stringify(settings));
            assert.equal(db.settings['xeca-khovan.zalo.daily_sent'], '-');
        }
        assert.equal(srv.sends().length, 0);
    });

    it('chưa có thiết lập daily_sent (chưa khởi động lại để tạo): không gửi, báo rõ', async () => {
        const db = fakeDb({settings: {'xeca-khovan.zalo.daily_sent': undefined}});
        assert.equal((await daily.run(db, NOON, {provider: bot()})).skipped, 'no_setting');
        assert.equal(srv.sends().length, 0);
    });

    it("chế độ 'basic' cho riêng tin tổng hợp đi qua; tin dựng sẵn khác vẫn bị chặn", () => {
        const cfg = {enabled: true, group: 'zgr-x', events: 'basic'};
        assert.equal(zalo.wants(cfg, {zalo_kind: zalo.DAILY_KIND, zalo_text: 'x'}), true);
        for (const kind of ['statement', 'escalate', 'ops_remind', 'admin_alert']){
            assert.equal(zalo.wants(cfg, {zalo_kind: kind, zalo_text: 'x'}), false, kind);
        }
        assert.equal(zalo.wants(Object.assign({}, cfg, {events: 'important'}), {zalo_kind: zalo.DAILY_KIND, zalo_text: 'x'}), true);
        assert.equal(zalo.wants(Object.assign({}, cfg, {enabled: false}), {zalo_kind: zalo.DAILY_KIND, zalo_text: 'x'}), false);
    });
});

describe('Tin "ĐÃ GIAO BƯU ĐIỆN": tên bưu điện', () => {
    const deliver = dp => basic.partnerText({action: 'deliver'}, {code: 'KV2-261225-00001', partner: 'Sao Nghệ', drop_point: dp},
        {cp: {at: NOON, meta: {}}, lines: [], cpLines: [{qty: '2'}], packsOn: false});
    it('tên đúng bằng "Bưu điện" (như chính thức): ghi kèm xã lấy từ địa chỉ', () => {
        assert.equal(deliver({name: 'Bưu điện', address: 'Thôn 3, Xã Vạn An, Huyện Yên Phong, Bắc Ninh', contact: 'Chị Lan 0911222333'}),
            '[XECA] KV2-261225-00001 — Sao Nghệ ĐÃ GIAO BƯU ĐIỆN Bưu điện Xã Vạn An · 2 đơn vị · 12:00 25/12/2026');
        assert.match(deliver({name: ' bưu điện ', address: 'Phường Bến Thủy, TP Vinh, Nghệ An'}), /Bưu điện Phường Bến Thủy ·/);
        assert.match(deliver({name: 'Bưu điện', address: 'Số 5, Thị trấn Quán Hành, Nghi Lộc'}), /Bưu điện Thị trấn Quán Hành ·/);
    });
    it('tên trống: cũng ghi kèm xã', () => {
        assert.match(deliver({name: '', address: 'Xã Đông Thành, Thanh Hóa'}), /ĐÃ GIAO BƯU ĐIỆN Bưu điện Xã Đông Thành ·/);
        assert.match(deliver({address: 'Xã Đông Thành, Thanh Hóa'}), /ĐÃ GIAO BƯU ĐIỆN Bưu điện Xã Đông Thành ·/);
    });
    it('không tách được xã: ghi cả địa chỉ; không có địa chỉ: "Bưu điện"', () => {
        assert.match(deliver({name: 'Bưu điện', address: '12 Lê Lợi, TP Vinh'}), /ĐÃ GIAO BƯU ĐIỆN Bưu điện 12 Lê Lợi, TP Vinh ·/);
        assert.match(deliver({name: 'Bưu điện', address: ''}), /ĐÃ GIAO BƯU ĐIỆN Bưu điện ·/);
    });
    it('tên riêng khác "Bưu điện": giữ nguyên; không lộ người nhận', () => {
        const t = deliver({name: 'Bưu điện Nghi Lộc', address: 'Xã Nghi Long', contact: 'Chị Lan 0911222333'});
        assert.match(t, /ĐÃ GIAO BƯU ĐIỆN Bưu điện Nghi Lộc ·/);
        assert.doesNotMatch(t, /Lan|0911222333/);
    });
    it('địa chỉ đã bắt đầu bằng "Bưu điện …": dùng luôn phần tên đó, không lặp "Bưu điện Bưu điện"', () => {
        assert.match(deliver({name: 'Bưu điện', address: 'Bưu điện Cửa Lò, Phường Nghi Thủy, Nghệ An'}), /ĐÃ GIAO BƯU ĐIỆN Bưu điện Cửa Lò ·/);
        assert.match(deliver({name: '', address: 'bưu điện Nghi Lộc, Nghệ An'}), /ĐÃ GIAO BƯU ĐIỆN bưu điện Nghi Lộc ·/);
        assert.equal(basic.postName({name: 'Bưu điện', address: 'Bưu điện Cửa Lò'.normalize('NFD')}), 'Bưu điện Cửa Lò');
        assert.doesNotMatch(deliver({name: 'Bưu điện', address: 'Bưu điện Cửa Lò, Nghệ An'}), /Bưu điện Bưu điện/);
        // Phần đầu chỉ là chữ "Bưu điện" (không có tên): vẫn ghép xã như cũ.
        assert.match(deliver({name: 'Bưu điện', address: 'Bưu điện, Xã Vạn An, Bắc Ninh'}), /ĐÃ GIAO BƯU ĐIỆN Bưu điện Xã Vạn An ·/);
    });
    it('địa chỉ dạng Unicode tổ hợp (NFD) vẫn tách được xã', () => {
        assert.equal(basic.communeOf('Thôn 1, Xã Vạn An, Bắc Ninh'.normalize('NFD')), 'Xã Vạn An');
    });
});

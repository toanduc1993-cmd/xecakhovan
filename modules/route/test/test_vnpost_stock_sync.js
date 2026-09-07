const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const moment = require('moment');

const RtVnpostStock = require('../models/rt.vnpost.stock');
const { syncVnpostStock, isDataStale, SETTING_IDS, RETRY_TASK_NAME, RETRY_TASK_SCRIPT } = require('../lib/vnpost_stock_sync');
const task = require('../tasks/vnpost-stock-sync');
const { makeMockBtcom26, item, outlet } = require('./mock/btcom26');

/** C3 Việc 3 — job đồng bộ tồn VNPOST: gate /health, phân trang, upsert idempotent, last_sync, purge, hoãn. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
const NOW = new Date('2026-09-07T01:30:00Z'); // 08:30 +07:00

/** DB giả: settings (Map), sys.schedule (mảng), log (mảng), model tồn giả (Map theo code|sku). */
function makeEnv(fx = {}) {
    const settings = new Map(Object.entries(fx.settings || {}));
    const schedules = [];
    const logs = [];
    const store = new Map();
    const purges = [];
    const ScheduleStatus = { READY: { id: 1 }, RUNNING: { id: 2 }, COMPLETED: { id: 3 }, DISABLED: { id: 4 } };
    const models = {
        'res.setting': {
            readStr: async (id) => (settings.has(id) ? settings.get(id) : null),
            write: async (a) => { settings.set(a.id, a._value); return a; },
        },
        'sys.schedule': {
            status: ScheduleStatus,
            first: async (d) => schedules.find((s) => s.name === d[0][2]) || null,
            write: async (a) => { if (a.id) { Object.assign(schedules.find((s) => s.id === a.id), a); return a; } const rec = Object.assign({ id: schedules.length + 1 }, a); schedules.push(rec); return rec; },
        },
        'rt.vnpost.stock.sync.log': {
            write: async (a) => { if (a.id) { Object.assign(logs.find((l) => l.id === a.id), a); return a; } const rec = Object.assign({ id: logs.length + 1 }, a); logs.push(rec); return rec; },
            search: async (d) => logs.filter((l) => l.status === 'running' && (fx.runningStale ? false : true)).slice(-1),
        },
    };
    const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; } };
    const model = {
        constructor: RtVnpostStock,
        scope_codes: async () => fx.codes || ['448710'],
        upsert_rows: async (rows) => { for (const r of rows) store.set(`${r.external_code}|${r.sku}`, r); return rows.length; },
        purge_missing: async (scope, seen) => { purges.push({ scope, seen }); let n = 0; for (const k of [...store.keys()]) { const code = k.split('|')[0]; if (scope.includes(code) && !seen.includes(code)) { store.delete(k); n += 1; } } return n; },
        purge_stale: async (seen, before) => { let n = 0; for (const [k, r] of [...store.entries()]) { if (seen.includes(r.external_code) && r.synced_at < before) { store.delete(k); n += 1; } } fx._stale = { seen, before }; return n; },
    };
    return { db, model, settings, schedules, logs, store, purges };
}
const P1 = { as_of: '2026-09-07T08:10:00+07:00', outlets: [outlet('448710', [item({ sku: 'A', qty: 5 }), item({ sku: 'B', qty: -2 })])], page: { has_more: true } };
const P_EMPTY = { outlets: [], page: { returned: 0, has_more: true } };
const P2 = { as_of: '2026-09-07T08:10:05+07:00', outlets: [outlet('448710', [item({ sku: 'C', qty: 0 })])], page: { has_more: false } };

describe('C3 · isDataStale (gate /health theo +07:00)', () => {
    it('data_as_of hôm nay → không cũ; hôm qua / null / rác → cũ', () => {
        assert.equal(isDataStale('2026-09-07T00:10:00+07:00', NOW), false);
        assert.equal(isDataStale('2026-09-06T23:50:00+07:00', NOW), true);
        assert.equal(isDataStale(null, NOW), true);
        assert.equal(isDataStale('xx', NOW), true);
    });
});

describe('C3 · sync full — phân trang tới has_more=false, trang rỗng vẫn tiếp, upsert từng trang', () => {
    it('3 trang (trang 2 returned:0+has_more:true) → 3 dòng, cursor đi hết, last_sync = as_of trang ĐẦU, qty 0/âm giữ nguyên', async () => {
        const env = makeEnv();
        const mock = makeMockBtcom26({ stockPages: [P1, P_EMPTY, P2] });
        const r = await syncVnpostStock(env.db, { mode: 'full', provider: mock.provider(), model: env.model, now: () => NOW });
        assert.equal(r.status, 'success', r.message);
        assert.equal(r.pages, 3);
        assert.equal(r.rows, 3);
        assert.deepEqual(mock.calls.filter((c) => c.path.endsWith('/outlets/stock')).map((c) => c.query.cursor || null), [null, 'c1', 'c2']);
        assert.equal(mock.calls[1].query.include_zero, 'true');
        assert.equal(mock.calls[1].query.updated_since, undefined); // full
        assert.equal(mock.calls[1].query.outlet_codes, '448710');
        assert.equal(env.store.get('448710|B').qty, -2);
        assert.equal(env.store.get('448710|B').has_shortage, true);
        assert.equal(env.store.get('448710|C').qty, 0);
        assert.equal(env.settings.get(SETTING_IDS.last_sync), '2026-09-07T08:10:00+07:00'); // as_of response ĐẦU, không phải trang cuối
        assert.ok(env.settings.get(SETTING_IDS.last_full_at));
        assert.equal(env.logs[0].status, 'success');
        assert.equal(env.logs[0].pages, 3);
        assert.equal(env.purges.length, 1);
    });
    it('chạy 2 lần cùng dữ liệu → store không đổi (idempotent), 2 log', async () => {
        const env = makeEnv();
        const run = () => syncVnpostStock(env.db, { mode: 'full', provider: makeMockBtcom26({ stockPages: [P1, P2] }).provider(), model: env.model, now: () => NOW });
        await run();
        const snap = JSON.stringify([...env.store.entries()]);
        await run();
        assert.equal(JSON.stringify([...env.store.entries()]), snap);
        assert.equal(env.logs.length, 2);
    });
    it('full: điểm trong phạm vi KHÔNG xuất hiện → xoá dòng cũ (purge); SKU không còn ở điểm có dữ liệu → xoá dòng "ma" (synced_at cũ)', async () => {
        const env = makeEnv({ codes: ['448710', '999999'] });
        env.store.set('999999|X', { external_code: '999999', sku: 'X', qty: 1, synced_at: new Date(0) });
        env.store.set('448710|OLD', { external_code: '448710', sku: 'OLD', qty: 9, synced_at: new Date(0) }); // SKU đã gỡ khỏi danh mục
        const r = await syncVnpostStock(env.db, { mode: 'full', provider: makeMockBtcom26({ stockPages: [P1, P2] }).provider(), model: env.model, now: () => NOW });
        assert.equal(r.deleted, 2);
        assert.ok(!env.store.has('999999|X'));
        assert.ok(!env.store.has('448710|OLD'));
        assert.ok(env.store.has('448710|A'));
        assert.deepEqual(env.purges[0], { scope: ['448710', '999999'], seen: ['448710'] });
        assert.equal(env.model && env.model.constructor === RtVnpostStock, true);
    });
    it('KHOÁ: có log running còn tươi → lượt mới bị bỏ qua (skipped), không gọi API', async () => {
        const env = makeEnv();
        env.logs.push({ id: 9, status: 'running', started_at: NOW, mode: 'full' });
        const mock = makeMockBtcom26({ stockPages: [P2] });
        const r = await syncVnpostStock(env.db, { mode: 'incremental', provider: mock.provider(), model: env.model, now: () => NOW });
        assert.equal(r.status, 'skipped');
        assert.equal(mock.calls.length, 0);
    });
    it('> 200 mã → chia lô ≤200 (2 lô), outlets_returned đếm distinct', async () => {
        const codes = Array.from({ length: 250 }, (_, i) => String(100000 + i));
        const env = makeEnv({ codes });
        const mock = makeMockBtcom26({ stockPages: [{ outlets: [outlet('100000', [item({ sku: 'A' })])], page: { has_more: false } }] });
        const r = await syncVnpostStock(env.db, { mode: 'full', provider: mock.provider(), model: env.model, now: () => NOW });
        const stockCalls = mock.calls.filter((c) => c.path.endsWith('/outlets/stock'));
        assert.equal(stockCalls.length, 2);
        assert.equal(stockCalls[0].query.outlet_codes.split(',').length, 200);
        assert.equal(stockCalls[1].query.outlet_codes.split(',').length, 50);
        assert.equal(r.outlets, 250);
    });
});

describe('C3 · sync incremental — updated_since=last_sync, gate hoãn, lịch thử lại', () => {
    it('có last_sync → gửi updated_since (dấu + mã hoá) + include_zero=true; không purge', async () => {
        const env = makeEnv({ settings: { [SETTING_IDS.last_sync]: '2026-09-06T08:00:00+07:00' } });
        const mock = makeMockBtcom26({ stockPages: [P2] });
        const r = await syncVnpostStock(env.db, { mode: 'incremental', provider: mock.provider(), model: env.model, now: () => NOW });
        assert.equal(r.status, 'success');
        const c = mock.calls.find((x) => x.path.endsWith('/outlets/stock'));
        assert.equal(c.query.updated_since, '2026-09-06T08:00:00+07:00');
        assert.ok(c.url.includes('%2B07%3A00'));
        assert.equal(env.purges.length, 0);
        assert.equal(env.settings.get(SETTING_IDS.last_sync), '2026-09-07T08:10:05+07:00');
        assert.equal(env.store.get('448710|C').qty, 0); // dòng về 0 → cập nhật 0
    });
    it('chưa có last_sync → chạy như FULL (có purge), thông điệp nêu rõ', async () => {
        const env = makeEnv();
        const r = await syncVnpostStock(env.db, { mode: 'incremental', provider: makeMockBtcom26({ stockPages: [P2] }).provider(), model: env.model, now: () => NOW });
        assert.equal(r.mode, 'full');
        assert.match(r.message, /Chưa có mốc last_sync/);
        assert.equal(env.purges.length, 1);
    });
    it('data_as_of < hôm nay 00:00 (+07) → HOÃN: không kéo, log deferred, sys.schedule 1 lần sau 30\', đếm defer', async () => {
        const env = makeEnv({ settings: { [SETTING_IDS.last_sync]: '2026-09-06T08:00:00+07:00' } });
        const mock = makeMockBtcom26({ health: { data_as_of: '2026-09-06T21:00:00+07:00' }, stockPages: [P2] });
        const r = await syncVnpostStock(env.db, { mode: 'incremental', provider: mock.provider(), model: env.model, now: () => NOW });
        assert.equal(r.status, 'deferred');
        assert.match(r.message, /HOÃN/);
        assert.equal(mock.calls.filter((c) => c.path.endsWith('/outlets/stock')).length, 0);
        assert.equal(env.schedules.length, 1);
        assert.equal(env.schedules[0].name, RETRY_TASK_NAME);
        assert.equal(env.schedules[0].task, RETRY_TASK_SCRIPT);
        assert.equal(env.schedules[0].repeat, false);
        assert.equal(moment(env.schedules[0].start_date).diff(moment(NOW), 'minutes'), 30);
        assert.deepEqual(JSON.parse(env.settings.get(SETTING_IDS.defer)), { date: '2026-09-07', count: 1 });
        assert.equal(env.settings.get(SETTING_IDS.last_sync), '2026-09-06T08:00:00+07:00'); // không đổi
        // hoãn lần 2 → cập nhật dòng lịch cũ (kể cả đã COMPLETED lần trước — không tích tụ dòng), count 2
        env.schedules[0].status = 3; // COMPLETED sau khi runner chạy
        await syncVnpostStock(env.db, { mode: 'incremental', provider: mock.provider(), model: env.model, now: () => NOW });
        assert.equal(env.schedules.length, 1);
        assert.equal(env.schedules[0].status, 1); // READY lại
        assert.deepEqual(JSON.parse(env.settings.get(SETTING_IDS.defer)), { date: '2026-09-07', count: 2 });
    });
    it('hoãn quá 6 lần/ngày → không lên lịch nữa; force → vẫn kéo; full với data cũ → chạy kèm cảnh báo', async () => {
        const env = makeEnv({ settings: { [SETTING_IDS.last_sync]: '2026-09-06T08:00:00+07:00', [SETTING_IDS.defer]: JSON.stringify({ date: '2026-09-07', count: 6 }) } });
        const mock = makeMockBtcom26({ health: { data_as_of: '2026-09-06T21:00:00+07:00' }, stockPages: [P2] });
        const r = await syncVnpostStock(env.db, { mode: 'incremental', provider: mock.provider(), model: env.model, now: () => NOW });
        assert.equal(r.status, 'deferred');
        assert.equal(env.schedules.length, 0);
        assert.match(r.message, /không thử lại nữa/);
        const f = await syncVnpostStock(env.db, { mode: 'incremental', provider: mock.provider(), model: env.model, now: () => NOW, force: true });
        assert.equal(f.status, 'success');
        const full = await syncVnpostStock(env.db, { mode: 'full', provider: mock.provider(), model: env.model, now: () => NOW });
        assert.equal(full.status, 'success');
        assert.match(full.message, /Cảnh báo: data_as_of/);
    });
});

describe('C3 · lỗi giữa chừng / 429 / cấu hình', () => {
    it('trang 2 lỗi 500 liên tục → status error, last_sync KHÔNG đổi, trang 1 đã upsert vẫn còn, lỗi kèm request_id', async () => {
        const env = makeEnv({ settings: { [SETTING_IDS.last_sync]: '2026-09-06T08:00:00+07:00' } });
        const mock = makeMockBtcom26({ stockPages: [P1, P2], scenario: { fail: [2, 3, 4, 5].map((at) => ({ at, status: 500, request_id: 'req_p2' })) } });
        const r = await syncVnpostStock(env.db, { mode: 'incremental', provider: mock.provider(), model: env.model, now: () => NOW });
        assert.equal(r.status, 'error');
        assert.equal(env.settings.get(SETTING_IDS.last_sync), '2026-09-06T08:00:00+07:00');
        assert.ok(env.store.has('448710|A'));
        assert.equal(env.logs[0].status, 'error');
        assert.equal(env.logs[0].errors[0].request_id, 'req_p2');
        assert.equal(env.logs[0].errors[0].page, 2);
    });
    it('429 ở trang 1 (kèm RateLimit-Reset) → chờ rồi tiếp, kết quả thành công', async () => {
        const env = makeEnv();
        const mock = makeMockBtcom26({ stockPages: [P1, P2], scenario: { fail: [{ at: 1, status: 429, once: true, reset: 3 }] } });
        const sleeps = [];
        const r = await syncVnpostStock(env.db, { mode: 'full', provider: mock.provider({ _sleep: async (ms) => { sleeps.push(ms); } }), model: env.model, now: () => NOW });
        assert.equal(r.status, 'success');
        assert.ok(sleeps.includes(3000));
        assert.equal(r.rows, 3);
    });
    it('has_more=true mà next_cursor rỗng → lỗi rõ (không lặp vô hạn)', async () => {
        const env = makeEnv();
        const mock = makeMockBtcom26({ stockPages: [{ outlets: [], page: { returned: 0, has_more: true, next_cursor: null } }] });
        // mock tự sinh next_cursor khi has_more; ép rỗng qua http wrapper
        const p = mock.provider();
        const orig = p._http; p._http = async (u, c) => { const r = await orig(u, c); if (r.data && r.data.page) r.data.page.next_cursor = null; return r; };
        const r = await syncVnpostStock(env.db, { mode: 'full', provider: p, model: env.model, now: () => NOW });
        assert.equal(r.status, 'error');
        assert.match(r.message, /next_cursor rỗng/);
    });
    it('sai key (401) → error fatal, không lên lịch, không đổi last_sync', async () => {
        const env = makeEnv();
        const r = await syncVnpostStock(env.db, { mode: 'incremental', provider: makeMockBtcom26({}).provider({ apiKey: 'sai' }), model: env.model, now: () => NOW });
        assert.equal(r.status, 'error');
        assert.equal(r.errors[0].status, 401);
        assert.equal(env.schedules.length, 0);
    });
    it('không có điểm VNPOST trong phạm vi → success, không gọi API', async () => {
        const env = makeEnv({ codes: [] });
        const mock = makeMockBtcom26({});
        const r = await syncVnpostStock(env.db, { mode: 'full', provider: mock.provider(), model: env.model, now: () => NOW });
        assert.equal(r.status, 'success');
        assert.equal(mock.calls.length, 0);
    });
});

describe('C3 · task file + rt.vnpost.stock.sync (model) + seed lịch', () => {
    it('tasks/vnpost-stock-sync.js: args "full" → mode full; khác → incremental; --by=… → triggered_by; thiếu provider → log error, không ném', async () => {
        const calls = []; const logs = [];
        const db = { app: { logger }, getModel: (n) => (n === 'rt.vnpost.stock' ? { run_sync: async (a) => { calls.push(a); return { ok: true, status: 'success', message: 'ok' }; } } : { write: async (a) => { logs.push(a); return a; } }) };
        await task.execute({ db, args: 'full --by=manual:admin' });
        await task.execute({ db, args: '' });
        assert.deepEqual(calls.map((c) => c.mode), ['full', 'incremental']);
        assert.equal(calls[0].triggered_by, 'manual:admin');
        assert.equal(calls[1].triggered_by, 'schedule');
        const db2 = { app: { logger }, getModel: (n) => (n === 'rt.vnpost.stock' ? { run_sync: async () => { throw new Error('Chưa tạo provider btcom26'); } } : { write: async (a) => { logs.push(a); return a; } }) };
        const r = await task.execute({ db: db2, args: 'incremental' });
        assert.equal(r.status, 'error');
        assert.match(logs[0].message, /provider/);
    });
    it('rt.vnpost.stock.run_sync: provider từ sys.service.provider; chưa tạo/chưa cấu hình → lỗi rõ; triggered_by manual:<user>; KHÔNG có method tên "sync" tự định nghĩa (giữ Model.sync của core)', async () => {
        const provider = makeMockBtcom26({ stockPages: [P2] }).provider();
        const env = makeEnv();
        const models = { 'sys.service.provider': { get_provider: async () => provider } };
        const db = Object.assign({}, env.db, { getModel: (n) => models[n] || env.db.getModel(n) });
        const m = new RtVnpostStock(db);
        m.context = { user: { id: 3, username: 'admin' } };
        m.scope_codes = env.model.scope_codes; m.upsert_rows = env.model.upsert_rows; m.purge_missing = env.model.purge_missing; m.purge_stale = env.model.purge_stale;
        const r = await m.run_sync({ mode: 'full', _now: () => NOW });
        assert.equal(r.status, 'success');
        assert.equal(env.logs[0].triggered_by, 'manual:admin');
        assert.ok(!Object.prototype.hasOwnProperty.call(RtVnpostStock.prototype, 'sync'), 'không được override Model.sync()');
        assert.ok(!('sync' in m.permissions()));
        models['sys.service.provider'] = { get_provider: async () => null };
        await assert.rejects(() => m.run_sync({ mode: 'full' }), /Chưa tạo provider btcom26/);
        models['sys.service.provider'] = { get_provider: async () => ({ isConfigured: () => false }) };
        await assert.rejects(() => m.run_sync({ mode: 'full' }), /chưa có baseUrl\/apiKey/);
    });
    it('queue_sync (nút web): không chạy trong HTTP — tạo dòng sys.schedule chạy ngay; đang có lượt running → từ chối', async () => {
        const env = makeEnv();
        const models = { 'sys.service.provider': { get_provider: async () => ({ isConfigured: () => true }) } };
        const db = Object.assign({}, env.db, { getModel: (n) => models[n] || env.db.getModel(n) });
        const m = new RtVnpostStock(db);
        m.context = { user: { id: 3, username: 'admin' } };
        const r = await m.queue_sync({ mode: 'full' });
        assert.equal(r.queued, true);
        assert.equal(env.schedules.length, 1);
        assert.match(env.schedules[0].task, /^route\/tasks\/vnpost-stock-sync\.js full --by=manual:admin$/);
        assert.equal(env.schedules[0].repeat, false);
        env.logs.push({ id: 5, status: 'running', started_at: new Date() });
        await assert.rejects(() => m.queue_sync({ mode: 'incremental' }), /Đang có lượt đồng bộ chạy/);
    });
    it('route.install seed 2 job sys.schedule (06:30 hằng ngày, CN 05:00) idempotent theo tên', async () => {
        const root = require('../');
        const rows = [];
        const db = { app: { logger }, getModel: (n) => (n === 'sys.schedule'
            ? { status: { READY: { id: 1 } }, first: async (d) => rows.find((r) => r.name === d[0][2]) || null, write: async (a) => { rows.push(a); return a; } }
            : { write: async () => ({}) }) };
        await root.install(db); await root.install(db);
        const jobs = rows.filter((r) => /VNPOST/.test(r.name));
        assert.equal(jobs.length, 2);
        assert.deepEqual(jobs.map((j) => [j.task, j.cron_string, j.repeat]), [
            ['route/tasks/vnpost-stock-sync.js incremental', '30 6 * * *', true],
            ['route/tasks/vnpost-stock-sync.js full', '0 5 * * 0', true],
        ]);
    });
});

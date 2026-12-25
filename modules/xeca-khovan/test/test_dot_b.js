/**
 * Đợt B (giao diện mới ứng dụng tài xế 1.3.0, duyệt 24/12/2026) — phần máy chủ, kiểm thử đơn vị (không cần cơ sở dữ liệu):
 *   B8 bước 10 tự động (lib/auto-transit.js): thiết lập mặc định tắt, ghi mốc bước 10 trong giao dịch bước 9, "Bắt đầu" tới muộn là đã làm (Q3);
 *   Q2 nhắc "đang về kho quá lâu": ngưỡng theo thiết lập (chưa đặt: 18 giờ như cũ; bật bước 10 tự động: 24 giờ);
 *   B9 trường thêm cho "Việc của tôi": tên hàng, số mặt hàng theo mã hàng, giờ xong của chính tài xế, tên điểm bàn giao tại bến.
 * Phần ghi thật trong transition.act chạy trên cặp bản thử 3713 / 3717 (báo cáo đợt B).
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const at = require('../lib/auto-transit');
const sla = require('../lib/sla');
const {S} = require('../lib/state-machine');

process.env.TZ = 'Asia/Ho_Chi_Minh';
const H = 3600 * 1000;
const settings = values => ({query: async (sql, p) => {
    assert.match(sql, /FROM res_setting WHERE id = \$1/);
    return p[0] in values ? {rowCount: 1, rows: [{_value: values[p[0]]}]} : {rowCount: 0, rows: []};
}});

describe('Đợt B — B8 bước 10 tự động (thiết lập mặc định tắt)', () => {
    it('should be off when the setting is missing or false, on only for an explicit true', async () => {
        assert.equal(await at.isOn(settings({})), false);
        assert.equal(await at.isOn(settings({[at.SETTING]: 'false'})), false);
        assert.equal(await at.isOn(settings({[at.SETTING]: 'true'})), true);
        const noTable = {query: async () => { const e = new Error('no table'); e.code = '42P01'; throw e; }};
        assert.equal(await at.isOn(noTable), false);
    });

    it('should apply only to leg 1 receive_handover into handed_over', () => {
        assert.equal(at.applies({leg: 1}, 'receive_handover', S.HANDED_OVER), true);
        assert.equal(at.applies({leg: 1}, 'receive_handover', S.HANDOVER_REFUSED), false);
        assert.equal(at.applies({leg: 2}, 'receive_handover', S.HANDED_OVER), false);
        assert.equal(at.applies({leg: 1}, 'start_transit', S.IN_TRANSIT), false);
    });

    it('Q3: should treat a late start_transit as done only when on and the request is already in transit', () => {
        assert.equal(at.isNoop({leg: 1, status: S.IN_TRANSIT}, 'start_transit', true), true);
        assert.equal(at.isNoop({leg: 1, status: S.IN_TRANSIT}, 'start_transit', false), false, 'tắt: như bản đang chạy (từ chối)');
        assert.equal(at.isNoop({leg: 1, status: S.AWAITING_STOCK_IN}, 'start_transit', true), false, 'trạng thái khác: vẫn từ chối');
        assert.equal(at.isNoop({leg: 1, status: S.IN_TRANSIT}, 'request_stock_in', true), false);
    });

    it('should write step 10 by "system" right after step 9, keep meta (status_at = receipt time) and return the in-transit row', async () => {
        const calls = [];
        const cps = [];
        const client = {query: async (sql, p) => {
            calls.push([sql.replace(/\s+/g, ' ').trim(), p]);
            return {rowCount: 1, rows: [{id: 'r1', status: S.IN_TRANSIT, version: 8, meta: {status_at: '2026-12-25T03:00:00.000Z'}}]};
        }};
        const updated = {id: 'r1', leg: 1, status: S.HANDED_OVER, version: 7, meta: {status_at: '2026-12-25T03:00:00.000Z'}};
        const now = new Date('2026-12-25T03:00:00.000Z');
        const out = await at.apply(client, {updated, now, uuid: () => 'cp10', insertCheckpoint: async (c, cp, lines) => cps.push([cp, lines])});
        assert.equal(calls.length, 1);
        assert.match(calls[0][0], /^UPDATE kv_request SET status = \$3, version = version \+ 1, updated_at = NOW\(\) WHERE id = \$1 AND version = \$2 AND status = \$4/);
        assert.doesNotMatch(calls[0][0], /meta/, 'không đổi meta');
        assert.deepEqual(calls[0][1], ['r1', 7, S.IN_TRANSIT, S.HANDED_OVER]);
        assert.equal(cps.length, 1);
        assert.deepEqual(cps[0][0], {id: 'cp10', request: 'r1', step: 10, action: 'start_transit', from_status: S.HANDED_OVER,
            to_status: S.IN_TRANSIT, actor: 'system', server_time: now.toISOString(), late_sync: false, photos: [], meta: {auto: true}});
        assert.deepEqual(cps[0][1], []);
        assert.equal(out.status, S.IN_TRANSIT);
        assert.equal(out.version, 8);
    });

    it('should leave the request as is when it already moved (no step 10 checkpoint)', async () => {
        const cps = [];
        const client = {query: async () => ({rowCount: 0, rows: []})};
        const updated = {id: 'r1', status: S.HANDED_OVER, version: 7};
        const out = await at.apply(client, {updated, now: new Date(), uuid: () => 'x', insertCheckpoint: async (...a) => cps.push(a)});
        assert.equal(out, updated);
        assert.equal(cps.length, 0);
    });

    it('should not emit a Lilog event for step 10 (start_transit has no event)', () => {
        assert.equal(require('../lib/state-machine').getAction(1, 'start_transit').event, null);
        assert.equal(require('../lib/state-machine').getAction(1, 'receive_handover').event, 'transport_request.handed_over');
    });
});

describe('Đợt B — Q2 nhắc "đang về kho quá lâu" theo thiết lập', () => {
    it('should default to 18 hours when off and 24 hours when on; a positive setting wins', async () => {
        assert.equal(await at.transitHours(settings({}), false), 18);
        assert.equal(await at.transitHours(settings({}), true), 24);
        assert.equal(await at.transitHours(settings({[at.HOURS_SETTING]: '30'}), true), 30);
        assert.equal(await at.transitHours(settings({[at.HOURS_SETTING]: '12,5'}), false), 12.5);
        assert.equal(await at.transitHours(settings({[at.HOURS_SETTING]: 'abc'}), true), 24);
        assert.equal(await at.transitHours(settings({[at.HOURS_SETTING]: '0'}), false), 18);
    });

    const req = {leg: 1, status: S.IN_TRANSIT, meta: {status_at: '2026-12-25T08:00:00+07:00'}};
    const due = (now, opts) => sla.evaluate(req, new Date(now), new Set(), opts).filter(d => d.rule === 'transit_18h');

    it('should keep the running behaviour without options (18 hours, same text)', () => {
        assert.equal(due('2026-12-26T01:59:00+07:00').length, 0);
        const d = due('2026-12-26T02:00:00+07:00');
        assert.equal(d.length, 1);
        assert.equal(d[0].text, 'Đang về kho quá 18 giờ');
    });

    it('should count 24 hours from receipt (status_at) when the threshold is 24', () => {
        assert.equal(due('2026-12-26T07:59:00+07:00', {transitHours: 24}).length, 0);
        const d = due('2026-12-26T08:00:00+07:00', {transitHours: 24});
        assert.equal(d.length, 1);
        assert.equal(d[0].text, 'Đang về kho quá 24 giờ');
        assert.equal(d[0].milestone, `${S.IN_TRANSIT}-${new Date('2026-12-25T08:00:00+07:00').toISOString()}`, 'mốc như cũ: không nhắc lặp');
        assert.equal(due('2026-12-26T08:00:00+07:00', {transitHours: 12.5})[0].text, 'Đang về kho quá 12,5 giờ');
    });

    it('should not change the static rule list (other modules read RULES)', () => {
        const r = sla.RULES.find(x => x.id === 'transit_18h');
        assert.equal(r.limit_ms, 18 * H);
        assert.equal(r.text, 'Đang về kho quá 18 giờ');
    });
});

describe('Đợt B — B9 trường thêm cho "Việc của tôi" (chỉ thêm)', () => {
    const KvRequest = require('../models/kv.request');
    const lines = [
        {request: 'r1', product_code: 'NRC36', product_name: 'Nước rửa chén 3,6kg', qty: 19, weight: 70},
        {request: 'r1', product_code: 'NRC36', product_name: 'Nước rửa chén 3,6kg', qty: 108, weight: 390},
        {request: 'r1', product_code: 'NRC36', product_name: 'Nước rửa chén 3,6kg', qty: 73, weight: 260},
        {request: 'r1', product_code: 'ST900', product_name: 'Sữa tắm 900ml', qty: 60, weight: 60},
        {request: 'r1', product_code: 'NRC75', product_name: 'Nước rửa chén 750g', qty: 180, weight: 135},
        ...['A', 'B', 'C', 'D', 'E'].map((c, i) => ({request: 'r2', product_code: c, product_name: `Hàng ${c}`, qty: 1, weight: i})),
    ];
    const pool = {query: async (sql, p) => {
        if (/FROM kv_request_line/.test(sql)) return {rows: lines.filter(l => p[0].includes(l.request))};
        if (/FROM kv_checkpoint/.test(sql)){
            assert.equal(p[1], 42, 'chỉ thao tác của chính tài xế');
            return {rows: [{request: 'r1', at: new Date('2026-12-25T09:30:00+07:00')}]};
        }
        if (/FROM kv_hub/.test(sql)) return {rows: [{id: 'h1', code: 'SN', name: 'Sao Nghệ', partner: 'Sao Nghệ', station_name: 'Bến xe Nước Ngầm'}]};
        throw new Error(sql);
    }};

    it('should name the heaviest product, count products by code (not lots), list at most 5 names, and the driver\'s last action time', async () => {
        const m = await KvRequest.prototype._jobExtras.call({pool}, [{id: 'r1'}, {id: 'r2'}, {id: 'r3'}], 42);
        assert.deepEqual(m.get('r1'), {main_product: 'Nước rửa chén 3,6kg', product_count: 3,
            product_names: ['Nước rửa chén 3,6kg', 'Nước rửa chén 750g', 'Sữa tắm 900ml'], my_done_at: '2026-12-25T02:30:00.000Z'});
        assert.equal(m.get('r2').product_count, 5);
        assert.deepEqual(m.get('r2').product_names, ['Hàng E', 'Hàng D', 'Hàng C', 'Hàng B', 'Hàng A']);
        assert.equal(m.get('r2').my_done_at, null);
        assert.deepEqual(m.get('r3'), {main_product: null, product_count: 0, product_names: [], my_done_at: null});
    });

    it('should add station_name to the hub (list and detail), keeping code / name / partner', async () => {
        const m = await KvRequest.prototype._hubsOf.call({pool}, [{hub: 'h1'}]);
        assert.deepEqual(m.get('h1'), {code: 'SN', name: 'Sao Nghệ', partner: 'Sao Nghệ', station_name: 'Bến xe Nước Ngầm'});
    });

    it('should skip the queries when there is nothing to list', async () => {
        const none = {query: async () => { throw new Error('không được gọi'); }};
        assert.equal((await KvRequest.prototype._jobExtras.call({pool: none}, [], 1)).size, 0);
    });
});

describe('Đợt B — hai thiết lập mới có trên màn Quản trị, mặc định như bản đang chạy', () => {
    it('should register auto_start_transit = false and transit_hours = "-" on install', async () => {
        const written = [];
        const mod = require('../index');
        const db = {getModel: () => ({write: async s => { written.push(s); }}), pool: {query: async () => ({rows: [], rowCount: 0})},
            app: {logger: {info() {}, warn() {}, error() {}}}, hasModel: () => false};
        await mod.install(db).catch(() => {});
        const byId = Object.fromEntries(written.map(s => [s.id, s]));
        assert.equal(byId[at.SETTING]._value, 'false');
        assert.equal(byId[at.HOURS_SETTING]._value, '-');
        for (const id of [at.SETTING, at.HOURS_SETTING]) assert.ok(byId[id].description.length < 200, id);
        // "-" (chưa đặt) → 18 giờ khi tắt, 24 giờ khi bật.
        assert.equal(await at.transitHours(settings({[at.HOURS_SETTING]: '-'}), false), 18);
        assert.equal(await at.transitHours(settings({[at.HOURS_SETTING]: '-'}), true), 24);
    });
});

describe('Đợt B đặt lên ycbs03.3 — giữ cả tin tổng hợp Zalo 12:00 lẫn bước 10 tự động', () => {
    it('should register all four settings on install (two of the daily Zalo summary, two of step 10)', async () => {
        const written = [];
        const mod = require('../index');
        const zaloDaily = require('../lib/zalo-daily');
        const db = {getModel: () => ({write: async s => { written.push(s); }}), pool: {query: async () => ({rows: [], rowCount: 0})},
            app: {logger: {info() {}, warn() {}, error() {}}}, hasModel: () => false};
        await mod.install(db).catch(() => {});
        const byId = Object.fromEntries(written.map(s => [s.id, s]));
        assert.equal(byId[zaloDaily.SETTINGS.ENABLED]._value, 'false');
        assert.equal(byId[zaloDaily.SETTINGS.SENT]._value, '-');
        assert.equal(byId[at.SETTING]._value, 'false');
        assert.equal(byId[at.HOURS_SETTING]._value, '-');
    });

    it('should keep the 12:00 zalo_summary job in the worker and pass transitHours to the SLA scan', async () => {
        const worker = require('../worker');
        const added = [];
        worker.listen({redis: {}, app: {logger: {info() {}, warn() {}, error() {}}}, queue: name => ({name, on() {},
            process() {}, add: async data => { added.push({name, data}); }})});
        assert.equal(added.filter(a => a.name === 'kv-daily' && a.data && a.data.kind === worker.ZALO_SUMMARY).length, 1);
        assert.equal(added.filter(a => a.name === 'kv-daily' && !(a.data && a.data.kind)).length, 1, 'job 01:30 vẫn còn');
        const orig = at.transitHours;
        const seen = [];
        at.transitHours = async (pool, on) => { seen.push(on); return 24; };
        try {
            const db = {pool: {query: async () => ({rows: [], rowCount: 0})}, app: {logger: {info() {}, warn() {}, error() {}}}};
            await worker.runSla(db, new Date(), async () => {});
        } finally { at.transitHours = orig; }
        assert.equal(seen.length, 1, 'quét nhắc có đọc ngưỡng "đang về kho"');
    });
});

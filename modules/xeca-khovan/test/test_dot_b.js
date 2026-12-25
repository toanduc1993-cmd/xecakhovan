/**
 * Đợt B (giao diện mới ứng dụng tài xế 1.3.0, duyệt 24/12/2026) — phần máy chủ, kiểm thử đơn vị (không cần cơ sở dữ liệu):
 *   B8 bước 10 tự động (lib/auto-transit.js): thiết lập mặc định tắt, ghi mốc bước 10 trong giao dịch bước 9, "Bắt đầu" tới muộn là đã làm (Q3);
 *   Q2 nhắc "đang về kho quá lâu": ngưỡng theo thiết lập (chưa đặt: 18 giờ như cũ; bật bước 10 tự động: 24 giờ);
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

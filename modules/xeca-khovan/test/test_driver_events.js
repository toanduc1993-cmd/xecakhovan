const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const de = require('../lib/driver-events');
const {S, LEG} = require('../lib/state-machine');
const script = require('../scripts/ycbs03-send-driver-accepted');

describe('YCBS-03 Gói H — sự kiện tài xế XECA gửi Lilog (phương án A bước 4.3)', () => {
    it('should send driver_accepted when a leg-1 request enters hn_accepted (b6), nothing for leg 2 or other steps', () => {
        assert.equal(de.eventFor(LEG.HN_TO_SN, S.HN_ASSIGNED, S.HN_ACCEPTED), de.ACCEPTED);
        assert.equal(de.eventFor(LEG.SN_TO_POST, S.HN_ASSIGNED, S.HN_ACCEPTED), null);
        for (const [from, to] of [[S.SCHEDULED, S.HN_ASSIGNED], [S.HN_ASSIGNED, S.SCHEDULED], [S.HN_ACCEPTED, S.PICKED_UP],
            [S.HN_ACCEPTED, S.HN_ACCEPTED], [S.CONFIRMED, S.SCHEDULED]]){
            assert.equal(de.eventFor(LEG.HN_TO_SN, from, to), null, `${from} -> ${to}`);
        }
    });

    it('should send driver_released when the driver is removed or changed after b6 (back to confirmed / scheduled / assigned / waiting)', () => {
        for (const to of [S.WAITING_CONFIRM, S.CONFIRMED, S.SCHEDULED, S.HN_ASSIGNED]){
            assert.equal(de.eventFor(LEG.HN_TO_SN, S.HN_ACCEPTED, to), de.RELEASED, to);
        }
        assert.equal(de.eventFor(LEG.HN_TO_SN, S.HN_ACCEPTED, S.CANCELLED), null, 'huỷ đã có sự kiện riêng / do Lilog huỷ');
    });

    it('should be off by default and read the setting (true / 1 / bật)', async () => {
        const client = v => ({query: async (sql, p) => {
            assert.equal(p[0], 'xeca-khovan.lilog.driver_events');
            return v === undefined ? {rowCount: 0, rows: []} : {rowCount: 1, rows: [{_value: v}]};
        }});
        assert.equal(await de.isOn(client(undefined)), false);
        for (const v of ['false', '-', '', '0']) assert.equal(await de.isOn(client(v)), false, v);
        for (const v of ['true', 'TRUE', '1', 'bật']) assert.equal(await de.isOn(client(v)), true, v);
        assert.equal(await de.isOn({query: async () => { throw Object.assign(new Error('no table'), {code: '42P01'}); }}), false);
    });

    it('should backfill one driver_accepted per running leg-1 request from its latest b6 checkpoint; dry run writes nothing', async () => {
        const req = {id: 'r1', code: 'KV1-261201-00170', source_id: '41', source_system: 'lilog', source_inv_id: 9, leg: 1, status: S.HN_ACCEPTED};
        const cp = {step: 6, action: 'accept_hn', to_status: S.HN_ACCEPTED, actor: 'demo.taixe-xeca', server_time: '2026-12-01T09:00:00Z',
            client_time: null, late_sync: false, photos: ['x.jpg']};
        const run = async apply => {
            const calls = [];
            const client = {query: async (sql, p) => {
                calls.push({sql, p});
                if (/FROM kv_request r/.test(sql)) return {rows: [req]};
                if (/FROM kv_checkpoint/.test(sql)) return {rows: [cp]};
                if (/MAX\(seq\)/.test(sql)) return {rows: [{n: 3}]};
                return {rows: [], rowCount: 1};
            }};
            return {res: await de.backfill(client, {apply}), calls};
        };
        const dry = await run(false);
        assert.deepEqual(dry.res, {items: [{code: req.code, source_id: '41', seq: 3}], applied: false});
        assert.ok(!dry.calls.some(c => /INSERT INTO kv_outbox/.test(c.sql)));
        assert.match(dry.calls[0].sql, /shipped_report_no, 0\) = 0/);
        assert.match(dry.calls[0].sql, /NOT EXISTS \(SELECT 1 FROM kv_outbox o WHERE o.request = r.id AND o.event_type = \$3\)/);
        assert.deepEqual(dry.calls[0].p, [1, S.HN_ACCEPTED, de.ACCEPTED]);
        const wet = await run(true);
        const ins = wet.calls.find(c => /INSERT INTO kv_outbox/.test(c.sql));
        assert.equal(ins.p[2], de.ACCEPTED);
        const env = JSON.parse(ins.p[5]);
        assert.deepEqual([env.payload.source_id, env.payload.seq, env.payload.status, env.payload.actor, env.payload.photos],
            ['41', 3, S.HN_ACCEPTED, 'demo.taixe-xeca', undefined]);
        assert.equal(env.payload.occurred_at, '2026-12-01T09:00:00Z');
    });

    it('should only accept --apply / --yes in the backfill command', () => {
        assert.deepEqual(script.parseArgs([]), {apply: false, yes: false});
        assert.deepEqual(script.parseArgs(['--apply', '--yes']), {apply: true, yes: true});
        assert.throws(() => script.parseArgs(['--all']), /Tham số lạ: --all/);
        assert.match(script.report({items: [], applied: false}, false), /CHẠY THỬ[\s\S]*đang TẮT[\s\S]*cần gửi bù: 0/);
    });
});

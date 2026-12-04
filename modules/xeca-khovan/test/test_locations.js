/**
 * YCBS-03 đợt 3, Gói E phần 2 (mục 9.2.1) — cổng vị trí hàng kv.request.locations (lib/locations.js). Tệp mẫu câu trả lời
 * test/fixtures/dot3-goi-e/locations.json dùng chung với gói integ-XECA (gói đọc trong test/test_in_transit.js). XK_WRITE_FIXTURES=1 thì ghi lại.
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../lib/locations');
const sm = require('../lib/state-machine');
const auth = require('../auth');

const FIX = path.join(__dirname, 'fixtures', 'dot3-goi-e', 'locations.json');
const NOW = new Date('2026-12-04T08:00:00Z');
function pool(reqs){
    const calls = [];
    return {calls, query: async (sql, p) => {
        calls.push(sql.replace(/\s+/g, ' ').trim());
        if (/FROM kv_request r LEFT JOIN kv_hub/.test(sql)) return {rows: reqs.filter(r => p[1].includes(r.source_id))};
        if (/FROM res_party/.test(sql)) return {rows: [{id: 19, name: 'Nguyễn Văn Hải (XECA)', mobile: '0901000019'}, {id: 20, name: 'Phạm Văn Đức', mobile: '0901000020'}]
            .filter(x => p[0].includes(x.id)).map(({id, name}) => ({id, name}))};
        if (/FROM kv_checkpoint/.test(sql)) return {rows: [{request: 'r1', step: 7, server_time: new Date('2026-12-04T03:00:00Z')}]};
        if (/kv_holiday/.test(sql)) return {rows: []};
        return {rows: []};
    }};
}
const REQS = [
    {id: 'r1', code: 'KV1-261204-00336', leg: 1, status: sm.S.PICKED_UP, source_id: '104', hn_driver: 19, sn_driver: 20, hub_name: 'Kho Nghi Lộc', partner: 'Sao Nghệ',
        meta: {status_at: '2026-12-04T03:00:00Z'}, updated_at: new Date('2026-12-04T03:00:00Z')},
    {id: 'r2', code: 'KV2-261201-00321', leg: 2, status: sm.S.SHIPPED, source_id: '87', trip_driver: 20, hub_name: 'Kho Nghi Lộc', partner: 'Sao Nghệ',
        drop_point: {name: 'Bưu điện Cửa Lò'}, meta: {status_at: '2026-12-01T13:00:00Z'}, updated_at: new Date('2026-12-01T13:00:00Z')},
    {id: 'r3', code: 'KV1-261201-00335', leg: 1, status: sm.S.WAITING_CONFIRM, source_id: '200', hub_name: 'Kho Nghi Lộc', partner: 'Sao Nghệ',
        meta: {status_at: '2026-12-01T01:00:00Z'}, updated_at: new Date('2026-12-01T01:00:00Z')},
];

describe('Gói E phần 2 — cổng vị trí hàng', () => {
    it('bên đang giữ hàng theo chặng, trạng thái', () => {
        const h = (leg, status) => L.holderOf({leg, status});
        assert.deepEqual([h(1, sm.S.HN_ACCEPTED), h(1, sm.S.PICKED_UP), h(1, sm.S.HANDOVER_REFUSED), h(1, sm.S.IN_TRANSIT), h(1, sm.S.CLOSED)],
            ['warehouse', 'xeca_driver', 'xeca_driver', 'partner_driver', 'hub']);
        assert.deepEqual([h(2, sm.S.ASSIGNED), h(2, sm.S.SHIPPED), h(2, sm.S.DELIVERED), h(2, sm.S.RETURNED)], ['hub', 'partner_driver', 'post', 'hub']);
    });

    it('mỗi vận đơn: bước, trạng thái, bên giữ, họ tên (không số điện thoại), mốc gần nhất, cảnh báo chậm; vận đơn không có trên XECA ở missing', async () => {
        const r = await L.locations(pool(REQS), {source_ids: [104, '87', '200', '999']}, NOW);
        assert.deepEqual(r.items.map(i => [i.source_id, i.step, i.holder, i.holder_name]),
            [['104', 7, 'xeca_driver', 'Nguyễn Văn Hải (XECA)'], ['87', null, 'partner_driver', 'Phạm Văn Đức'], ['200', null, 'warehouse', 'Kho tổng BTCOM']]);
        assert.equal(r.items[0].last_at, '2026-12-04T03:00:00.000Z');
        assert.ok(r.items[2].warnings.some(w => /đối tác chưa xác nhận/.test(w)), 'chờ xác nhận quá 4 giờ làm việc');
        assert.deepEqual(r.missing, ['999']);
        assert.doesNotMatch(JSON.stringify(r), /0901|mobile|phone/, 'không có số điện thoại');
        if (process.env.XK_WRITE_FIXTURES){ fs.mkdirSync(path.dirname(FIX), {recursive: true}); fs.writeFileSync(FIX, JSON.stringify(r, null, 2) + '\n'); }
        assert.equal(fs.readFileSync(FIX, 'utf8'), JSON.stringify(r, null, 2) + '\n', 'tệp mẫu dùng chung với gói');
    });

    it('tối đa 200 vận đơn; 200 vận đơn: bốn câu truy vấn cho cả lô, trả lời dưới 2 giây', async () => {
        await assert.rejects(L.locations(pool([]), {source_ids: Array.from({length: 201}, (_, i) => i + 1)}), e => /Tối đa 200/.test([e.message].concat(e.details || []).join()));
        const many = Array.from({length: 200}, (_, i) => Object.assign({}, REQS[1], {id: `x${i}`, source_id: String(1000 + i)}));
        const p = pool(many);
        const t0 = Date.now();
        const r = await L.locations(p, {source_ids: many.map(x => x.source_id)}, NOW);
        assert.equal(r.items.length, 200);
        assert.ok(Date.now() - t0 < 2000);
        assert.ok(p.calls.length <= 4, `${p.calls.length} câu truy vấn`);
    });

    it('quyền: tài khoản dịch vụ Lilog (kv_b01_ingest), không mở cho người xem thường', () => {
        const KvRequest = require('../models/kv.request');
        assert.equal(KvRequest.prototype.permissions.call({}).locations, auth.INGEST.id);
    });
});

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { noteText, notesByVisit, notesByClientUuid } = require('../lib/visit_notes');
const { buildVisitDetailRows, visitDetailColumns, VISIT_DETAIL_BASE_COLUMNS } = require('../lib/reports');
const BtSalemanCheckin = require('../../btnet/models/bt.saleman.checkin');
const RtCustomerExt = require('../models/rt.customer.ext');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        log: async () => {}, publish: () => {},
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}

/* ===================== BE-1 · lib/visit_notes ===================== */
describe('Ghi chú viếng thăm · noteText (parse an toàn)', () => {
    it('payload OBJECT → lấy text; CHUỖI JSON → parse rồi lấy text', () => {
        assert.equal(noteText({ text: 'KH muốn thêm kệ' }), 'KH muốn thêm kệ');
        assert.equal(noteText('{"text":"Gửi báo giá","competitor_price":[{"product":"X","price":12000}]}'), 'Gửi báo giá');
    });
    it('CHỈ lấy text — bỏ qua competitor_price', () => {
        assert.equal(noteText({ competitor_price: [{ product: 'X', price: 1 }] }), '');
    });
    it('payload hỏng/rỗng/kiểu lạ → "" và KHÔNG ném lỗi', () => {
        assert.equal(noteText('{"text": hỏng json'), '');
        assert.equal(noteText(null), '');
        assert.equal(noteText(undefined), '');
        assert.equal(noteText(42), '');
        assert.equal(noteText({ text: 123 }), '123');
        assert.equal(noteText({ text: '  cắt khoảng trắng  ' }), 'cắt khoảng trắng');
    });
});

describe('Ghi chú viếng thăm · notesByVisit (BE-1)', () => {
    function makeDb(steps, counter) {
        return baseDb({
            'rt.visit.step': { search: async (dom) => { counter.n += 1; counter.dom = dom; return steps; } },
        });
    }
    it('gom đúng theo visit — payload chuỗi lẫn object đều đọc được', async () => {
        const counter = { n: 0 };
        const db = makeDb([
            { visit: 1, step: 'note', payload: '{"text":"note một"}' },
            { visit: 2, step: 'note', payload: { text: 'note hai' } },
            { visit: 3, step: 'note', payload: 'hỏng {json' },
        ], counter);
        const map = await notesByVisit(db, [1, 2, 3, 4]);
        assert.equal(map[1], 'note một');
        assert.equal(map[2], 'note hai');
        assert.equal(map[3], '');
        assert.equal(map[4], undefined);
    });
    it('100 visit → ĐÚNG 1 truy vấn (không N+1), lọc step=note', async () => {
        const counter = { n: 0 };
        const db = makeDb([], counter);
        const ids = Array.from({ length: 100 }, (_, i) => i + 1);
        await notesByVisit(db, ids);
        assert.equal(counter.n, 1);
        assert.ok(JSON.stringify(counter.dom).includes('"note"'));
    });
    it('danh sách rỗng → {} không query; lỗi DB → {} không ném', async () => {
        const counter = { n: 0 };
        assert.deepEqual(await notesByVisit(makeDb([], counter), []), {});
        assert.equal(counter.n, 0);
        const dbErr = baseDb({ 'rt.visit.step': { search: async () => { throw new Error('DB chết'); } } });
        assert.deepEqual(await notesByVisit(dbErr, [1]), {});
    });
});

describe('Ghi chú viếng thăm · notesByClientUuid (map check-in → visit)', () => {
    it('resolve visit theo client_uuid rồi trả {uuid: note} — 2 truy vấn tổng', async () => {
        let q = 0;
        const db = baseDb({
            'rt.visit': { search: async () => { q += 1; return [{ id: 10, client_uuid: 'u1' }, { id: 11, client_uuid: 'u2' }]; } },
            'rt.visit.step': { search: async () => { q += 1; return [{ visit: 10, payload: { text: 'ghi chú u1' } }]; } },
        });
        const map = await notesByClientUuid(db, ['u1', 'u2', 'u3']);
        assert.equal(map.u1, 'ghi chú u1');
        assert.equal(map.u2, '');
        assert.equal(map.u3, undefined);
        assert.equal(q, 2);
    });
    it('không uuid nào → {}; lỗi → {} không ném', async () => {
        assert.deepEqual(await notesByClientUuid(baseDb({}), []), {});
        const dbErr = baseDb({ 'rt.visit': { search: async () => { throw new Error('x'); } } });
        assert.deepEqual(await notesByClientUuid(dbErr, ['u1']), {});
    });
});

/* ===================== BE-2 · báo cáo viếng thăm cột Ghi chú ===================== */
describe('Ghi chú viếng thăm · báo cáo chi tiết (BE-2)', () => {
    it('VISIT_DETAIL_BASE_COLUMNS có cột cuối "Ghi chú" (thêm "Kết cục" + "Chủ hàng" → 16 cột)', () => {
        assert.equal(VISIT_DETAIL_BASE_COLUMNS.length, 16);
        assert.equal(VISIT_DETAIL_BASE_COLUMNS[15], 'Ghi chú');
        assert.equal(VISIT_DETAIL_BASE_COLUMNS[13], 'Kết cục');
        assert.equal(VISIT_DETAIL_BASE_COLUMNS[2], 'Chủ hàng'); // ngay sau "Nhân viên"
    });
    it('buildVisitDetailRows đổ ghi chú theo visit; không có → rỗng', () => {
        const rows = buildVisitDetailRows(
            [{ id: 1, customer: 5, checkin_at: new Date() }, { id: 2, customer: 5, checkin_at: new Date() }],
            { notesByVisit: { 1: 'KH muốn thêm kệ' } }
        );
        assert.equal(rows[0]['Ghi chú'], 'KH muốn thêm kệ');
        assert.equal(rows[1]['Ghi chú'], '');
    });
    it('visitDetailColumns (Excel) chứa Ghi chú trước các cột Ảnh', () => {
        const cols = visitDetailColumns([{ photos: ['a', 'b'] }]);
        assert.ok(cols.indexOf('Ghi chú') === 15); // sau khi thêm "Kết cục" + "Chủ hàng"
        assert.ok(cols.indexOf('Ảnh 1') > cols.indexOf('Ghi chú'));
    });
});

/* ===================== BE-3 · màn Check-in điểm bán ===================== */
describe('Ghi chú viếng thăm · bt.saleman.checkin.detail đổ note thật (BE-3)', () => {
    it('note lấy từ rt_visit_step qua client_uuid; không map được → giữ trống, không lỗi', async () => {
        const db = baseDb({
            'rt.visit': { search: async () => [{ id: 10, client_uuid: 'u1' }] },
            'rt.visit.step': { search: async () => [{ visit: 10, payload: { text: 'ghi chú thật' } }] },
        });
        const m = new BtSalemanCheckin(db);
        m.context = { user: { id: 1 } };
        m.search = async () => [
            { id: 1, client_uuid: 'u1', note: null },
            { id: 2, client_uuid: 'u9', note: null },
            { id: 3, client_uuid: null, note: 'note cũ nếu có' },
        ];
        const rows = await m.detail({});
        assert.equal(rows[0].note, 'ghi chú thật');
        assert.equal(rows[1].note, '');
        assert.equal(rows[2].note, 'note cũ nếu có');
    });
});

/* ===================== BE-4 · panel điểm bán tab Viếng thăm ===================== */
describe('Ghi chú viếng thăm · panel _recent_visits (BE-4)', () => {
    it('mỗi lần ghé kèm ghi chú thật từ rt_visit_step', async () => {
        const db = baseDb({
            'bt.saleman.checkin': { search: async () => [
                { checkin_at: new Date(), saleman_id_name: 'CVKD Bình', checkin_type: 'customer', client_uuid: 'u1', note: null },
                { checkin_at: new Date(), saleman_id_name: 'CVKD Bình', checkin_type: 'customer', client_uuid: 'u2', note: null },
            ] },
            'rt.visit': { search: async () => [{ id: 10, client_uuid: 'u1' }] },
            'rt.visit.step': { search: async () => [{ visit: 10, payload: '{"text":"Kệ hàng sắp hết"}' }] },
        });
        const m = new RtCustomerExt(db);
        m.context = { user: { id: 1 } };
        const rows = await m._recent_visits(115, 20);
        assert.equal(rows[0].note, 'Kệ hàng sắp hết');
        assert.equal(rows[1].note, '');
    });
});

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
    parseSegments, parseSegmentsFull, defaultGroupRefForBucket, segmentOfCustomer,
    resolveSegmentGroup, applySegmentGroup, BUCKET_KEYS,
} = require('../lib/segments');

/* ===================== Config: tương thích ngược + dạng mới ===================== */

describe('segments · parseSegmentsFull — đọc cả 2 dạng config', () => {
    it('dạng mảng cũ {"N2": ["BTNETSIBUON"]} → groups, default=null', () => {
        const f = parseSegmentsFull({ N2: ['BTNETSIBUON'] });
        assert.deepEqual(f.N2, { groups: ['BTNETSIBUON'], default: null });
        assert.deepEqual(f.N1, { groups: [], default: null });
    });
    it('dạng mới {"N2": {groups: [...], default: "..."}} → đọc đủ', () => {
        const f = parseSegmentsFull({ N2: { groups: ['BTNETSIBUON', 'GT2023'], default: 'BTNETSIBUON' } });
        assert.deepEqual(f.N2, { groups: ['BTNETSIBUON', 'GT2023'], default: 'BTNETSIBUON' });
    });
    it('string JSON + rác → an toàn', () => {
        const f = parseSegmentsFull('{"N1": {"groups": ["KA"], "default": "KA"}}');
        assert.deepEqual(f.N1.groups, ['KA']);
        assert.deepEqual(parseSegmentsFull('rác').N1, { groups: [], default: null });
    });
    it('parseSegments (API cũ) vẫn trả MẢNG cho cả 2 dạng — consumer cũ không vỡ', () => {
        assert.deepEqual(parseSegments({ N2: ['A', 'B'] }).N2, ['A', 'B']);
        assert.deepEqual(parseSegments({ N2: { groups: ['A', 'B'], default: 'A' } }).N2, ['A', 'B']);
    });
});

describe('segments · defaultGroupRefForBucket', () => {
    it('rổ đúng 1 nhóm → nhóm đó là mặc định (khớp cấu hình 1-1 hiện tại)', () => {
        const f = parseSegmentsFull({ N2: ['BTNETSIBUON'] });
        assert.equal(defaultGroupRefForBucket(f, 'N2'), 'BTNETSIBUON');
    });
    it('rổ nhiều nhóm + có default → dùng default', () => {
        const f = parseSegmentsFull({ N2: { groups: ['A', 'B'], default: 'B' } });
        assert.equal(defaultGroupRefForBucket(f, 'N2'), 'B');
    });
    it('rổ nhiều nhóm CHƯA đánh dấu → NÉM LỖI (không gán bừa nhóm đầu)', () => {
        const f = parseSegmentsFull({ N2: ['A', 'B'] });
        assert.throws(() => defaultGroupRefForBucket(f, 'N2'), /Phân khúc N2 chưa gán nhóm khách hàng mặc định/);
    });
    it('rổ rỗng → NÉM LỖI', () => {
        const f = parseSegmentsFull({});
        assert.throws(() => defaultGroupRefForBucket(f, 'N3'), /Phân khúc N3 chưa gán nhóm khách hàng/);
    });
    it('default không nằm trong groups → coi như chưa đánh dấu → lỗi', () => {
        const f = parseSegmentsFull({ N2: { groups: ['A', 'B'], default: 'XXX' } });
        assert.throws(() => defaultGroupRefForBucket(f, 'N2'), /chưa gán nhóm khách hàng mặc định/);
    });
});

describe('segments · segmentOfCustomer — suy rổ từ nhóm thực của KH', () => {
    const cfg = parseSegments({ N1: ['KA'], N2: ['BTNETSIBUON'], N3: ['BTNETSHOP', '77'], N4: ['BTNETMC'] });
    it('KH thuộc nhóm trong rổ → trả rổ (khớp theo mã hoặc id)', () => {
        assert.equal(segmentOfCustomer(cfg, ['BTNETSHOP', 'BTNET_PTH']), 'N3');
        assert.equal(segmentOfCustomer(cfg, [77]), 'N3'); // ref dạng id
        assert.equal(segmentOfCustomer(cfg, ['BTNETSIBUON']), 'N2');
    });
    it('không thuộc rổ nào → null (KHÔNG trả KHAC — để App hiểu là chưa phân khúc)', () => {
        assert.equal(segmentOfCustomer(cfg, ['BTNET_PTH', 'BTNET_HCPT']), null);
        assert.equal(segmentOfCustomer(cfg, []), null);
    });
});

/* ===================== DB-aware: resolve + HOÁN ĐỔI nhóm ===================== */

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function makeDb(fx) {
    const spy = { memberWrites: [], memberRemoves: [] };
    const models = {
        'res.setting': { readStr: async () => JSON.stringify(fx.cfg || {}) },
        'sale.customer.group': {
            first: async (d) => {
                const [field, , value] = d[0];
                return (fx.groups || []).find((g) => String(g[field]) === String(value)) || null;
            },
            search: async (d) => {
                // domain OR id IN / code IN như _resolve_segment_group_ids
                const flat = (Array.isArray(d) ? d : []).filter(Array.isArray);
                const ids = (flat.find((x) => x[0] === 'id') || [])[2] || [];
                const codes = (flat.find((x) => x[0] === 'code') || [])[2] || [];
                return (fx.groups || []).filter((g) => ids.includes(g.id) || codes.includes(g.code));
            },
        },
        'sale.customer.group.member': {
            search: async () => fx.members || [],
            write: async (a) => { spy.memberWrites.push(a); return a; },
            remove: async (d) => { spy.memberRemoves.push(d); return 1; },
        },
    };
    const db = {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; },
    };
    db._spy = spy;
    return db;
}
const GROUPS = [
    { id: 1, code: 'KA', name: 'Key account' },
    { id: 2, code: 'BTNETSIBUON', name: 'Sỉ buôn' },
    { id: 3, code: 'BTNETSHOP', name: 'Shop' },
    { id: 4, code: 'BTNETMC', name: 'MC' },
    { id: 9, code: 'BTNET_PTH', name: 'Vùng Phú Thọ' },
    { id: 10, code: 'BTNET_HCPT', name: 'Chiến dịch' },
];
const CFG_11 = { N1: ['KA'], N2: ['BTNETSIBUON'], N3: ['BTNETSHOP'], N4: ['BTNETMC'] };

describe('segments · resolveSegmentGroup (db)', () => {
    it('N2 → nhóm thực BTNETSIBUON (id thật)', async () => {
        const db = makeDb({ cfg: CFG_11, groups: GROUPS });
        const g = await resolveSegmentGroup(db, 'N2');
        assert.equal(g.id, 2);
        assert.equal(g.code, 'BTNETSIBUON');
    });
    it('bucket lạ → lỗi rõ ràng', async () => {
        const db = makeDb({ cfg: CFG_11, groups: GROUPS });
        await assert.rejects(() => resolveSegmentGroup(db, 'N9'), /không hợp lệ/);
    });
    it('ref không có nhóm thực → lỗi nêu tên ref', async () => {
        const db = makeDb({ cfg: { N2: ['KHONG_TON_TAI'] }, groups: GROUPS });
        await assert.rejects(() => resolveSegmentGroup(db, 'N2'), /KHONG_TON_TAI/);
    });
});

describe('segments · applySegmentGroup — CHỈ HOÁN ĐỔI nhóm phân khúc, GIỮ nhóm vùng/chiến dịch', () => {
    it('KH ở N3 + vùng + chiến dịch → đổi N2: gỡ ĐÚNG nhóm N3, thêm N2, VÙNG/CHIẾN DỊCH CÒN NGUYÊN', async () => {
        const db = makeDb({
            cfg: CFG_11, groups: GROUPS,
            members: [
                { customer: 5, customer_group: 3 },  // BTNETSHOP (N3) — phải gỡ
                { customer: 5, customer_group: 9 },  // BTNET_PTH (vùng) — GIỮ
                { customer: 5, customer_group: 10 }, // BTNET_HCPT (chiến dịch) — GIỮ
            ],
        });
        const r = await applySegmentGroup(db, 5, 'N2');
        assert.equal(r.group.code, 'BTNETSIBUON');
        // gỡ đúng 1 nhóm (BTNETSHOP id 3), KHÔNG đụng 9/10
        assert.equal(db._spy.memberRemoves.length, 1);
        assert.ok(JSON.stringify(db._spy.memberRemoves[0]).includes('"customer_group","=",3'));
        // thêm nhóm mới
        assert.deepEqual(db._spy.memberWrites, [{ customer: 5, customer_group: 2 }]);
    });
    it('KH ở "Khác" (nhóm ngoài rổ) → chọn N3: chỉ THÊM, không gỡ gì', async () => {
        const db = makeDb({ cfg: CFG_11, groups: GROUPS, members: [{ customer: 5, customer_group: 9 }] });
        await applySegmentGroup(db, 5, 'N3');
        assert.equal(db._spy.memberRemoves.length, 0);
        assert.deepEqual(db._spy.memberWrites, [{ customer: 5, customer_group: 3 }]);
    });
    it('idempotent: KH đã đúng nhóm đích → không gỡ, không thêm trùng', async () => {
        const db = makeDb({ cfg: CFG_11, groups: GROUPS, members: [{ customer: 5, customer_group: 2 }] });
        await applySegmentGroup(db, 5, 'N2');
        assert.equal(db._spy.memberRemoves.length, 0);
        assert.equal(db._spy.memberWrites.length, 0);
    });
});

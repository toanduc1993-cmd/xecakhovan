const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const mctx = require('../lib/member_context');

/**
 * Isolation 100% cho App Member — điểm chốt là lib/member_context: phân giải customer_id/nhóm/khu vực
 * TỪ user đăng nhập, KHÔNG nhận customer từ client. Test bằng fake db in-memory (không cần Postgres).
 */

// ---- Fake db: hỗ trợ first/search/findById với domain [[field, op, val]] (=, IN) ----
function matchRow(row, domain) {
    return (domain || []).every(([field, op, val]) => {
        const v = row[field];
        if (op === '=') return v === val || Number(v) === Number(val);
        if (op === 'IN') return Array.isArray(val) && val.map(Number).includes(Number(v));
        if (op === '<=') return new Date(v) <= new Date(val);
        return true;
    });
}
function makeModel(rows) {
    return {
        rows,
        async first(domain) { return rows.find((r) => matchRow(r, domain)) || null; },
        async search(domain) { return rows.filter((r) => matchRow(r, domain)); },
        async findById(id) { return rows.find((r) => Number(r.id) === Number(id)) || null; },
    };
}
function fakeDb(tables) {
    return { getModel: (id) => tables[id] || makeModel([]) };
}

// Dữ liệu: member A (user 10 → customer 1, nhóm 100), member B (user 20 → customer 2).
// Khu vực: R1 (id 1, storer 7), R2 (id 2). A thuộc R1; B thuộc R2. Bảng giá (R1,100)→sale_price 55.
function seed() {
    return fakeDb({
        'bt.member.account': makeModel([
            { id: 1, user_id: 10, customer_id: 1, group_id: 100, current_region_id: null },
            { id: 2, user_id: 20, customer_id: 2, group_id: 100, current_region_id: null },
        ]),
        'bt.member.region': makeModel([
            { id: 1, customer_id: 1, region_id: 1 },
            { id: 2, customer_id: 2, region_id: 2 },
        ]),
        'bt.region': makeModel([
            { id: 1, code: 'PT', name: 'Phú Thọ', status: 'active', storer_id: 7, warehouse_id: 3 },
            { id: 2, code: 'DN', name: 'Đà Nẵng', status: 'active', storer_id: 8, warehouse_id: 4 },
        ]),
        'bt.region.group.price': makeModel([
            { id: 1, region_id: 1, group_id: 100, sale_price_id: 55, from_date: '2020-01-01', to_date: null },
        ]),
    });
}

describe('member isolation · loadAccount', () => {
    it('user không phải member → ném lỗi (không lộ customer)', async () => {
        const db = seed();
        await assert.rejects(() => mctx.loadAccount(db, 999), /không phải thành viên|chưa được liên kết/i);
    });
    it('user member → đúng account của chính mình', async () => {
        const db = seed();
        const acc = await mctx.loadAccount(db, 10);
        assert.equal(acc.customer_id, 1);
    });
});

describe('member isolation · memberRegions chỉ trả khu vực được gán', () => {
    it('member A chỉ thấy R1, KHÔNG thấy R2 của member B', async () => {
        const db = seed();
        const regions = await mctx.memberRegions(db, 1);
        assert.deepEqual(regions.map((r) => r.id), [1]);
    });
});

describe('member isolation · resolveActiveRegion không leak khu vực lạ', () => {
    it('current_region_id trỏ khu vực NGOÀI phạm vi → fallback khu vực hợp lệ, không dùng khu vực lạ', async () => {
        const db = seed();
        const acc = { customer_id: 1, group_id: 100, current_region_id: 2 }; // R2 không thuộc A
        const { region } = await mctx.resolveActiveRegion(db, acc);
        assert.equal(region.id, 1); // ép về R1 của A, tuyệt đối không phải R2
    });
});

describe('member isolation · resolvePricing', () => {
    it('phân giải đúng sale_price + owner theo (khu vực × nhóm)', async () => {
        const db = seed();
        const region = { id: 1, name: 'Phú Thọ' };
        const p = await mctx.resolvePricing(db, { group_id: 100 }, region);
        assert.equal(p.sale_price_id, 55);
        assert.equal(p.owner_id, 7);
    });
    it('chưa cấu hình bảng giá (khu vực×nhóm) → ném lỗi, KHÔNG đoán giá', async () => {
        const db = seed();
        const region = { id: 2, name: 'Đà Nẵng' }; // không có dòng giá
        await assert.rejects(() => mctx.resolvePricing(db, { group_id: 100 }, region), /chưa có bảng giá/i);
    });
    it('member chưa gán nhóm → ném lỗi', async () => {
        const db = seed();
        await assert.rejects(() => mctx.resolvePricing(db, { group_id: null }, { id: 1, name: 'PT' }), /chưa được gán nhóm/i);
    });
});

describe('member isolation · fullContext trả đúng customer của user đăng nhập', () => {
    it('user A → customer 1 (không phải customer 2 của B)', async () => {
        const db = seed();
        const ctx = await mctx.fullContext(db, { id: 10 });
        assert.equal(ctx.customer_id, 1);
        assert.equal(ctx.sale_price_id, 55);
        assert.equal(ctx.owner_id, 7);
    });
});

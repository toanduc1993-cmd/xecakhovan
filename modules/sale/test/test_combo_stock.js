const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { comboAvailable } = require('../lib/combo_stock');

/* 63A VĐ-3 — tồn combo tính từ SP lẻ. Mock check_availability đếm số lần gọi
 * để chốt "gom 1 lần, không N+1". */
function makeDb(fx) {
    const calls = [];
    const db = {
        getModel: (n) => {
            if (n === 'product.combo') return { search: async () => fx.comboRows || [] };
            if (n === 'sale.order') {
                return {
                    check_availability: async (orderId, owner, ids) => {
                        calls.push({ orderId, owner, ids: [...ids].sort((a, b) => a - b) });
                        return fx.availability || {};
                    },
                };
            }
            throw new Error('no ' + n);
        },
    };
    return { db, calls };
}

describe('sale/lib/combo_stock · comboAvailable — tồn combo = min theo thành phần', () => {
    it('🔺 combo = 2×A + 3×B; A khả dụng 100, B khả dụng 60 → min(floor(100/2), floor(60/3)) = 20', async () => {
        const { db } = makeDb({
            comboRows: [
                { product: 50, item: 101, quantity: 2 },
                { product: 50, item: 102, quantity: 3 },
            ],
            availability: { 101: { instock: 100, pending: 0 }, 102: { instock: 60, pending: 0 } },
        });
        const r = await comboAvailable(db, [50], 73);
        assert.equal(r[50], 20);
    });
    it('🔺 KHẢ DỤNG, không phải tồn thô: A instock 100, pending 20 → tính trên 80 → floor(80/2) = 40', async () => {
        const { db } = makeDb({
            comboRows: [{ product: 50, item: 101, quantity: 2 }],
            availability: { 101: { instock: 100, pending: 20 } },
        });
        const r = await comboAvailable(db, [50], 73);
        assert.equal(r[50], 40);
    });
    it('🔺 một thành phần HẾT (khả dụng 0) → tồn combo = 0', async () => {
        const { db } = makeDb({
            comboRows: [
                { product: 50, item: 101, quantity: 2 },
                { product: 50, item: 102, quantity: 1 },
            ],
            availability: { 101: { instock: 100, pending: 0 }, 102: { instock: 5, pending: 5 } },
        });
        const r = await comboAvailable(db, [50], 73);
        assert.equal(r[50], 0);
    });
    it('khả dụng ÂM (pending vượt tồn) → chặn về 0, không ra tồn combo âm', async () => {
        const { db } = makeDb({
            comboRows: [{ product: 50, item: 101, quantity: 2 }],
            availability: { 101: { instock: 3, pending: 9 } },
        });
        const r = await comboAvailable(db, [50], 73);
        assert.equal(r[50], 0);
    });
    it('floor: 5×A, A khả dụng 9 → 1 combo (không bán combo lẻ)', async () => {
        const { db } = makeDb({
            comboRows: [{ product: 50, item: 101, quantity: 5 }],
            availability: { 101: { instock: 9, pending: 0 } },
        });
        const r = await comboAvailable(db, [50], 73);
        assert.equal(r[50], 1);
    });
    it('🔺 KHÔNG N+1: nhiều combo → check_availability đúng 1 LẦN với union item của mọi combo', async () => {
        const { db, calls } = makeDb({
            comboRows: [
                { product: 50, item: 101, quantity: 2 },
                { product: 50, item: 102, quantity: 3 },
                { product: 51, item: 102, quantity: 1 }, // 102 chung 2 combo
                { product: 51, item: 103, quantity: 4 },
            ],
            availability: {
                101: { instock: 10, pending: 0 },
                102: { instock: 12, pending: 0 },
                103: { instock: 8, pending: 0 },
            },
        });
        const r = await comboAvailable(db, [50, 51], 73);
        assert.equal(calls.length, 1); // gom 1 lần
        assert.deepEqual(calls[0].ids, [101, 102, 103]); // union, không trùng
        assert.equal(calls[0].owner, 73);
        assert.equal(r[50], Math.min(Math.floor(10 / 2), Math.floor(12 / 3))); // 4
        assert.equal(r[51], Math.min(Math.floor(12 / 1), Math.floor(8 / 4)));  // 2
    });
    it('combo không có thành phần / định mức hỏng (≤0) / thiếu owner → 0, không lỗi', async () => {
        const { db: dbEmpty } = makeDb({ comboRows: [] });
        assert.deepEqual(await comboAvailable(dbEmpty, [50], 73), { 50: 0 });

        const { db: dbBad } = makeDb({
            comboRows: [{ product: 50, item: 101, quantity: 0 }],
            availability: { 101: { instock: 100, pending: 0 } },
        });
        assert.equal((await comboAvailable(dbBad, [50], 73))[50], 0);

        const { db: dbNoOwner, calls } = makeDb({ comboRows: [{ product: 50, item: 101, quantity: 1 }] });
        assert.equal((await comboAvailable(dbNoOwner, [50], null))[50], 0);
        assert.equal(calls.length, 0); // không owner → không query tồn

        assert.deepEqual(await comboAvailable(dbEmpty, [], 73), {});
    });
});

/* ===== 63A BE-7 — explodeToBaseItems + comboAvailable trừ giỏ ===== */
const { explodeToBaseItems } = require('../lib/combo_stock');

function makeDb2(fx) {
    const db = {
        getModel: (n) => {
            if (n === 'product.combo') return { search: async () => fx.comboRows || [] };
            if (n === 'product') {
                return {
                    check_unit: async (product, unit) => {
                        const u = (fx.units || []).find((x) => x.product === product && x.unit === unit);
                        return u || false;
                    },
                };
            }
            if (n === 'res.unit') {
                // cùng chữ ký res.unit.to_base_quantity(unit, quantity) — mock nhân factor
                return { to_base_quantity: (u, q) => q * (u.factor || 1) };
            }
            throw new Error('no ' + n);
        },
    };
    return db;
}

describe('sale/lib/combo_stock · explodeToBaseItems — quy giỏ về SP lẻ ĐVCB, CỘNG DỒN', () => {
    it('🔺 cộng dồn nhiều combo dùng chung SP lẻ: 1×A(2 dầu) + 1×B(4 dầu) → dầu = 6 (một tổng, không rời từng dòng)', async () => {
        const db = makeDb2({
            comboRows: [
                { product: 50, item: 101, quantity: 2 }, // combo A = 2 dầu
                { product: 51, item: 101, quantity: 4 }, // combo B = 4 dầu
            ],
        });
        const d = await explodeToBaseItems(db, [
            { product: 50, quantity: 1 },
            { product: 51, quantity: 1 },
        ]);
        assert.equal(d.get(101), 6);
        assert.equal(d.size, 1);
    });
    it('trộn combo + SP thường trùng SP lẻ → vẫn cộng dồn chung', async () => {
        const db = makeDb2({
            comboRows: [{ product: 50, item: 101, quantity: 2 }],
        });
        const d = await explodeToBaseItems(db, [
            { product: 50, quantity: 3 },   // combo → 6 dầu
            { product: 101, quantity: 5 },  // mua lẻ 5 dầu
            { product: 101, quantity: 2 },  // dòng trùng → cộng tiếp
        ]);
        assert.equal(d.get(101), 13);
    });
    it('dòng có unit → quy đổi qua check_unit + to_base_quantity (cơ chế preview, không tự chế)', async () => {
        const db = makeDb2({
            comboRows: [],
            units: [{ product: 7, unit: 2, unit_rate: 1, unit_factor: 24, factor: 24 }],
        });
        const d = await explodeToBaseItems(db, [{ product: 7, quantity: 2, unit: 2 }]); // 2 thùng × 24
        assert.equal(d.get(7), 48);
    });
    it('dòng có unit SAI → ném lỗi rõ (dữ liệu hỏng, không đoán)', async () => {
        const db = makeDb2({ comboRows: [], units: [] });
        await assert.rejects(() => explodeToBaseItems(db, [{ product: 7, quantity: 2, unit: 99 }]), /sai đơn vị/);
    });
    it('bỏ qua dòng is_combo_item (dòng nở sẵn) + dòng quantity ≤ 0; giỏ rỗng → Map rỗng', async () => {
        const db = makeDb2({ comboRows: [] });
        const d = await explodeToBaseItems(db, [
            { product: 7, quantity: 5, is_combo_item: true },
            { product: 8, quantity: 0 },
        ]);
        assert.equal(d.size, 0);
        assert.equal((await explodeToBaseItems(db, [])).size, 0);
    });
});

describe('sale/lib/combo_stock · comboAvailable + usedBase — tồn combo trừ SP lẻ giỏ đã chiếm (Mức 2)', () => {
    it('🔺 dầu tồn 100, giỏ chiếm 100 (50×combo A 2 dầu) → combo B(4 dầu) còn 0, không phải 25', async () => {
        const { db } = makeDb({
            comboRows: [{ product: 51, item: 101, quantity: 4 }],
            availability: { 101: { instock: 100, pending: 0 } },
        });
        const used = new Map([[101, 100]]);
        const r = await comboAvailable(db, [51], 73, used);
        assert.equal(r[51], 0);
    });
    it('giỏ chiếm một phần → tồn combo tính trên phần còn lại', async () => {
        const { db } = makeDb({
            comboRows: [{ product: 51, item: 101, quantity: 4 }],
            availability: { 101: { instock: 100, pending: 10 } }, // khả dụng 90
        });
        const r = await comboAvailable(db, [51], 73, new Map([[101, 50]])); // còn 40
        assert.equal(r[51], 10);
    });
    it('không truyền usedBase → hành vi cũ nguyên vẹn', async () => {
        const { db } = makeDb({
            comboRows: [{ product: 51, item: 101, quantity: 4 }],
            availability: { 101: { instock: 100, pending: 0 } },
        });
        assert.equal((await comboAvailable(db, [51], 73))[51], 25);
    });
});

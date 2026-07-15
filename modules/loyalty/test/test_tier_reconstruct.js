const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { reconstruct, tierFor } = require('../lib/tier_reconstruct');

// Mock pg pool: định tuyến theo từ khoá trong SQL.
function makePool({ member, pts, tiers, txs }) {
    return {
        async query(sql) {
            const text = typeof sql === 'string' ? sql : sql.text;
            if (text.includes('FROM loyalty_member WHERE id')) return { rows: member ? [member] : [] };
            if (text.includes('DISTINCT t.point_type')) return { rows: pts };
            if (text.includes('FROM loyalty_tier')) return { rows: tiers };
            if (text.includes('FROM loyalty_point_transaction')) return { rows: txs };
            return { rows: [] };
        },
    };
}

const D = (s) => new Date(s);

describe('[TierReconstruct] tierFor', () => {
    const tiers = [{ id: 1, min_points: 100 }, { id: 2, min_points: 400 }, { id: 3, min_points: 800 }, { id: 4, min_points: 2000 }];
    it('should return null khi dưới ngưỡng thấp nhất', () => {
        assert.equal(tierFor(tiers, 99), null);
    });
    it('should return hạng có min_points lớn nhất <= ranking', () => {
        assert.equal(tierFor(tiers, 100), 1);
        assert.equal(tierFor(tiers, 1131), 3); // nhảy qua Bạc → Vàng
        assert.equal(tierFor(tiers, 2131), 4);
    });
});

describe('[TierReconstruct] reconstruct', () => {
    const baseTiers = [
        { id: 1, min_points: 100, ordering: 1 }, { id: 2, min_points: 400, ordering: 2 },
        { id: 3, min_points: 800, ordering: 3 }, { id: 4, min_points: 2000, ordering: 4 },
    ];

    it('should suy ra tiến trình null→Đồng→Vàng→Kim Cương từ sổ cái (điểm global theo customer)', async () => {
        const pool = makePool({
            member: { id: 1, owner: 38, customer: 1692 },
            pts: [{ point_type: 1, pt_owner: null }], // global
            tiers: baseTiers,
            txs: [
                { points: 60, created_at: D('2026-05-09T11:49:00Z'), yr: 2026 },
                { points: 60, created_at: D('2026-06-08T13:48:00Z'), yr: 2026 }, // ytd=120 → Đồng
                { points: 11, created_at: D('2026-06-08T14:31:00Z'), yr: 2026 }, // ytd=131
                { points: 1000, created_at: D('2026-06-08T14:50:00Z'), yr: 2026 }, // ytd=1131 → Vàng
                { points: 1000, created_at: D('2026-06-08T14:51:00Z'), yr: 2026 }, // ytd=2131 → Kim Cương
            ],
        });
        const ev = await reconstruct(pool, { memberId: 1 });
        assert.equal(ev.length, 3);
        assert.deepEqual(ev.map(e => [e.old_tier, e.new_tier]), [[null, 1], [1, 3], [3, 4]]);
        assert.equal(ev[0].member, 1);
        assert.equal(ev[0].point_type, 1);
    });

    it('should KHÔNG phát sinh sự kiện khi chưa từng đạt ngưỡng hạng', async () => {
        const pool = makePool({
            member: { id: 2, owner: 38, customer: 5 },
            pts: [{ point_type: 1, pt_owner: null }],
            tiers: baseTiers,
            txs: [{ points: 50, created_at: D('2026-05-01T00:00:00Z'), yr: 2026 }],
        });
        assert.deepEqual(await reconstruct(pool, { memberId: 2 }), []);
    });

    it('should reset YTD đầu năm → phát sinh downgrade về null tại 01/01', async () => {
        const pool = makePool({
            member: { id: 3, owner: 38, customer: 9 },
            pts: [{ point_type: 1, pt_owner: null }],
            tiers: baseTiers,
            txs: [
                { points: 500, created_at: D('2025-03-01T00:00:00Z'), yr: 2025 }, // → Bạc(400)
                { points: 50, created_at: D('2026-02-01T00:00:00Z'), yr: 2026 },  // sang năm: reset→null, rồi ytd=50 vẫn <100
            ],
        });
        const ev = await reconstruct(pool, { memberId: 3 });
        // 2025: null→Bạc(2); 2026 reset: Bạc→null tại 01/01
        assert.deepEqual(ev.map(e => [e.old_tier, e.new_tier]), [[null, 2], [2, null]]);
        assert.equal(new Date(ev[1].changed_at).toISOString().slice(0, 10), '2026-01-01');
    });

    it('should dùng MEMBER làm khoá khi điểm KHÔNG global (pt_owner != null)', async () => {
        let usedKeyCol = null;
        const pool = {
            async query(sql, vals) {
                const text = typeof sql === 'string' ? sql : sql.text;
                if (text.includes('FROM loyalty_member WHERE id')) return { rows: [{ id: 7, owner: 38, customer: 70 }] };
                if (text.includes('DISTINCT t.point_type')) return { rows: [{ point_type: 2, pt_owner: 38 }] };
                if (text.includes('FROM loyalty_tier')) return { rows: baseTiers };
                if (text.includes('FROM loyalty_point_transaction')) {
                    usedKeyCol = text.includes('member = $1') ? 'member' : (text.includes('customer = $1') ? 'customer' : '?');
                    return { rows: [{ points: 150, created_at: D('2026-04-01T00:00:00Z'), yr: 2026 }] };
                }
                return { rows: [] };
            },
        };
        const ev = await reconstruct(pool, { memberId: 7 });
        assert.equal(usedKeyCol, 'member'); // owner-specific → khoá theo member
        assert.deepEqual(ev.map(e => [e.old_tier, e.new_tier]), [[null, 1]]);
    });
});

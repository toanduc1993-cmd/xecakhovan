const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { POINT_KIND, is_rank } = require('../models/const');
const LoyaltyPointType = require('../models/loyalty.point.type');

/**
 * Hai luật của loại điểm sau khi tách điểm tiêu dùng / điểm xét hạng:
 *   1. kind='rank' ⇒ value_per_point phải rỗng (điểm xét hạng không tiêu được).
 *   2. Cấm đổi kind khi loại điểm ĐÃ có giao dịch — đổi kind là đổi ngữ nghĩa của
 *      toàn bộ sổ cái đã ghi.
 *
 * Cả hai phải đọc bản ghi hiện tại rồi merge: nhánh update của Model._write chỉ ghi
 * các cột có trong args, mà UI thường gửi một phần ({id, name}) — không merge thì
 * luật im lặng không chạy.
 */

// Dựng model thật nhưng chặn mọi truy cập DB — chỉ test _assert_kind.
function makeModel({ current = null, hasTx = false } = {}) {
    const db = {
        getModel: () => ({}),
        pool: {
            query: async () => ({ rows: hasTx ? [{ '?column?': 1 }] : [] }),
        },
    };
    const m = Object.create(LoyaltyPointType.prototype);
    m.pool = db.pool;
    m.db = db;
    m._search = async () => (current ? [current] : []);
    return m;
}

describe('[PointType] kind — giá trị hợp lệ', () => {
    it('mặc định spend khi tạo mới không truyền kind', async () => {
        const m = makeModel();
        const args = { code: 'abc', name: 'ABC' };
        await m._assert_kind(args, {});
        assert.equal(args.kind, POINT_KIND.SPEND);
    });

    it('từ chối giá trị ngoài spend/rank', async () => {
        const m = makeModel();
        await assert.rejects(
            () => m._assert_kind({ code: 'abc', kind: 'both' }, {}),
            /Phân loại điểm không hợp lệ/,
        );
    });

    it('giữ nguyên kind của bản ghi hiện tại khi args không có kind', async () => {
        // Ca quan trọng: UI gửi {id, name} — nếu không merge, kind bị coi là 'spend'
        // và luật value_per_point sẽ chạy sai.
        const m = makeModel({ current: { id: 1, kind: POINT_KIND.RANK, value_per_point: null } });
        const args = { id: 1, name: 'Đổi tên thôi' };
        await m._assert_kind(args, {});
        assert.equal(args.kind, POINT_KIND.RANK);
    });
});

describe('[PointType] kind=rank ⇒ value_per_point phải rỗng', () => {
    it('từ chối khi tạo mới rank kèm value_per_point', async () => {
        const m = makeModel();
        await assert.rejects(
            () => m._assert_kind({ code: 'x_xh', kind: POINT_KIND.RANK, value_per_point: 100 }, {}),
            /không được đặt giá trị quy đổi/,
        );
    });

    it('cho phép rank với value_per_point rỗng / 0', async () => {
        const m = makeModel();
        for (const v of [null, '', 0, undefined]) {
            const args = { code: 'x_xh', kind: POINT_KIND.RANK, value_per_point: v };
            await m._assert_kind(args, {});
            assert.equal(args.kind, POINT_KIND.RANK);
        }
    });

    it('bắt được cả khi value_per_point nằm ở bản ghi cũ, args chỉ đổi kind', async () => {
        const m = makeModel({ current: { id: 1, kind: POINT_KIND.SPEND, value_per_point: 100 } });
        await assert.rejects(
            () => m._assert_kind({ id: 1, kind: POINT_KIND.RANK }, {}),
            /không được đặt giá trị quy đổi/,
        );
    });
});

describe('[PointType] cấm đổi kind khi đã có giao dịch', () => {
    it('từ chối đổi spend → rank khi loại điểm đã có giao dịch', async () => {
        const m = makeModel({
            current: { id: 1, kind: POINT_KIND.SPEND, value_per_point: null },
            hasTx: true,
        });
        await assert.rejects(
            () => m._assert_kind({ id: 1, kind: POINT_KIND.RANK }, {}),
            /đã phát sinh giao dịch/,
        );
    });

    it('cho phép đổi kind khi chưa có giao dịch nào', async () => {
        const m = makeModel({
            current: { id: 1, kind: POINT_KIND.SPEND, value_per_point: null },
            hasTx: false,
        });
        const args = { id: 1, kind: POINT_KIND.RANK };
        await m._assert_kind(args, {});
        assert.equal(args.kind, POINT_KIND.RANK);
    });

    it('sửa tên (không đụng kind) vẫn cho phép dù đã có giao dịch', async () => {
        const m = makeModel({
            current: { id: 1, kind: POINT_KIND.RANK, value_per_point: null },
            hasTx: true,
        });
        const args = { id: 1, name: 'Tên mới' };
        await m._assert_kind(args, {});
        assert.equal(args.kind, POINT_KIND.RANK);
    });
});

describe('[PointType] is_rank', () => {
    it('chỉ true với kind === rank', () => {
        assert.equal(is_rank({ kind: 'rank' }), true);
        assert.equal(is_rank({ kind: 'spend' }), false);
        assert.equal(is_rank({}), false);
        assert.equal(is_rank(null), false);
        assert.equal(is_rank(undefined), false);
    });
});

/**
 * `rank_of` là dây ghép cặp DUY NHẤT giữa loại xét hạng và loại tiêu dùng — view
 * vw_loyalty_member_points dựa vào nó để gộp 2 loại điểm vào một dòng. Sai ở đây thì
 * màn thành viên ghép nhầm cặp hoặc mất cột hạng mà không có lỗi nào báo.
 */
describe('[PointType] rank_of — nối loại xét hạng với loại tiêu dùng', () => {
    // makeModel chỉ mock _search theo `current`; ở đây cần tra thêm bản ghi ĐÍCH.
    function makeModelWithTargets({ current = null, targets = {} } = {}) {
        const m = makeModel({ current });
        m._search = async (domains) => {
            const idDom = (domains || []).find(d => Array.isArray(d) && d[0] === 'id');
            const id = idDom ? idDom[2] : null;
            if (current && id === current.id) return [current];
            return targets[id] ? [targets[id]] : [];
        };
        return m;
    }

    it('loại tiêu dùng không được có rank_of', async () => {
        const m = makeModelWithTargets({});
        await assert.rejects(
            () => m._assert_kind({ code: 'abc', kind: POINT_KIND.SPEND, rank_of: 5 }, {}),
            /Chỉ loại điểm xét hạng mới nối được/,
        );
    });

    it('nối được với loại tiêu dùng cùng chủ hàng', async () => {
        const m = makeModelWithTargets({
            targets: { 5: { id: 5, kind: POINT_KIND.SPEND, owner: null } },
        });
        const args = { code: 'x_xh', kind: POINT_KIND.RANK, owner: null, rank_of: 5 };
        await m._assert_kind(args, {});
        assert.equal(args.rank_of, 5);
    });

    it('từ chối khi đích không tồn tại', async () => {
        const m = makeModelWithTargets({ targets: {} });
        await assert.rejects(
            () => m._assert_kind({ code: 'x_xh', kind: POINT_KIND.RANK, rank_of: 99 }, {}),
            /không tồn tại/,
        );
    });

    it('từ chối khi đích cũng là loại xét hạng', async () => {
        const m = makeModelWithTargets({
            targets: { 7: { id: 7, kind: POINT_KIND.RANK, owner: null } },
        });
        await assert.rejects(
            () => m._assert_kind({ code: 'x_xh', kind: POINT_KIND.RANK, rank_of: 7 }, {}),
            /không phải loại xét hạng khác/,
        );
    });

    it('từ chối khi khác chủ hàng — ghép chéo tenant', async () => {
        const m = makeModelWithTargets({
            targets: { 5: { id: 5, kind: POINT_KIND.SPEND, owner: 2 } },
        });
        await assert.rejects(
            () => m._assert_kind({ code: 'x_xh', kind: POINT_KIND.RANK, owner: 3, rank_of: 5 }, {}),
            /cùng chủ hàng/,
        );
    });

    it('từ chối tự nối với chính mình', async () => {
        const m = makeModelWithTargets({
            current: { id: 9, kind: POINT_KIND.RANK, owner: null, value_per_point: null },
        });
        await assert.rejects(
            () => m._assert_kind({ id: 9, kind: POINT_KIND.RANK, rank_of: 9 }, {}),
            /tự nối với chính nó/,
        );
    });

    it('đổi loại rank → spend thì xoá luôn rank_of', async () => {
        const m = makeModelWithTargets({
            current: { id: 9, kind: POINT_KIND.RANK, owner: null, value_per_point: null, rank_of: 5 },
        });
        const args = { id: 9, kind: POINT_KIND.SPEND };
        await m._assert_kind(args, {});
        assert.equal(args.rank_of, null);
    });
});

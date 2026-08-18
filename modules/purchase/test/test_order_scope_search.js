const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

/**
 * BUG PROD: lưu đơn mua ném "Cannot find pu.order with id N" — chỉ với MỘT SỐ user.
 *
 * pu.order._search lọc phạm vi NCC/chủ hàng bằng LEFT JOIN sang supplier_user /
 * wh_storer_user. Join nhân dòng: user bị gán TRÙNG (cùng party + cùng storer 2 dòng
 * trong wh_storer_user — bảng chưa có UNIQUE) làm 1 đơn trả về 2 bản ghi cùng id.
 * base.findById yêu cầu đúng 1 bản ghi (`records.length != 1`) nên ném "Cannot find"
 * dù đơn tồn tại và user CÓ quyền. Đọc/xem đơn vẫn chạy (lấy phần tử đầu) → lỗi chỉ
 * lộ ra ở pu.order.write() → findById(data.id).
 *
 * Fix: đổi sang semi-join IN_SUBQUERY — không nhân dòng dù dữ liệu phân quyền trùng.
 */

const core = require('template-core');
const { Model } = core.models;
const dbutils = require('template-core/db/utils');
const PurchaseOrder = require('../models/pu.order');

// Bắt tham số mà pu.order._search truyền xuống Model.prototype._search.
let captured;
let originalSearch;

beforeEach(() => {
    captured = null;
    originalSearch = Model.prototype._search;
    Model.prototype._search = async function (domains, options, extra) {
        captured = { domains, options, extra };
        return [];
    };
});

afterEach(() => {
    Model.prototype._search = originalSearch;
});

function ctx({ view_all_supplier = false, all_storer = false } = {}) {
    return {
        user: { id: 7, party_id: 30 },
        db: {
            getModel: (name) => {
                if (name === 'product.supplier') return { can_user_view_all: () => view_all_supplier };
                if (name === 'wh.storer') return { can_user_view_all: () => all_storer };
                throw new Error(`unexpected getModel(${name})`);
            },
        },
    };
}

const findDomain = (domains, field, op) =>
    domains.find(d => Array.isArray(d) && d[0] === field && d[1] === op);

describe('PurchaseOrder._search phạm vi NCC/chủ hàng', () => {
    it('should dùng semi-join thay vì LEFT JOIN khi user bị giới hạn phạm vi', async () => {
        await PurchaseOrder.prototype._search.call(ctx(), [['id', '=', 846]], {}, undefined);

        const joined = (captured.options.joins || []).map(j => j.to);
        assert.ok(!joined.includes('wh.storer.user'),
            'không được LEFT JOIN wh.storer.user — join này nhân dòng khi dữ liệu gán trùng');
        assert.ok(!joined.includes('supplier.user'),
            'không được LEFT JOIN supplier.user');

        assert.deepEqual(findDomain(captured.domains, 'owner', 'IN_SUBQUERY'), [
            'owner', 'IN_SUBQUERY',
            { table: 'wh_storer_user', column: 'storer', filter: [['party', '=', 30]] },
        ]);
        assert.deepEqual(findDomain(captured.domains, 'supplier', 'IN_SUBQUERY'), [
            'supplier', 'IN_SUBQUERY',
            { table: 'supplier_user', column: 'supplier', filter: [['user_id', '=', 7]] },
        ]);
    });

    it('should không thêm điều kiện phạm vi khi user xem được toàn bộ', async () => {
        await PurchaseOrder.prototype._search.call(
            ctx({ view_all_supplier: true, all_storer: true }), [['id', '=', 846]], {}, undefined);

        assert.equal(findDomain(captured.domains, 'owner', 'IN_SUBQUERY'), undefined);
        assert.equal(findDomain(captured.domains, 'supplier', 'IN_SUBQUERY'), undefined);
        assert.deepEqual(captured.options.joins, []);
    });

    it('should giữ nguyên join tìm theo sản phẩm (join này có distinct_on)', async () => {
        await PurchaseOrder.prototype._search.call(
            ctx({ view_all_supplier: true, all_storer: true }), [['product', 'ilike', 'SP01']], {}, undefined);

        assert.equal(captured.options.distinct_on, 'pu_order.id');
        assert.deepEqual((captured.options.joins || []).map(j => j.to), ['pu.order.line', 'product']);
    });

    it('should sinh WHERE dạng IN (SELECT ...) — không thể nhân dòng như JOIN', () => {
        const { text } = dbutils.evalPrefix([
            ['pu_order.owner', 'IN_SUBQUERY',
                { table: 'wh_storer_user', column: 'storer', filter: [['party', '=', 30]] }],
        ]);
        assert.match(text, /pu_order\.owner IN \(SELECT "storer" FROM "wh_storer_user" WHERE party = \$1\)/);
    });
});

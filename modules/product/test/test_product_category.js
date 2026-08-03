const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const ProductCategory = require('../models/product.category');

// Constructor có gọi db.getModel cho product.attribute / res.unit -> trả model rỗng là đủ:
// base Model chỉ đọc .columns và .tableName của model liên quan.
function build() {
    const stub = { columns: [], tableName: 'stub' };
    return new ProductCategory({
        pool: null,
        app: { logger: { debug() {} } },
        getModel: () => stub,
    });
}

describe('product.category — tìm kiếm trong dropdown', () => {
    it('should declare search fields so a remote dropdown can filter by keyword', () => {
        // Thiếu _query_search_fields thì base._search BỎ QUA options.q: ô tìm kiếm trả về 25 dòng
        // đầu bất kể người dùng gõ gì, nhìn như danh mục không tồn tại.
        assert.deepEqual(build()._query_search_fields, ['name', 'code']);
    });

    it('should search on the columns a user actually types', () => {
        const model = build();
        for (const col of model._query_search_fields) {
            assert.ok(model.fields[col], `_query_search_fields trỏ tới cột không có: ${col}`);
        }
    });
});

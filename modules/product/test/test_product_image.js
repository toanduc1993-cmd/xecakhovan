const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const ProductImage = require('../models/product.image');

/**
 * product.image — logic ảnh mặc định + đồng bộ product.image. Gọi trên prototype với `this` giả
 * (mock db/pool/storage) — không cần Postgres/MinIO.
 */
function makeSelf({ count = 0, defaultRow = null } = {}) {
    const writes = [];
    const productWrites = [];
    const self = Object.assign(Object.create(ProductImage.prototype), {
        context: undefined,
        log: { warn() {} },
        count: async () => count,
        write: async (a) => { writes.push(a); return { id: 1, is_default: a.is_default }; },
        first: async () => defaultRow,
        findById: async (id) => ({ id, product_id: 5 }),
        search: async () => [],
        pool: { query: async () => ({ rowCount: 0 }) },
        db: { getModel: () => ({ write: async (a) => { productWrites.push(a); } }) },
    });
    return { self, writes, productWrites };
}

describe('product.image.add', () => {
    it('ảnh ĐẦU TIÊN của SKU tự thành mặc định + sync product.image', async () => {
        const { self, writes, productWrites } = makeSelf({ count: 0, defaultRow: { url: 'u1' } });
        await ProductImage.prototype.add.call(self, 5, { url: 'u1', object_key: 'k1' });
        assert.equal(writes[0].is_default, true);
        assert.equal(writes[0].product_id, 5);
        assert.equal(productWrites[0].image, 'u1'); // đồng bộ cột product.image
    });

    it('ảnh THỨ HAI (không đánh dấu) KHÔNG thành mặc định, không sync', async () => {
        const { self, writes, productWrites } = makeSelf({ count: 1 });
        await ProductImage.prototype.add.call(self, 5, { url: 'u2', is_default: false });
        assert.equal(writes[0].is_default, false);
        assert.equal(productWrites.length, 0);
    });

    it('thiếu url → ném lỗi', async () => {
        const { self } = makeSelf();
        await assert.rejects(() => ProductImage.prototype.add.call(self, 5, {}), /url/i);
    });
});

describe('product.image.set_default', () => {
    it('đặt mặc định mới + đồng bộ product.image', async () => {
        const { self, writes, productWrites } = makeSelf({ defaultRow: { url: 'u3' } });
        await ProductImage.prototype.set_default.call(self, 9);
        assert.deepEqual(writes[0], { id: 9, is_default: true });
        assert.equal(productWrites[0].image, 'u3');
    });
});

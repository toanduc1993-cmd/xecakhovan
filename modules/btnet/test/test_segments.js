const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { BUCKET_KEYS, OTHER_KEY, parseSegments, splitRefs, allBucketRefs, bucketCatalog } = require('../lib/segments');

describe('segments · parseSegments', () => {
    it('parse JSON string → 4 rổ, loại trùng/rỗng, ép string', () => {
        const cfg = parseSegments('{"N1":["KA"," KA "],"N2":["MT",123],"N3":[],"BAD":["x"]}');
        assert.deepEqual(cfg.N1, ['KA']);            // trim + dedup
        assert.deepEqual(cfg.N2, ['MT', '123']);     // số ép về string
        assert.deepEqual(cfg.N3, []);
        assert.deepEqual(cfg.N4, []);                // luôn đủ 4 rổ
        assert.ok(!('BAD' in cfg));                  // bỏ key lạ
    });
    it('input rác/null → 4 rổ rỗng', () => {
        for (const bad of [null, undefined, '{bad', 42, '"x"']) {
            const cfg = parseSegments(bad);
            assert.deepEqual(Object.keys(cfg), BUCKET_KEYS);
            assert.ok(BUCKET_KEYS.every((k) => Array.isArray(cfg[k]) && cfg[k].length === 0));
        }
    });
});

describe('segments · splitRefs (mã vs id)', () => {
    it('tách số = id, còn lại = mã', () => {
        const { ids, codes } = splitRefs(['KA', '123', 'GT_TTH', '5']);
        assert.deepEqual(ids, [123, 5]);
        assert.deepEqual(codes, ['KA', 'GT_TTH']);
    });
});

describe('segments · allBucketRefs + bucketCatalog', () => {
    it('gộp toàn bộ ref N1–N4 (dedup) cho rổ Khác', () => {
        const cfg = parseSegments('{"N1":["KA"],"N2":["MT"],"N3":["KA"],"N4":["GT"]}');
        assert.deepEqual(allBucketRefs(cfg).sort(), ['GT', 'KA', 'MT']);
    });
    it('catalog = N1,N2,N3,N4 + Khác (nhãn cố định)', () => {
        const c = bucketCatalog();
        assert.deepEqual(c.map((x) => x.id), ['N1', 'N2', 'N3', 'N4', OTHER_KEY]);
        assert.equal(c[4].name, 'Khác');
        assert.equal(c[0].name, 'N1');
    });
});

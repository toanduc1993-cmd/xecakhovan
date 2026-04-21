const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parse, meta } = require('template-core/lib/pagination');

describe('pagination.parse', () => {
    it('should return defaults when query is empty', () => {
        const r = parse({});
        assert.equal(r.limit, 20);
        assert.equal(r.offset, 0);
    });
    it('should parse valid limit and offset', () => {
        const r = parse({ limit: '50', offset: '100' });
        assert.equal(r.limit, 50);
        assert.equal(r.offset, 100);
    });
    it('should clamp limit to MAX_LIMIT (200)', () => {
        const r = parse({ limit: '999' });
        assert.equal(r.limit, 200);
    });
    it('should fall back to default when limit <= 0', () => {
        assert.equal(parse({ limit: '0' }).limit, 20);
        assert.equal(parse({ limit: '-5' }).limit, 20);
    });
    it('should fall back to 0 when offset is negative', () => {
        assert.equal(parse({ offset: '-1' }).offset, 0);
    });
    it('should fall back to defaults on non-numeric input', () => {
        const r = parse({ limit: 'abc', offset: 'xyz' });
        assert.equal(r.limit, 20);
        assert.equal(r.offset, 0);
    });
});

describe('pagination.meta', () => {
    it('should return total, limit, offset', () => {
        const r = meta(100, 20, 40);
        assert.equal(r.total, 100);
        assert.equal(r.limit, 20);
        assert.equal(r.offset, 40);
    });
});

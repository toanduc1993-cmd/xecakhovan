const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const ctrl = require('../controller');

/**
 * B4 (13_DISPLAY_PHOTOS_GUIDE) — controller màn admin "Loại ảnh viếng thăm".
 * Mock req/res/db: kiểm validate (bỏ dòng rỗng, chặn key trùng/sai định dạng) + ghi đúng res.setting.
 */
function makeCtx(typesJson) {
    const writes = [];
    const settingMock = {
        readStr: async () => '[]',
        write: async (args) => { writes.push(args); return args; },
    };
    const req = {
        required: () => {},
        baseUrl: '/admin/route',
        body: { types_json: typesJson },
        db: { getModel: (n) => { if (n !== 'res.setting') throw new Error('no ' + n); return settingMock; } },
    };
    let redirected = null;
    const res = { redirect: (url) => { redirected = url; } };
    let nextErr = null;
    const next = (err) => { nextErr = err; };
    return { req, res, next, writes, get redirected() { return redirected; }, get nextErr() { return nextErr; } };
}

describe('B4 · controller display_photos_save', () => {
    it('parse hợp lệ: trim + lowercase key, bỏ dòng rỗng, ghi đúng res.setting + redirect', async () => {
        const ctx = makeCtx(JSON.stringify([
            { key: 'Storefront ', label: 'Ảnh trước cửa', required: true },
            { key: '', label: '', required: false },            // dòng rỗng → bỏ
            { key: 'after_display', label: 'Ảnh sau', required: false },
        ]));
        await ctrl.display_photos_save(ctx.req, ctx.res, ctx.next);
        assert.equal(ctx.nextErr, null, 'không lỗi');
        assert.equal(ctx.writes.length, 1, 'ghi đúng 1 lần');
        const w = ctx.writes[0];
        assert.equal(w.id, 'route.display_photo_types');
        assert.equal(w.datatype, 'json');
        assert.deepEqual(JSON.parse(w._value), [
            { key: 'storefront', label: 'Ảnh trước cửa', required: true, applies_to: 'both' }, // 2D: thiếu → both
            { key: 'after_display', label: 'Ảnh sau', required: false, applies_to: 'both' },
        ]);
        assert.equal(ctx.redirected, '/admin/route/settings/display-photos?saved=1');
    });

    it('chặn key trùng (không ghi)', async () => {
        const ctx = makeCtx(JSON.stringify([
            { key: 'a', label: 'A', required: true },
            { key: 'A', label: 'B', required: true },           // trùng sau khi lowercase
        ]));
        await ctrl.display_photos_save(ctx.req, ctx.res, ctx.next);
        assert.ok(ctx.nextErr instanceof Error);
        assert.match(ctx.nextErr.message, /trùng/);
        assert.equal(ctx.writes.length, 0);
    });

    it('chặn key sai định dạng (chỉ a-z,0-9,_)', async () => {
        const ctx = makeCtx(JSON.stringify([{ key: 'a b', label: 'X', required: true }]));
        await ctrl.display_photos_save(ctx.req, ctx.res, ctx.next);
        assert.ok(ctx.nextErr instanceof Error);
        assert.match(ctx.nextErr.message, /không hợp lệ/);
        assert.equal(ctx.writes.length, 0);
    });

    it('chặn thiếu nhãn khi đã có key', async () => {
        const ctx = makeCtx(JSON.stringify([{ key: 'a', label: '', required: true }]));
        await ctrl.display_photos_save(ctx.req, ctx.res, ctx.next);
        assert.ok(ctx.nextErr instanceof Error);
        assert.match(ctx.nextErr.message, /cả mã/);
        assert.equal(ctx.writes.length, 0);
    });

    it('types_json hỏng → lỗi "Dữ liệu không hợp lệ"', async () => {
        const ctx = makeCtx('{not-json');
        await ctrl.display_photos_save(ctx.req, ctx.res, ctx.next);
        assert.ok(ctx.nextErr instanceof Error);
        assert.match(ctx.nextErr.message, /không hợp lệ/);
        assert.equal(ctx.writes.length, 0);
    });

    it('danh sách rỗng hợp lệ → ghi [] (cho phép xoá hết)', async () => {
        const ctx = makeCtx(JSON.stringify([]));
        await ctrl.display_photos_save(ctx.req, ctx.res, ctx.next);
        assert.equal(ctx.nextErr, null);
        assert.equal(ctx.writes.length, 1);
        assert.deepEqual(JSON.parse(ctx.writes[0]._value), []);
    });
});

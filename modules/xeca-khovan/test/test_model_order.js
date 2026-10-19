/**
 * Thứ tự tạo bảng khi sync DB trống (core/db Db._ordered_models).
 * Hồi quy: dựng production 19/10/2026, `setup-db.sh` trên Cloud SQL trống lỗi
 * 'relation "kv_request" does not exist' — kv_request_line (khoá ngoại → kv_request) được tạo trước kv_request.
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Db = require('../../../core/db');

/** Db chưa kết nối, chỉ đăng ký model của module (không cần Postgres/Redis). */
function dbWith(modelFiles){
    const db = new Db({config: {}});
    db.models = [];
    const dir = path.join(__dirname, '..', 'models');
    for (const file of modelFiles) db.register(file, require(path.join(dir, file)));
    return db;
}

/** Db giả: mỗi model chỉ có fields.relationship / _depends_on. */
function fakeDb(spec){
    const db = {models: Object.keys(spec)};
    for (const [name, s] of Object.entries(spec)){
        const fields = {};
        for (const [col, dep] of Object.entries(s.rel || {})) fields[col] = {relationship: {model: dep}};
        db[name] = {name, fields, _depends_on: s.dependsOn};
    }
    return db;
}

const order = db => Db.prototype._ordered_models.call(db);
const before = (list, a, b) => assert.ok(list.indexOf(a) < list.indexOf(b), `${a} phải tạo trước ${b}: ${list.join(', ')}`);

describe('Db._ordered_models', () => {
    it('should create referenced tables first even when the referencing model has no _depends_on', () => {
        // Đúng hình dạng gây lỗi: kv.request có _depends_on, kv.request.line thì không.
        const list = order(fakeDb({
            'kv.trip': {},
            'kv.request': {dependsOn: ['kv.trip'], rel: {trip: 'kv.trip'}},
            'kv.request.line': {rel: {request: 'kv.request'}},
        }));
        before(list, 'kv.trip', 'kv.request');
        before(list, 'kv.request', 'kv.request.line');
    });

    it('should follow every kv_* foreign key on the real xeca-khovan models', () => {
        const files = require('../index').models;
        const db = dbWith(files);
        const list = order(db);
        assert.equal(list.length, files.length);
        for (const name of files){
            for (const [col, f] of Object.entries(db[name].fields)){
                const dep = f.relationship && (typeof f.relationship.model === 'string' ? f.relationship.model : f.relationship.model.name);
                if (dep && dep !== name && files.includes(dep)) before(list, dep, name, col);
            }
        }
    });

    it('should keep registration order for independent models and keep sys.log first', () => {
        const list = order(fakeDb({'res.unit': {}, 'a': {}, 'sys.log': {}, 'b': {}}));
        assert.deepEqual(list, ['sys.log', 'res.unit', 'a', 'b']);
    });

    it('should not loop forever on a dependency cycle', () => {
        const list = order(fakeDb({'x': {rel: {y: 'y'}}, 'y': {rel: {x: 'x'}}, 'z': {rel: {self: 'z'}}}));
        assert.deepEqual([...list].sort(), ['x', 'y', 'z']);
    });

    it('should ignore relationships to models that are not registered', () => {
        const list = order(fakeDb({'kv.trip': {rel: {driver: 'res.party'}}, 'kv.hub': {}}));
        assert.deepEqual(list, ['kv.trip', 'kv.hub']);
    });
});

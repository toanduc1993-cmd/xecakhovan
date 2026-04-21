const test = require('node:test');
const assert = require('node:assert/strict');
const { validateBody, validateParams, formatErrors } = require('../validation');

function mockRes() {
    const res = {};
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (payload) => { res.body = payload; return res; };
    return res;
}

const alwaysPass = Object.assign(() => true, { errors: null });
const alwaysFail = Object.assign(() => false, {
    errors: [{ instancePath: '/username', message: 'is required', params: {} }],
});

test('validateBody calls next() when validator passes', () => {
    let called = false;
    const mw = validateBody(alwaysPass);
    mw({ body: {} }, mockRes(), () => { called = true; });
    assert.equal(called, true);
});

test('validateBody returns 400 when validator fails', () => {
    const res = mockRes();
    let called = false;
    const mw = validateBody(alwaysFail);
    mw({ body: {} }, res, () => { called = true; });
    assert.equal(called, false);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.ok(Array.isArray(res.body.error.details));
});

test('validateParams returns 400 when validator fails', () => {
    const res = mockRes();
    let called = false;
    const mw = validateParams(alwaysFail);
    mw({ params: {} }, res, () => { called = true; });
    assert.equal(called, false);
    assert.equal(res.statusCode, 400);
});

test('validateParams calls next() when validator passes', () => {
    let called = false;
    const mw = validateParams(alwaysPass);
    mw({ params: {} }, mockRes(), () => { called = true; });
    assert.equal(called, true);
});

test('formatErrors returns empty array for null input', () => {
    assert.deepEqual(formatErrors(null), []);
});

test('formatErrors maps AJV error shape to {path, message, params}', () => {
    const formatted = formatErrors([
        { instancePath: '/username', message: 'is required', params: { missingProperty: 'username' } },
    ]);
    assert.equal(formatted.length, 1);
    assert.equal(formatted[0].path, '/username');
    assert.equal(formatted[0].message, 'is required');
    assert.deepEqual(formatted[0].params, { missingProperty: 'username' });
});

test('formatErrors falls back to dataPath (Ajv v6 compat)', () => {
    const formatted = formatErrors([{ dataPath: '.username', message: 'is required' }]);
    assert.equal(formatted[0].path, '.username');
});

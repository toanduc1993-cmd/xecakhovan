const test = require('node:test');
const assert = require('node:assert/strict');
const { validateLogin, validateRefreshToken, validateExecute, validateExecute2Params } = require('../schemas');

test('validateLogin accepts valid credentials', () => {
    assert.equal(validateLogin({ username: 'alice', password: 'secret123' }), true);
});

test('validateLogin accepts device field', () => {
    assert.equal(validateLogin({ username: 'alice', password: 'secret', device: 'abc-device-123' }), true);
});

test('validateLogin rejects missing username', () => {
    assert.equal(validateLogin({ password: 'secret' }), false);
});

test('validateLogin rejects missing password', () => {
    assert.equal(validateLogin({ username: 'alice' }), false);
});

test('validateLogin rejects non-string username', () => {
    assert.equal(validateLogin({ username: 123, password: 'x' }), false);
});

test('validateLogin rejects extra fields', () => {
    assert.equal(validateLogin({ username: 'a', password: 'b', admin: true }), false);
});

test('validateLogin rejects device shorter than 6 chars', () => {
    assert.equal(validateLogin({ username: 'a', password: 'b', device: 'abc' }), false);
});

test('validateLogin rejects username exceeding 100 chars', () => {
    assert.equal(validateLogin({ username: 'a'.repeat(101), password: 'b' }), false);
});

test('validateRefreshToken accepts valid payload', () => {
    assert.equal(validateRefreshToken({ refreshToken: '1.abcdef', device: 'device-123' }), true);
});

test('validateRefreshToken rejects missing fields', () => {
    assert.equal(validateRefreshToken({ refreshToken: 'x' }), false);
    assert.equal(validateRefreshToken({ device: 'x' }), false);
});

test('validateExecute accepts valid body', () => {
    assert.equal(validateExecute({ model: 'sale.order', method: 'search', args: [[], { limit: 10 }] }), true);
});

test('validateExecute rejects model with SQL-injection-ish chars', () => {
    assert.equal(validateExecute({ model: "sale.order'; DROP TABLE", method: 'search' }), false);
});

test('validateExecute rejects method starting with digit', () => {
    assert.equal(validateExecute({ model: 'sale.order', method: '9search' }), false);
});

test('validateExecute rejects method with non-word chars', () => {
    assert.equal(validateExecute({ model: 'sale.order', method: 'search-all' }), false);
});

test('validateExecute rejects missing model', () => {
    assert.equal(validateExecute({ method: 'search' }), false);
});

test('validateExecute rejects args over 20 items', () => {
    assert.equal(validateExecute({ model: 'sale.order', method: 'search', args: new Array(21).fill(0) }), false);
});

test('validateExecute2Params accepts kebab-case model (execute2 replaces - with .)', () => {
    assert.equal(validateExecute2Params({ model: 'sale-order', method: 'search' }), true);
});

test('validateExecute2Params accepts dotted model', () => {
    assert.equal(validateExecute2Params({ model: 'sale.order', method: 'read' }), true);
});

test('validateExecute2Params rejects invalid chars', () => {
    assert.equal(validateExecute2Params({ model: 'sale;drop', method: 'search' }), false);
});

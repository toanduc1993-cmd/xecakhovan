const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { wrap } = require('../../../services/circuit_breaker');

describe('Circuit breaker wrapper', () => {
    it('passes through successful calls unchanged', async () => {
        const fn = async (a, b) => a + b;
        const breaker = wrap(fn, { name: 'test.success', volumeThreshold: 3 });
        const result = await breaker.fire(2, 3);
        assert.equal(result, 5);
    });

    it('opens after enough failures and rejects fast', async () => {
        let calls = 0;
        const fn = async () => { calls++; throw new Error('boom'); };
        const breaker = wrap(fn, {
            name: 'test.failure',
            volumeThreshold: 3,
            errorThresholdPercentage: 50,
            resetTimeout: 5_000,
        });
        // Trigger failures beyond threshold
        for (let i = 0; i < 5; i++) {
            await breaker.fire().catch(() => {});
        }
        assert.ok(breaker.opened, 'breaker should be open after repeated failures');
        // Now further fires should reject without invoking fn
        const before = calls;
        await breaker.fire().catch(() => {});
        assert.equal(calls, before, 'open breaker must not invoke wrapped function');
    });

    it('reject carries EOPENBREAKER code when open', async () => {
        const fn = async () => { throw new Error('boom'); };
        const breaker = wrap(fn, {
            name: 'test.code',
            volumeThreshold: 3,
            errorThresholdPercentage: 50,
            resetTimeout: 5_000,
        });
        for (let i = 0; i < 5; i++) {
            await breaker.fire().catch(() => {});
        }
        try {
            await breaker.fire();
            assert.fail('should have rejected');
        } catch (err) {
            assert.equal(err.code, 'EOPENBREAKER');
        }
    });

    it('timeout error if wrapped function hangs past configured timeout', async () => {
        const fn = () => new Promise(() => {}); // never resolves
        const breaker = wrap(fn, { name: 'test.timeout', timeout: 50, volumeThreshold: 3 });
        await assert.rejects(() => breaker.fire(), /Timed out/);
    });
});

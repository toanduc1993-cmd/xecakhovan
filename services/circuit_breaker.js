const CircuitBreaker = require('opossum');

/**
 * Shared circuit breaker wrapper for outbound HTTP calls.
 *
 * Why: external APIs (btcom-v3, nhanhvn, dms, mro) can hang, rate-limit, or
 * intermittently fail. Without a breaker, one slow dependency backs up the entire
 * event loop and starves our own request handlers.
 *
 * Behavior:
 *   - Opens after N consecutive failures (default 5) within a rolling 30s window.
 *   - Rejects immediately with an "EOPENBREAKER" error while open.
 *   - Half-opens after `resetTimeout` to test recovery; closes on success.
 *
 * Usage:
 *   const breaker = wrap(fn, { name: 'btcom.v3.post' });
 *   await breaker.fire(arg1, arg2);
 */
function wrap(fn, options = {}) {
    const breaker = new CircuitBreaker(fn, {
        timeout: options.timeout || 30_000,
        errorThresholdPercentage: options.errorThresholdPercentage || 50,
        resetTimeout: options.resetTimeout || 30_000,
        volumeThreshold: options.volumeThreshold || 5,
        rollingCountTimeout: options.rollingCountTimeout || 30_000,
        name: options.name || 'anonymous',
    });
    if (options.logger) {
        breaker.on('open', () => options.logger.warn({breaker: breaker.name}, 'circuit opened'));
        breaker.on('halfOpen', () => options.logger.info({breaker: breaker.name}, 'circuit half-open'));
        breaker.on('close', () => options.logger.info({breaker: breaker.name}, 'circuit closed'));
        breaker.on('reject', () => options.logger.warn({breaker: breaker.name}, 'call rejected — breaker open'));
    }
    return breaker;
}

module.exports = { wrap, CircuitBreaker };

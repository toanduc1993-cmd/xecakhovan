const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { STATUS, findTransition, canTransition, getTargets } = require('../lib/order-state-machine');

describe('Order state machine — valid transitions', () => {
    it('should allow DRAFT → CONFIRMED', () => {
        assert.ok(canTransition(STATUS.DRAFT, STATUS.CONFIRMED));
    });
    it('should allow DRAFT → CANCELED', () => {
        assert.ok(canTransition(STATUS.DRAFT, STATUS.CANCELED));
    });
    it('should allow CONFIRMED → APPROVED', () => {
        assert.ok(canTransition(STATUS.CONFIRMED, STATUS.APPROVED));
    });
    it('should allow CONFIRMED → DRAFT (revert confirm)', () => {
        assert.ok(canTransition(STATUS.CONFIRMED, STATUS.DRAFT));
    });
    it('should allow APPROVED → CANCELED', () => {
        assert.ok(canTransition(STATUS.APPROVED, STATUS.CANCELED));
    });
    it('should allow ISSUED → SHIP_STARTED', () => {
        assert.ok(canTransition(STATUS.ISSUED, STATUS.SHIP_STARTED));
    });
    it('should allow SHIP_STARTED → SHIP_COMPLETED', () => {
        assert.ok(canTransition(STATUS.SHIP_STARTED, STATUS.SHIP_COMPLETED));
    });
    it('should allow SHIP_COMPLETED → COMPLETED', () => {
        assert.ok(canTransition(STATUS.SHIP_COMPLETED, STATUS.COMPLETED));
    });
    it('should allow SHIP_RETURNED → COMPLETED', () => {
        assert.ok(canTransition(STATUS.SHIP_RETURNED, STATUS.COMPLETED));
    });
    it('should allow SHIP_FAILED → COMPLETED', () => {
        assert.ok(canTransition(STATUS.SHIP_FAILED, STATUS.COMPLETED));
    });
    it('should allow REQUESTED → ISSUED', () => {
        assert.ok(canTransition(STATUS.REQUESTED, STATUS.ISSUED));
    });
    it('should allow ISSUED_PARTLY → ISSUED', () => {
        assert.ok(canTransition(STATUS.ISSUED_PARTLY, STATUS.ISSUED));
    });
});

describe('Order state machine — invalid transitions', () => {
    it('should reject DRAFT → COMPLETED (skip steps)', () => {
        assert.equal(canTransition(STATUS.DRAFT, STATUS.COMPLETED), false);
    });
    it('should reject COMPLETED → DRAFT (reverse to start)', () => {
        assert.equal(canTransition(STATUS.COMPLETED, STATUS.DRAFT), false);
    });
    it('should reject CANCELED → DRAFT (resurrect)', () => {
        assert.equal(canTransition(STATUS.CANCELED, STATUS.DRAFT), false);
    });
    it('should reject ISSUED → DRAFT (regress past confirm)', () => {
        assert.equal(canTransition(STATUS.ISSUED, STATUS.DRAFT), false);
    });
    it('should reject SHIP_COMPLETED → CANCELED (cancel after delivery)', () => {
        assert.equal(canTransition(STATUS.SHIP_COMPLETED, STATUS.CANCELED), false);
    });
    it('should reject same-status self-loop DRAFT → DRAFT', () => {
        assert.equal(canTransition(STATUS.DRAFT, STATUS.DRAFT), false);
    });
    it('should reject COMPLETED → CANCELED', () => {
        assert.equal(canTransition(STATUS.COMPLETED, STATUS.CANCELED), false);
    });
});

describe('findTransition — permission lookup', () => {
    it('should return correct perm for DRAFT → CONFIRMED', () => {
        const t = findTransition(STATUS.DRAFT, STATUS.CONFIRMED);
        assert.ok(t);
        assert.equal(t.perm, 'sale_order_confirm');
    });
    it('should return correct perm for DRAFT → CANCELED', () => {
        const t = findTransition(STATUS.DRAFT, STATUS.CANCELED);
        assert.ok(t);
        assert.equal(t.perm, 'sale_order_cancel');
    });
    it('should return correct perm for CONFIRMED → APPROVED', () => {
        const t = findTransition(STATUS.CONFIRMED, STATUS.APPROVED);
        assert.ok(t);
        assert.equal(t.perm, 'sale_order_approve');
    });
    it('should return null for invalid transition', () => {
        assert.equal(findTransition(STATUS.COMPLETED, STATUS.DRAFT), null);
    });
});

describe('getTargets', () => {
    it('should return 2 targets for DRAFT', () => {
        const targets = getTargets(STATUS.DRAFT);
        assert.ok(targets.includes(STATUS.CONFIRMED));
        assert.ok(targets.includes(STATUS.CANCELED));
        assert.equal(targets.length, 2);
    });
    it('should return 4 targets for SHIP_STARTED', () => {
        const targets = getTargets(STATUS.SHIP_STARTED);
        assert.equal(targets.length, 4);
        assert.ok(targets.includes(STATUS.SHIP_COMPLETED));
        assert.ok(targets.includes(STATUS.SHIP_RETURNED));
        assert.ok(targets.includes(STATUS.SHIP_PARTLY));
        assert.ok(targets.includes(STATUS.SHIP_FAILED));
    });
    it('should return empty array for COMPLETED (terminal)', () => {
        assert.deepEqual(getTargets(STATUS.COMPLETED), []);
    });
    it('should return empty array for CANCELED (terminal)', () => {
        assert.deepEqual(getTargets(STATUS.CANCELED), []);
    });
});

const STATUS = {
    DRAFT: 1,
    NEED_PURCHASE: 10,
    CONFIRMED: 20,
    APPROVED: 30,
    SPLITTED: 31,
    REQUESTED: 32,
    ISSUED_PARTLY: 40,
    ISSUED: 50,
    SHIP_STARTED: 60,
    SHIP_COMPLETED: 61,
    SHIP_RETURNED: 62,
    SHIP_PARTLY: 63,
    SHIP_FAILED: 64,
    COMPLETED: 80,
    CANCELED: 90,
};

const TRANSITIONS = [
    {from: STATUS.DRAFT,          to: STATUS.CANCELED,       perm: 'sale_order_cancel'},
    {from: STATUS.DRAFT,          to: STATUS.CONFIRMED,      perm: 'sale_order_confirm'},
    {from: STATUS.NEED_PURCHASE,  to: STATUS.ISSUED,         perm: 'sale_order_issued'},
    {from: STATUS.NEED_PURCHASE,  to: STATUS.CANCELED,       perm: 'sale_order_cancel'},
    {from: STATUS.NEED_PURCHASE,  to: STATUS.APPROVED,       perm: 'sale_order_approve'},
    {from: STATUS.CONFIRMED,      to: STATUS.NEED_PURCHASE,  perm: 'sale_order_approve'},
    {from: STATUS.CONFIRMED,      to: STATUS.CANCELED,       perm: 'sale_order_cancel'},
    {from: STATUS.CONFIRMED,      to: STATUS.APPROVED,       perm: 'sale_order_approve'},
    {from: STATUS.CONFIRMED,      to: STATUS.DRAFT,          perm: 'sale_order_confirm'},
    {from: STATUS.APPROVED,       to: STATUS.DRAFT,          perm: 'sale_order_approve'},
    {from: STATUS.SPLITTED,       to: STATUS.APPROVED,       perm: 'sale_order_approve'},
    {from: STATUS.REQUESTED,      to: STATUS.ISSUED,         perm: 'sale_order_issued'},
    {from: STATUS.REQUESTED,      to: STATUS.ISSUED_PARTLY,  perm: 'sale_order_issued'},
    {from: STATUS.ISSUED_PARTLY,  to: STATUS.ISSUED,         perm: 'sale_order_issued'},
    {from: STATUS.ISSUED,         to: STATUS.SHIP_STARTED,   perm: 'sale_order_complete'},
    {from: STATUS.ISSUED,         to: STATUS.SHIP_COMPLETED, perm: 'sale_order_complete'},
    {from: STATUS.SHIP_STARTED,   to: STATUS.SHIP_COMPLETED, perm: 'sale_order_complete'},
    {from: STATUS.SHIP_STARTED,   to: STATUS.SHIP_RETURNED,  perm: 'sale_order_complete'},
    {from: STATUS.SHIP_STARTED,   to: STATUS.SHIP_PARTLY,    perm: 'sale_order_complete'},
    {from: STATUS.SHIP_STARTED,   to: STATUS.SHIP_FAILED,    perm: 'sale_order_complete'},
    {from: STATUS.SHIP_PARTLY,    to: STATUS.SHIP_COMPLETED, perm: 'sale_order_complete'},
    {from: STATUS.SHIP_COMPLETED, to: STATUS.COMPLETED,      perm: 'sale_order_complete'},
    {from: STATUS.SHIP_RETURNED,  to: STATUS.COMPLETED,      perm: 'sale_order_complete'},
    {from: STATUS.SHIP_FAILED,    to: STATUS.COMPLETED,      perm: 'sale_order_complete'},
    {from: STATUS.REQUESTED,      to: STATUS.CANCELED,       perm: 'sale_order_cancel'},
    {from: STATUS.SPLITTED,       to: STATUS.CANCELED,       perm: 'sale_order_cancel'},
    {from: STATUS.APPROVED,       to: STATUS.CANCELED,       perm: 'sale_order_cancel'},
];

/**
 * Returns the transition object if the from→to pair is allowed, otherwise null.
 * @param {number} from
 * @param {number} to
 * @returns {{from, to, perm}|null}
 */
function findTransition(from, to) {
    return TRANSITIONS.find(t => t.from === from && t.to === to) || null;
}

/**
 * Returns true if the from→to transition exists in the allowed table.
 * Does NOT check permissions.
 * @param {number} from
 * @param {number} to
 * @returns {boolean}
 */
function canTransition(from, to) {
    return findTransition(from, to) !== null;
}

/**
 * Returns all valid target statuses reachable from the given status.
 * @param {number} from
 * @returns {number[]}
 */
function getTargets(from) {
    return TRANSITIONS.filter(t => t.from === from).map(t => t.to);
}

module.exports = { STATUS, TRANSITIONS, findTransition, canTransition, getTargets };

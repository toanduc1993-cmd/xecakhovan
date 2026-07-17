/**
 * Bỏ hẳn cột `wh_customer.route` — tuyến giao nay khai theo địa chỉ (tp_route_area).
 * Contract step của migration 1780000000004_tp-route-area.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.dropColumns('wh_customer', ['route'], { ifExists: true });
};

exports.down = (pgm) => {
    pgm.addColumns('wh_customer', {
        route: { type: 'integer' },
    });
};

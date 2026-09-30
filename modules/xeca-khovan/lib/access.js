/**
 * Cách ly dữ liệu yêu cầu vận chuyển (CLAUDE.md "Multi-tenant / cách ly", SPEC mục 9).
 *
 *  - kv_manage, kv_ops_xeca      : thấy tất cả.
 *  - kv_ops_3pl, kv_view         : chỉ chủ hàng được gán qua wh.storer.user.
 *  - kv_driver                   : chỉ việc được gán (hn_driver / sn_driver / tài xế chuyến).
 * Người dùng nhiều vai trò: hợp (OR) các phạm vi.
 */
const auth = require('../auth');
const {ROLE, LEG} = require('./state-machine');

/**
 * @param {object} user
 * @param {(perm:string)=>boolean} can
 * @param {number[]} owners chủ hàng được gán (đã tra wh.storer.user)
 * @param {string[]} driverTrips id chuyến mà user là tài xế
 * @returns {{all: true} | {owners: number[], party: number|null, trips: string[]}}
 */
function buildScope(user, can, owners, driverTrips){
    if (can(auth.MANAGE.id) || can(auth.OPS_XECA.id)){
        return {all: true};
    }
    const scope = {owners: [], party: null, trips: []};
    if (can(auth.OPS_3PL.id) || can(auth.VIEW.id)){
        scope.owners = owners || [];
    }
    if (can(auth.DRIVER.id) && user && user.party_id){
        scope.party = user.party_id;
        scope.trips = driverTrips || [];
    }
    return scope;
}

/** Chuyển phạm vi thành domain (tiền tố Odoo-style của ORM Lilog). */
function scopeDomains(scope){
    if (scope.all) return [];
    const conds = [];
    if (scope.owners.length) conds.push(['kv_request.owner', 'IN', scope.owners]);
    if (scope.party){
        conds.push(['kv_request.hn_driver', '=', scope.party]);
        conds.push(['kv_request.sn_driver', '=', scope.party]);
        if (scope.trips.length) conds.push(['kv_request.trip', 'IN', scope.trips]);
    }
    if (conds.length === 0){
        // Không có phạm vi nào -> không thấy gì.
        return [['kv_request.id', '=', '00000000-0000-0000-0000-000000000000']];
    }
    const out = [];
    for (let i = 0; i < conds.length - 1; i++) out.push('|');
    return out.concat(conds);
}

/** Kiểm tra một yêu cầu cụ thể có nằm trong phạm vi không (không cần DB). */
function inScope(scope, req){
    if (scope.all) return true;
    if (scope.owners.includes(req.owner)) return true;
    if (scope.party && (req.hn_driver === scope.party || req.sn_driver === scope.party)) return true;
    if (scope.trips.length && req.trip && scope.trips.includes(req.trip)) return true;
    return false;
}

/** Vai trò của user ĐỐI VỚI một yêu cầu cụ thể — dùng cho kiểm tra action. */
function rolesFor(user, can, req, tripDriver){
    const roles = [];
    const manage = can(auth.MANAGE.id);
    if (manage || can(auth.OPS_3PL.id)) roles.push(ROLE.OPS3);
    if (manage || can(auth.OPS_XECA.id)) roles.push(ROLE.OPSX);
    if (can(auth.DRIVER.id) && user && user.party_id){
        const p = user.party_id;
        // Được gán VÀ đúng loại tài xế mới có vai trò (gán nhầm loại cũng không thao tác được).
        const isXeca = can(auth.DRIVER_XECA.id);
        const is3pl = can(auth.DRIVER_3PL.id);
        if (isXeca && req.hn_driver === p) roles.push(ROLE.DRV_HN);
        if (is3pl && req.leg === LEG.HN_TO_SN && req.sn_driver === p) roles.push(ROLE.DRV_SN);
        if (is3pl && req.leg === LEG.SN_TO_POST && tripDriver && tripDriver === p) roles.push(ROLE.DRV_SN);
    }
    return roles;
}

const DRIVER_ROLES = [ROLE.DRV_HN, ROLE.DRV_SN];

/** Chỉ giữ vai trò tài xế (app tài xế chỉ hiện thao tác của tài xế, kể cả khi user còn vai trò vận hành). */
function driverRoles(roles){
    return roles.filter(r => DRIVER_ROLES.includes(r));
}

/** Phạm vi "việc của tôi": chỉ việc được gán cho tài xế (không gồm phạm vi theo chủ hàng của vận hành). */
function driverScope(user, trips){
    return {owners: [], party: (user && user.party_id) || null, trips: trips || []};
}

module.exports = {buildScope, scopeDomains, inScope, rolesFor, driverRoles, driverScope, DRIVER_ROLES};

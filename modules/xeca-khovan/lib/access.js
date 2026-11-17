/**
 * Cách ly dữ liệu yêu cầu vận chuyển (CLAUDE.md "Multi-tenant / cách ly", SPEC mục 9) và quyền thao tác (ADR XK-0009, SPEC §8b).
 *
 * Phạm vi xem:
 *  - kv_view_all : thấy tất cả.
 *  - kv_view     : chỉ chủ hàng được gán qua wh.storer.user.
 *  - kv_driver   : chỉ việc được gán (hn_driver / sn_driver / tài xế chuyến).
 * Người dùng nhiều quyền: hợp (OR) các phạm vi.
 * Người được gán kho trung chuyển (kv_hub_user — SPEC §2c): chỉ trong các hub đó; kv_view / kv_view_all thì mọi chủ hàng của hub.
 *
 * Thao tác: quyền của action (kv_bNN_<action>) + phạm vi xem; bước tài xế thêm điều kiện là tài xế được giao (canAct).
 */
const auth = require('../auth');
const {ROLE, LEG, ACTIONS} = require('./state-machine');

// Quyền bước gom theo người THƯỜNG làm action (def.roles chỉ là mô tả) — dùng dựng role mặc định và suy loại tài xế, không để phân quyền.
const PERMS_BY_ROLE = {};
for (const def of Object.values(ACTIONS)){
    if (def.phase === 2) continue; // nghiệp vụ giai đoạn 2 (YCBS-01 D02): không vào role mặc định
    for (const r of def.roles){
        (PERMS_BY_ROLE[r] = PERMS_BY_ROLE[r] || []).push(auth.stepPermId(def));
    }
}

/**
 * @param {object} user
 * @param {(perm:string)=>boolean} can
 * @param {number[]} owners chủ hàng được gán (đã tra wh.storer.user)
 * @param {string[]} driverTrips id chuyến mà user là tài xế
 * @param {string[]} [hubs] kho trung chuyển user được gán (kv_hub_user) — có thì chỉ thấy trong các hub đó (SPEC §2c)
 * @returns {{all: true} | {owners: number[], party: number|null, trips: string[], hubs: string[], hubAll: boolean}}
 */
function buildScope(user, can, owners, driverTrips, hubs){
    hubs = hubs || [];
    const viewer = can(auth.VIEW.id) || can(auth.VIEW_ALL.id);
    if (!hubs.length && can(auth.VIEW_ALL.id)){
        return {all: true};
    }
    // Người của đối tác: mọi chủ hàng nhưng chỉ trong hub của mình (hubAll); còn lại theo chủ hàng như cũ.
    const scope = {owners: [], party: null, trips: [], hubs, hubAll: hubs.length > 0 && viewer};
    if (!hubs.length && can(auth.VIEW.id)){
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
    const NONE = [['kv_request.id', '=', '00000000-0000-0000-0000-000000000000']];
    const hubCond = scope.hubs && scope.hubs.length ? [['kv_request.hub', 'IN', scope.hubs]] : [];
    if (scope.hubAll) return hubCond;
    const conds = [];
    if (scope.owners.length) conds.push(['kv_request.owner', 'IN', scope.owners]);
    if (scope.party){
        conds.push(['kv_request.hn_driver', '=', scope.party]);
        conds.push(['kv_request.sn_driver', '=', scope.party]);
        if (scope.trips.length) conds.push(['kv_request.trip', 'IN', scope.trips]);
    }
    if (conds.length === 0){
        // Không có phạm vi nào -> không thấy gì.
        return NONE;
    }
    const out = [];
    for (let i = 0; i < conds.length - 1; i++) out.push('|');
    // Danh sách cấp ngoài là AND: (các phạm vi OR) AND hub thuộc hub được gán.
    return out.concat(conds, hubCond);
}

/** Kiểm tra một yêu cầu cụ thể có nằm trong phạm vi không (không cần DB). */
function inScope(scope, req){
    if (scope.all) return true;
    if (scope.hubs && scope.hubs.length && !scope.hubs.includes(req.hub)) return false;
    if (scope.hubAll) return true;
    if (scope.owners.includes(req.owner)) return true;
    if (scope.party && (req.hn_driver === scope.party || req.sn_driver === scope.party)) return true;
    if (scope.trips.length && req.trip && scope.trips.includes(req.trip)) return true;
    return false;
}

// Người thường làm action là tài xế: b4, b6–b11, b17–b19 (def.roles). App tài xế chỉ hiện nút của các action này.
const DRIVER_ROLES = [ROLE.DRV_HN, ROLE.DRV_SN];

function isDriverAction(def){
    return def.roles.some(r => DRIVER_ROLES.includes(r));
}

/**
 * Được làm action [def] không (ADR XK-0009, SPEC §8b.3): có quyền của action; bước tài xế thì thêm là tài xế ĐƯỢC GIAO đúng vị trí
 * ([assigned] = assignedRoles(...)). Bước vận hành chỉ kiểm quyền. Phạm vi xem kiểm riêng (inScope).
 */
function canAct(def, can, assigned){
    if (!can(auth.stepPermId(def))) return false;
    return !isDriverAction(def) || def.roles.some(r => (assigned || []).includes(r));
}

/**
 * Vị trí user ĐƯỢC GÁN trên yêu cầu (dữ liệu, không phải quyền): DRV_HN = hn_driver; DRV_SN = sn_driver (chặng 1) /
 * tài xế chuyến (chặng 2). Dùng đánh dấu "đã xem" thông báo việc và trả my_roles cho app.
 */
function assignedRoles(user, req, tripDriver){
    const p = user && user.party_id;
    if (!p) return [];
    const out = [];
    if (req.hn_driver === p) out.push(ROLE.DRV_HN);
    const snSlot = req.leg === LEG.HN_TO_SN ? req.sn_driver : tripDriver;
    if (snSlot && snSlot === p) out.push(ROLE.DRV_SN);
    return out;
}

/** Phạm vi "việc của tôi": chỉ việc được gán cho tài xế (không gồm phạm vi theo chủ hàng của vận hành). */
function driverScope(user, trips, hubs){
    return {owners: [], party: (user && user.party_id) || null, trips: trips || [], hubs: hubs || [], hubAll: false};
}

module.exports = {buildScope, scopeDomains, inScope, canAct, isDriverAction, assignedRoles, driverScope, DRIVER_ROLES, PERMS_BY_ROLE};

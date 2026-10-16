const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const access = require('../lib/access');
const auth = require('../auth');
const sm = require('../lib/state-machine');
const {ROLE} = sm;
const {DEFAULT_ROLES} = require('../lib/roles');

const can = (...perms) => p => perms.includes(p);

describe('KvRequest tenant isolation — scope', () => {
    it('should see everything only with kv_view_all', () => {
        assert.deepEqual(access.buildScope({party_id: 1}, can(auth.VIEW_ALL.id), [], []), {all: true});
        assert.notDeepEqual(access.buildScope({party_id: 1}, can(auth.MANAGE.id), [], []), {all: true}, 'kv_manage chỉ là quản trị cấu hình');
        assert.deepEqual(access.scopeDomains({all: true}), []);
    });

    it('should NOT return owner B requests when 3PL ops is mapped only to owner A', () => {
        const scope = access.buildScope({party_id: 5}, can(auth.VIEW.id, auth.KV_B03_CONFIRM.id), [101], []);
        assert.equal(access.inScope(scope, {owner: 101}), true);
        assert.equal(access.inScope(scope, {owner: 202}), false);
        assert.deepEqual(access.scopeDomains(scope), [['kv_request.owner', 'IN', [101]]]);
    });

    it('should NOT return any request for a user without scope', () => {
        const scope = access.buildScope({party_id: 5}, can(), [101], []);
        assert.equal(access.inScope(scope, {owner: 101}), false);
        const d = access.scopeDomains(scope);
        assert.equal(d.length, 1);
        assert.equal(d[0][0], 'kv_request.id');
    });

    it('should only show a driver the jobs assigned to them', () => {
        const scope = access.buildScope({party_id: 9}, can(auth.DRIVER.id), [101], ['trip-1']);
        assert.deepEqual(scope.owners, [], 'tài xế không có phạm vi theo chủ hàng');
        assert.equal(access.inScope(scope, {owner: 101, hn_driver: 9}), true);
        assert.equal(access.inScope(scope, {owner: 101, sn_driver: 9}), true);
        assert.equal(access.inScope(scope, {owner: 101, trip: 'trip-1'}), true);
        assert.equal(access.inScope(scope, {owner: 101, hn_driver: 8, sn_driver: 7, trip: 'trip-2'}), false);
        assert.deepEqual(access.scopeDomains(scope), ['|', '|',
            ['kv_request.hn_driver', '=', 9], ['kv_request.sn_driver', '=', 9], ['kv_request.trip', 'IN', ['trip-1']]]);
    });

    it('should OR scopes for a user holding several roles', () => {
        const scope = access.buildScope({party_id: 9}, can(auth.DRIVER.id, auth.VIEW.id), [101], []);
        assert.deepEqual(access.scopeDomains(scope), ['|', '|',
            ['kv_request.owner', 'IN', [101]], ['kv_request.hn_driver', '=', 9], ['kv_request.sn_driver', '=', 9]]);
    });
});

/** Quyền của một role mặc định (SPEC §8b.4). */
const role = name => can(...DEFAULT_ROLES.find(r => r.name === name).grants);
const action = (leg, name) => Object.values(sm.ACTIONS).find(a => a.leg === leg && a.name === name);

// SPEC §2c: nhiều đối tác cùng chạy hàng của MỘT chủ hàng — ranh giới đối tác là kho trung chuyển (kv_hub_user).
describe('Tenant isolation — kho trung chuyển (Sao Nghệ / Văn Minh)', () => {
    const SN = 'hub-sn';
    const VM = 'hub-vm';
    const reqSN = {owner: 101, hub: SN};
    const reqVM = {owner: 101, hub: VM};

    it('should NOT return Văn Minh requests to Sao Nghệ ops, even for the same owner', () => {
        const scope = access.buildScope({party_id: 5}, can(auth.VIEW.id), [101], [], [SN]);
        assert.equal(access.inScope(scope, reqSN), true);
        assert.equal(access.inScope(scope, reqVM), false);
        assert.deepEqual(access.scopeDomains(scope), [['kv_request.hub', 'IN', [SN]]]);
    });

    it('should see every owner of the assigned hub without storer mapping', () => {
        const scope = access.buildScope({party_id: 5}, can(auth.VIEW.id), [], [], [SN]);
        assert.equal(access.inScope(scope, {owner: 999, hub: SN}), true);
    });

    it('should keep the hub boundary even with kv_view_all', () => {
        const scope = access.buildScope({party_id: 5}, can(auth.VIEW_ALL.id), [], [], [SN]);
        assert.notDeepEqual(scope, {all: true});
        assert.equal(access.inScope(scope, reqVM), false);
    });

    it('should limit a hub driver to assigned jobs inside the hub', () => {
        const scope = access.buildScope({party_id: 9}, can(auth.DRIVER.id), [], [], [SN]);
        assert.equal(access.inScope(scope, {hub: SN, sn_driver: 9}), true);
        assert.equal(access.inScope(scope, {hub: VM, sn_driver: 9}), false, 'được gán nhầm sang hub khác vẫn không thấy');
        assert.equal(access.inScope(scope, {hub: SN, sn_driver: 8}), false);
        assert.deepEqual(access.scopeDomains(scope), ['|', ['kv_request.hn_driver', '=', 9], ['kv_request.sn_driver', '=', 9],
            ['kv_request.hub', 'IN', [SN]]]);
    });

    it('should keep the old scope for users without hub (XECA ops)', () => {
        assert.deepEqual(access.buildScope({party_id: 1}, can(auth.VIEW_ALL.id), [], [], []), {all: true});
        const scope = access.buildScope({party_id: 5}, can(auth.VIEW.id), [101], [], []);
        assert.equal(access.inScope(scope, reqVM), true);
        assert.equal(access.inScope(scope, reqSN), true);
    });
});

describe('KvRequest vị trí được gán (dữ liệu, không phải quyền)', () => {
    it('should report hn / sn / trip-driver slots of the user on a request', () => {
        assert.deepEqual(access.assignedRoles({party_id: 9}, {leg: 1, hn_driver: 9, sn_driver: 7}, null), [ROLE.DRV_HN]);
        assert.deepEqual(access.assignedRoles({party_id: 7}, {leg: 1, hn_driver: 9, sn_driver: 7}, null), [ROLE.DRV_SN]);
        assert.deepEqual(access.assignedRoles({party_id: 8}, {leg: 2, sn_driver: 8, trip: 't'}, 5), [], 'chặng 2 theo tài xế chuyến');
        assert.deepEqual(access.assignedRoles({party_id: 5}, {leg: 2, trip: 't'}, 5), [ROLE.DRV_SN]);
        assert.deepEqual(access.assignedRoles({}, {leg: 1, hn_driver: 9}, null), []);
    });
});

describe('KvRequest quyền theo bước (ADR XK-0009)', () => {
    it('should define one labelled permission per state-machine action', () => {
        const ids = new Set(Object.values(auth).map(p => p.id));
        for (const def of Object.values(sm.ACTIONS)){
            const id = auth.stepPermId(def);
            assert.ok(ids.has(id), `thiếu quyền ${id}`);
            assert.ok(auth.STEP_TEXT[id], `thiếu nhãn cho ${id}`);
        }
        assert.equal(auth.stepPermId(action(1, 'confirm')), 'kv_b03_confirm');
        assert.equal(auth.stepPermId(action(2, 'confirm')), 'kv_b15_confirm');
    });

    // Lý do của thay đổi: thủ kho đối tác chỉ được nhập kho b12, không xác nhận/từ chối b3 hay gom chuyến.
    it('should let a role holding only b12 stock in but NOT confirm b3', () => {
        const keeper = can(auth.VIEW.id, auth.KV_B12_STOCK_IN.id);
        assert.equal(access.canAct(action(1, 'stock_in'), keeper, []), true);
        assert.equal(access.canAct(action(1, 'confirm'), keeper, []), false);
        const permOk = d => access.canAct(d, keeper, []);
        assert.deepEqual(sm.availableActions({leg: 1, status: sm.S.AWAITING_STOCK_IN}, null, permOk), ['stock_in']);
        assert.deepEqual(sm.availableActions({leg: 1, status: sm.S.WAITING_CONFIRM}, null, permOk), []);
    });

    // 16/10/2026 (SPEC §8b.3): bước vận hành chỉ kiểm quyền; bước tài xế phải là tài xế được giao.
    it('should decide ops steps only by the action permission, whoever the user is', () => {
        const ops = can(auth.VIEW_ALL.id, auth.KV_B12_STOCK_IN.id, auth.KV_B03_CONFIRM.id);
        assert.equal(access.canAct(action(1, 'stock_in'), ops, []), true);
        assert.equal(access.canAct(action(1, 'confirm'), ops, []), true);
    });

    // Hồi quy KV1-261015-00025: tài xế Sao Nghệ bị gán nhầm thêm role tài xế XECA bấm b6–b8 thay tài xế XECA được giao.
    it('should NOT let a driver act on a driver step assigned to someone else, even with the permission', () => {
        const dual = can(...DEFAULT_ROLES.find(r => r.name === 'XECA - Tài xế XECA').grants,
            ...DEFAULT_ROLES.find(r => r.name === 'XECA - Tài xế đối tác').grants);
        const req = {leg: 1, hn_driver: 29, sn_driver: 22};
        const asSn = access.assignedRoles({party_id: 22}, req, null);
        assert.deepEqual(asSn, [ROLE.DRV_SN]);
        for (const name of ['accept_hn', 'pick_up', 'request_handover']){
            assert.equal(access.canAct(action(1, name), dual, asSn), false, name);
        }
        assert.equal(access.canAct(action(1, 'receive_handover'), dual, asSn), true, 'bước của chính mình vẫn làm được');
        const asHn = access.assignedRoles({party_id: 29}, req, null);
        assert.equal(access.canAct(action(1, 'pick_up'), dual, asHn), true);
    });

    it('should require the trip driver for leg-2 driver steps', () => {
        const SN = role('XECA - Tài xế đối tác');
        const req = {leg: 2, trip: 't'};
        assert.equal(access.canAct(action(2, 'ship'), SN, access.assignedRoles({party_id: 8}, req, 8)), true);
        assert.equal(access.canAct(action(2, 'ship'), SN, access.assignedRoles({party_id: 7}, req, 8)), false);
    });

    it('should show the driver app only driver steps, still filtered by permission', () => {
        const both = can(auth.KV_B09_RECEIVE_HANDOVER.id, auth.KV_B12_STOCK_IN.id);
        const permOk = d => access.canAct(d, both, [ROLE.DRV_SN]);
        assert.deepEqual(sm.availableActions({leg: 1, status: sm.S.AWAITING_HANDOVER}, access.DRIVER_ROLES, permOk), ['receive_handover']);
        assert.deepEqual(sm.availableActions({leg: 1, status: sm.S.AWAITING_STOCK_IN}, access.DRIVER_ROLES, permOk), [], 'b12 không phải bước tài xế');
    });
});

const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const access = require('../lib/access');
const auth = require('../auth');
const {ROLE} = require('../lib/state-machine');

const can = (...perms) => p => perms.includes(p);

describe('KvRequest tenant isolation — scope', () => {
    it('should see everything as kv_manage or kv_ops_xeca', () => {
        assert.deepEqual(access.buildScope({party_id: 1}, can(auth.MANAGE.id), [], []), {all: true});
        assert.deepEqual(access.buildScope({party_id: 1}, can(auth.OPS_XECA.id), [], []), {all: true});
        assert.deepEqual(access.scopeDomains({all: true}), []);
    });

    it('should NOT return owner B requests when 3PL ops is mapped only to owner A', () => {
        const scope = access.buildScope({party_id: 5}, can(auth.OPS_3PL.id), [101], []);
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
        const scope = access.buildScope({party_id: 9}, can(auth.DRIVER.id, auth.OPS_3PL.id), [101], []);
        assert.deepEqual(access.scopeDomains(scope), ['|', '|',
            ['kv_request.owner', 'IN', [101]], ['kv_request.hn_driver', '=', 9], ['kv_request.sn_driver', '=', 9]]);
    });
});

describe('KvRequest roles per request', () => {
    const XECA = can(auth.DRIVER.id, auth.DRIVER_XECA.id);
    const SN = can(auth.DRIVER.id, auth.DRIVER_3PL.id);

    it('should give driver roles only to the assigned party of the right driver type', () => {
        const req1 = {leg: 1, hn_driver: 9, sn_driver: 7};
        assert.deepEqual(access.rolesFor({party_id: 9}, XECA, req1, null), [ROLE.DRV_HN]);
        assert.deepEqual(access.rolesFor({party_id: 7}, SN, req1, null), [ROLE.DRV_SN]);
        assert.deepEqual(access.rolesFor({party_id: 6}, SN, req1, null), []);
    });

    it('should NOT let a Sao Nghệ driver act as XECA driver (and vice versa) even if assigned', () => {
        const req1 = {leg: 1, hn_driver: 9, sn_driver: 9};
        assert.deepEqual(access.rolesFor({party_id: 9}, SN, req1, null), [ROLE.DRV_SN]);
        assert.deepEqual(access.rolesFor({party_id: 9}, XECA, req1, null), [ROLE.DRV_HN]);
        assert.deepEqual(access.rolesFor({party_id: 9}, can(auth.DRIVER.id), req1, null), [], 'chỉ kv_driver (role cũ) không còn làm được gì');
    });

    it('should give leg-2 driver role to the Sao Nghệ trip driver only', () => {
        const req2 = {leg: 2, sn_driver: 7, trip: 't'};
        assert.deepEqual(access.rolesFor({party_id: 7}, SN, req2, 8), []);
        assert.deepEqual(access.rolesFor({party_id: 8}, SN, req2, 8), [ROLE.DRV_SN]);
        assert.deepEqual(access.rolesFor({party_id: 8}, XECA, req2, 8), []);
    });

    it('should not turn kv_manage into a driver', () => {
        const roles = access.rolesFor({party_id: 1}, can(auth.MANAGE.id), {leg: 1, hn_driver: 9}, null);
        assert.deepEqual(roles, [ROLE.OPS3, ROLE.OPSX]);
    });
});

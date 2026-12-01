const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const {buildScope, scopeDomains, inScope, loadScope, NONE} = require('../lib/statement-scope');
const {evalPrefix} = require('../../../core/db/utils');
const {DEFAULT_ROLES} = require('../lib/roles');
const auth = require('../auth');

const grantsOf = name => DEFAULT_ROLES.find(r => r.name === name).grants;
const canOf = grants => p => grants.includes(p);

const SN = {relation: 'xeca_partner', party: 'Sao Nghệ'};
const VM = {relation: 'xeca_partner', party: 'Văn Minh'};
const BT = {relation: 'btcom_xeca', party: '7'};
const UNKNOWN = {relation: 'xeca_partner', party: ''};
const OLD_NULL = {relation: 'xeca_partner', party: null};

/** Cơ sở dữ liệu giả: kho trung chuyển và chủ hàng được gán theo party. */
function fakePool({hubs = {}, owners = {}} = {}){
    return {query: async (sql, p) => {
        if (sql.startsWith('SELECT storer FROM wh_storer_user')) return {rows: (owners[p[0]] || []).map(storer => ({storer}))};
        if (/FROM kv_hub_user hu JOIN kv_hub h/.test(sql)) return {rows: (hubs[p[0]] || []).map(partner => ({partner}))};
        throw new Error('câu lệnh lạ: ' + sql);
    }};
}

describe('Phạm vi xem bảng kê (YCBS-03 §3.3 mục 3)', () => {
    it('should let a partner ops user (Vận hành đối tác) see only the statements of his own partner', () => {
        const s = buildScope(canOf(grantsOf('XECA - Vận hành đối tác')), {partners: ['Sao Nghệ']});
        assert.deepEqual(s, {btcom: [], partner: ['Sao Nghệ']});
        assert.equal(inScope(s, SN), true);
        assert.equal(inScope(s, VM), false, 'đối tác khác');
        assert.equal(inScope(s, BT), false, 'quan hệ XECA – BTCOM');
        assert.equal(inScope(s, UNKNOWN), false, 'bên chưa xác định chỉ Đối soát thấy');
        assert.equal(inScope(s, OLD_NULL), false);
    });

    it('should let a second partner see none of Sao Nghệ', () => {
        const s = buildScope(canOf(grantsOf('XECA - Đối tác xem')), {partners: ['Văn Minh']});
        assert.equal(inScope(s, SN), false);
        assert.equal(inScope(s, VM), true);
    });

    it('should let a BTCOM user see only the BTCOM statements of his owner', () => {
        const s = buildScope(canOf(grantsOf('XECA - BTCOM xem')), {owners: [7]});
        assert.equal(inScope(s, BT), true);
        assert.equal(inScope(s, {relation: 'btcom_xeca', party: '8'}), false);
        assert.equal(inScope(s, SN), false);
    });

    it('should let only Đối soát see everything; Quản trị sees no statement', () => {
        assert.deepEqual(buildScope(canOf(grantsOf('XECA - Đối soát'))), {all: true});
        const admin = buildScope(canOf(grantsOf('XECA - Quản trị')), {owners: [7], partners: ['Sao Nghệ']});
        assert.deepEqual(admin, {btcom: [], partner: []});
        assert.deepEqual(scopeDomains(admin), NONE);
    });

    it('should show nothing to a user holding the permission but not assigned to any hub / owner', () => {
        const s = buildScope(canOf(grantsOf('XECA - Vận hành đối tác')), {});
        assert.deepEqual(scopeDomains(s), NONE);
    });

    it('should translate the scope into an ORM filter: (relation AND party IN …) OR (…)', () => {
        const s = {btcom: ['7'], partner: ['Sao Nghệ']};
        const sql = evalPrefix([['kv_statement.period', '=', '2026-11']].concat(scopeDomains(s)));
        // ((relation = 'btcom_xeca' AND party = ANY(['7'])) OR (relation = 'xeca_partner' AND party = ANY(['Sao Nghệ']))) AND period = …
        assert.match(sql.text, /^\(\(kv_statement\.relation = \$\d AND kv_statement\.party = ANY\(\$\d\)\) OR \(kv_statement\.relation = \$\d AND kv_statement\.party = ANY\(\$\d\)\)\) AND kv_statement\.period = \$\d$/);
        assert.ok(sql.values.includes('btcom_xeca') && sql.values.includes('xeca_partner'));
        const one = evalPrefix(scopeDomains({btcom: [], partner: ['Sao Nghệ']}));
        assert.doesNotMatch(one.text, / OR /);
    });

    it('should load the scope from kv_hub_user / wh_storer_user', async () => {
        const pool = fakePool({hubs: {11: ['Sao Nghệ']}, owners: {12: [7]}});
        assert.deepEqual(await loadScope(pool, {party_id: 11}, canOf(grantsOf('XECA - Vận hành đối tác'))), {btcom: [], partner: ['Sao Nghệ']});
        assert.deepEqual(await loadScope(pool, {party_id: 12}, canOf(grantsOf('XECA - BTCOM xem'))), {btcom: ['7'], partner: []});
        assert.deepEqual(await loadScope(pool, {party_id: 99}, canOf(grantsOf('XECA - Đối tác xem'))), {btcom: [], partner: []});
        assert.deepEqual(await loadScope(pool, null, canOf(grantsOf('XECA - Đối soát'))), {all: true});
    });
});

describe('Quyền bảng kê theo vai trò (YCBS-03 §3.3 mục 4, quyết định 01/12/2026)', () => {
    it('should give Vận hành đối tác the partner statement permission (xem, xác nhận, khiếu nại)', () => {
        assert.ok(grantsOf('XECA - Vận hành đối tác').includes(auth.STATEMENT_PARTNER.id));
    });
    it('should keep Quản trị away from statements', () => {
        const g = grantsOf('XECA - Quản trị');
        for (const p of [auth.BILLING.id, auth.STATEMENT_BTCOM.id, auth.STATEMENT_PARTNER.id]) assert.ok(!g.includes(p), p);
    });
});

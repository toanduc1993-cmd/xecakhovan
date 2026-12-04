const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const {buildScope, scopeDomains, inScope, loadScope, statementActions, NONE} = require('../lib/statement-scope');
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

/**
 * Nút trên màn Bảng kê tháng theo vai trò (lỗi kiểm thử lab 03/12/2026: Vận hành đối tác thấy nút "Chốt bảng kê"). Máy chủ vẫn kiểm
 * khi làm (kv.statement: close cần kv_billing; confirm / feedback cần quyền xác nhận của đúng quan hệ) — đây là điều kiện hiện nút.
 */
describe('Nút chốt / xác nhận / khiếu nại theo vai trò (lỗi kiểm thử lab 03/12/2026)', () => {
    const CUR = '2026-12';
    const draftOld = rel => Object.assign({status: 'draft', period: '2026-11'}, rel);
    const closed = rel => Object.assign({status: 'closed', period: '2026-11'}, rel);
    const acts = (role, st) => statementActions(st, canOf(grantsOf(role)), CUR);
    const NO = {close: false, confirm: false, feedback: false};

    it('should hide "Chốt bảng kê" from Vận hành đối tác and Đối tác xem, show it to Đối soát only', () => {
        for (const role of ['XECA - Vận hành đối tác', 'XECA - Đối tác xem', 'XECA - BTCOM xem', 'XECA - Vận hành XECA', 'XECA - Quản trị']){
            assert.deepEqual(acts(role, draftOld(SN)), NO, role);
            assert.deepEqual(acts(role, draftOld(BT)), NO, role);
        }
        assert.deepEqual(acts('XECA - Đối soát', draftOld(SN)), {close: true, confirm: false, feedback: false});
        assert.deepEqual(acts('XECA - Đối soát', draftOld(BT)), {close: true, confirm: false, feedback: false});
    });

    it('should not offer closing the current (provisional) period or an already closed statement', () => {
        assert.equal(acts('XECA - Đối soát', {status: 'draft', period: CUR, relation: 'xeca_partner', party: 'Sao Nghệ'}).close, false);
        assert.equal(acts('XECA - Đối soát', {status: 'provisional', period: CUR, relation: 'xeca_partner', party: 'Sao Nghệ'}).close, false);
        assert.equal(acts('XECA - Đối soát', closed(SN)).close, false);
    });

    it('should offer Xác nhận / khiếu nại of a closed statement only to the counterpart of that relation', () => {
        const both = {close: false, confirm: true, feedback: true};
        assert.deepEqual(acts('XECA - Vận hành đối tác', closed(SN)), both);
        assert.deepEqual(acts('XECA - Đối tác xem', closed(SN)), both);
        assert.deepEqual(acts('XECA - BTCOM xem', closed(BT)), both);
        assert.deepEqual(acts('XECA - Vận hành đối tác', closed(BT)), NO, 'đối tác không xác nhận bảng kê BTCOM');
        assert.deepEqual(acts('XECA - BTCOM xem', closed(SN)), NO, 'BTCOM không xác nhận bảng kê đối tác');
        assert.deepEqual(acts('XECA - Đối soát', closed(SN)), NO, 'Đối soát không tự xác nhận');
        for (const status of ['draft', 'confirmed', 'disputed']){
            assert.deepEqual(acts('XECA - Vận hành đối tác', Object.assign(closed(SN), {status})), NO, status);
        }
    });

    it('should attach can to every statement returned by summary() (đúng đường màn hình gọi)', async () => {
        const KvStatement = require('../models/kv.statement');
        const grants = grantsOf('XECA - Vận hành đối tác');
        const list = [draftOld(SN), closed(SN)].map((x, i) => Object.assign({id: 's' + i}, x));
        const fake = {list: async () => list, _partyNames: async rows => rows, _can: p => grants.includes(p)};
        const r = await KvStatement.prototype.summary.call(fake);
        assert.deepEqual(r.statements.map(x => x.can), [NO, {close: false, confirm: true, feedback: true}]);
    });

    it('should keep the server refusing close without kv_billing (models/kv.statement.js permissions)', () => {
        const KvStatement = require('../models/kv.statement');
        const perms = KvStatement.prototype.permissions.call({});
        assert.equal(perms.close, auth.BILLING.id);
        assert.equal(perms.adjust, auth.BILLING.id);
    });
});

describe('Màn Bảng kê tháng: nút hiện theo can của máy chủ', () => {
    it('should gate Chốt / Xác nhận / Khiếu nại on cur.can (không theo trạng thái đơn thuần)', () => {
        const path = require('path');
        const {render, texts} = require('./helpers/html-scope');
        const html = render(path.join(__dirname, '..', 'views', 'statements.pug'), {canManage: true, canEdit: true,
            kv: {statusText: require('../lib/state-machine').STATUS_TEXT}});
        const t = texts(html);
        const condOf = txt => (t.find(x => x.text.startsWith(txt)) || {conds: []}).conds;
        assert.ok(condOf('Chốt bảng kê').includes('cur.can && cur.can.close'), JSON.stringify(condOf('Chốt bảng kê')));
        assert.ok(condOf('Xác nhận').includes('cur.can && cur.can.confirm'));
        assert.ok(condOf('Khiếu nại').includes('cur.can && cur.can.feedback'));
        assert.ok(condOf('Gửi khiếu nại').some(c => c.startsWith('cur.can && cur.can.feedback')));
    });
});

describe('Màn Bảng kê tháng: câu hướng dẫn theo cách tính hiện hành (lỗi kiểm thử lab 03/12/2026 số 3)', () => {
    it('should explain charges by stock-in at the hub (b12) and b18 extra runs, not the old "giao xong" rule', () => {
        const path = require('path');
        const {render, texts} = require('./helpers/html-scope');
        const html = render(path.join(__dirname, '..', 'views', 'statements.pug'), {canManage: true, canEdit: true,
            kv: {statusText: require('../lib/state-machine').STATUS_TEXT}});
        const t = texts(html).find(x => x.text.includes('chưa có lượt nào tính phí'));
        assert.ok(t, 'có câu hướng dẫn khi kỳ hiện tại chưa có lượt');
        assert.match(t.text, /nhập kho trung chuyển \(bước 12\)/);
        assert.match(t.text, /bước 18/);
        assert.doesNotMatch(t.text, /giao xong|lượt giao nào|cập nhật ngay/);
        // Cùng cách tính của máy chủ (lib/billing.js CHARGEABLE): b12 nhập kho tính, b18 giao thành công không tính.
        const {CHARGEABLE} = require('../lib/billing');
        assert.deepEqual(CHARGEABLE, {stock_in: true, delivered: false, redelivery: true, returned: true});
    });
});

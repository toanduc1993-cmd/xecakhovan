const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { registerScope, scopeGuard, denyScoped, isScopedRequest, DENY_CODE, _resetScopes } = require('../api_scope');

/**
 * CƠ CHẾ thu hẹp bề mặt API theo account_type (module api không biết gì về btnet/app di động).
 * Policy thật của App Member test riêng ở modules/btnet/test/test_member_api_scope.js.
 */

function makeReq({ accountType, model, method } = {}) {
    return {
        id: 'req-1',
        user: accountType === undefined ? undefined : { id: 10, account_type: accountType },
        params: { model, method },
        core: { logger: { warn: () => {} } },
    };
}
function makeRes() {
    return {
        _status: 200,
        _body: null,
        status(code) { this._status = code; return this; },
        json(body) { this._body = body; return this; },
    };
}
/** Chạy middleware, trả {res, passed} — passed = true nghĩa là đã gọi next(). */
function run(mw, req) {
    const res = makeRes();
    let passed = false;
    mw(req, res, () => { passed = true; });
    return { res, passed };
}

const SCOPED = 'test_scoped';

beforeEach(() => {
    _resetScopes();
    registerScope(SCOPED, {
        'demo.limited': ['list', 'detail'],
        'demo.open': true, // wildcard — mọi method công khai
    });
});

describe('api_scope · registerScope', () => {
    it('từ chối đăng ký scope cho tài khoản hệ thống', () => {
        assert.throws(() => registerScope('system', { 'a.b': true }), /không hợp lệ/i);
        assert.throws(() => registerScope('', { 'a.b': true }), /không hợp lệ/i);
    });

    it('từ chối surface sai định dạng', () => {
        assert.throws(() => registerScope(SCOPED, null), /surface/i);
        assert.throws(() => registerScope(SCOPED, { 'a.b': [] }), /true, false, hoặc mảng/i);
        assert.throws(() => registerScope(SCOPED, { 'a.b': 'list' }), /true, false, hoặc mảng/i);
    });

    it('chỉ chấp nhận pattern dạng tiền tố a.b.*, chặn pattern quá rộng', () => {
        assert.throws(() => registerScope(SCOPED, { '*': true }), /quá rộng/i);
        assert.throws(() => registerScope(SCOPED, { 'bt.*.order': true }), /tiền tố/i);
        assert.doesNotThrow(() => registerScope(SCOPED, { 'bt.member.*': true }));
    });
});

describe('api_scope · pattern tiền tố + khoét lỗ bằng false', () => {
    function guardWith(surface) {
        _resetScopes();
        registerScope(SCOPED, surface);
        return scopeGuard();
    }

    it('pattern true cho qua mọi model con', () => {
        const guard = guardWith({ 'demo.*': true });
        assert.equal(run(guard, makeReq({ accountType: SCOPED, model: 'demo.order', method: 'list' })).passed, true);
        assert.equal(run(guard, makeReq({ accountType: SCOPED, model: 'demo.order.line', method: 'list' })).passed, true);
    });

    it('pattern KHÔNG khớp chính model gốc (demo.* không phủ demo)', () => {
        const guard = guardWith({ 'demo.*': true });
        assert.equal(run(guard, makeReq({ accountType: SCOPED, model: 'demo', method: 'list' })).passed, false);
    });

    it('pattern KHÔNG khớp model chỉ trùng chuỗi đầu (demo.* không phủ democracy.x)', () => {
        const guard = guardWith({ 'demo.*': true });
        assert.equal(run(guard, makeReq({ accountType: SCOPED, model: 'democracy.x', method: 'list' })).passed, false);
    });

    it('false khoét lỗ trong pattern — model bị cấm dù pattern cho phép', () => {
        const guard = guardWith({ 'demo.*': true, 'demo.admin': false });
        assert.equal(run(guard, makeReq({ accountType: SCOPED, model: 'demo.order', method: 'list' })).passed, true);
        const denied = run(guard, makeReq({ accountType: SCOPED, model: 'demo.admin', method: 'list' }));
        assert.equal(denied.passed, false);
        assert.equal(denied.res._status, 403);
    });

    it('khớp CHÍNH XÁC thắng pattern, không rơi xuống pattern', () => {
        const guard = guardWith({ 'demo.*': true, 'demo.order': ['list'] });
        assert.equal(run(guard, makeReq({ accountType: SCOPED, model: 'demo.order', method: 'list' })).passed, true);
        assert.equal(run(guard, makeReq({ accountType: SCOPED, model: 'demo.order', method: 'write' })).passed, false,
            'exact hẹp hơn pattern → phải theo exact');
    });

    it('pattern dài nhất thắng pattern ngắn hơn', () => {
        const guard = guardWith({ 'demo.*': true, 'demo.admin.*': false });
        assert.equal(run(guard, makeReq({ accountType: SCOPED, model: 'demo.report', method: 'x' })).passed, true);
        assert.equal(run(guard, makeReq({ accountType: SCOPED, model: 'demo.admin.tool', method: 'x' })).passed, false);
    });

    it('pattern kèm danh sách method — giới hạn method cho cả nhánh', () => {
        const guard = guardWith({ 'demo.*': ['list', 'detail'] });
        assert.equal(run(guard, makeReq({ accountType: SCOPED, model: 'demo.order', method: 'list' })).passed, true);
        assert.equal(run(guard, makeReq({ accountType: SCOPED, model: 'demo.order', method: 'write' })).passed, false);
    });

    it('pattern true vẫn chặn method hạ tầng', () => {
        const guard = guardWith({ 'demo.*': true });
        for (const method of ['init', 'sync', '_write']) {
            assert.equal(run(guard, makeReq({ accountType: SCOPED, model: 'demo.order', method })).passed, false,
                `demo.order.${method} phải bị chặn`);
        }
    });
});

describe('api_scope · scopeGuard', () => {
    it('cho qua cặp (model, method) đã đăng ký', () => {
        const { passed } = run(scopeGuard(), makeReq({ accountType: SCOPED, model: 'demo.limited', method: 'list' }));
        assert.equal(passed, true);
    });

    it('wildcard true cho qua mọi method công khai của model đó', () => {
        for (const method of ['version', 'anything', 'whatever']) {
            const { passed } = run(scopeGuard(), makeReq({ accountType: SCOPED, model: 'demo.open', method }));
            assert.equal(passed, true, `demo.open.${method} phải được phép`);
        }
    });

    it('wildcard KHÔNG mở method hạ tầng (init/sync/_*)', () => {
        for (const method of ['init', 'sync', '_write', '_drop']) {
            const { passed, res } = run(scopeGuard(), makeReq({ accountType: SCOPED, model: 'demo.open', method }));
            assert.equal(passed, false, `demo.open.${method} phải bị chặn`);
            assert.equal(res._status, 403);
        }
    });

    it('chặn model ngoài scope', () => {
        const { passed, res } = run(scopeGuard(), makeReq({ accountType: SCOPED, model: 'wh.customer', method: 'search' }));
        assert.equal(passed, false);
        assert.equal(res._status, 403);
        assert.equal(res._body.error.code, DENY_CODE);
    });

    it('chặn method ngoài danh sách của model có giới hạn', () => {
        const { passed } = run(scopeGuard(), makeReq({ accountType: SCOPED, model: 'demo.limited', method: 'write' }));
        assert.equal(passed, false);
    });

    it('chuẩn hoá dấu gạch ngang giống api.execute2 (demo-limited → demo.limited)', () => {
        const { passed } = run(scopeGuard(), makeReq({ accountType: SCOPED, model: 'demo-limited', method: 'list' }));
        assert.equal(passed, true);
    });

    it('không lọt qua prototype chain (constructor / toString)', () => {
        const cases = [
            { model: 'constructor', method: 'call' },
            { model: 'toString', method: 'call' },
            { model: 'demo.limited', method: 'constructor' },
            { model: 'demo.limited', method: 'toString' },
        ];
        for (const c of cases) {
            const { passed } = run(scopeGuard(), makeReq({ accountType: SCOPED, ...c }));
            assert.equal(passed, false, `${c.model}.${c.method} phải bị chặn`);
        }
    });

    it('FAIL-CLOSED: account_type bị giới hạn nhưng chưa module nào đăng ký → chặn tất cả', () => {
        const { passed, res } = run(scopeGuard(), makeReq({ accountType: 'chua_dang_ky', model: 'demo.limited', method: 'list' }));
        assert.equal(passed, false);
        assert.equal(res._status, 403);
    });

    it('tài khoản hệ thống và tài khoản cũ chưa phân loại không bị đụng tới', () => {
        for (const accountType of ['system', null, '']) {
            const { passed } = run(scopeGuard(), makeReq({ accountType, model: 'wh.customer', method: 'search' }));
            assert.equal(passed, true, `account_type=${accountType} không được bị chặn`);
        }
    });

    it('request chưa xác thực đi tiếp (passport đã chặn trước đó)', () => {
        const { passed } = run(scopeGuard(), makeReq({ model: 'wh.customer', method: 'search' }));
        assert.equal(passed, true);
    });
});

describe('api_scope · denyScoped cho route ngoài mọi bề mặt', () => {
    it('tài khoản bị giới hạn bị chặn, envelope v2', () => {
        const { passed, res } = run(denyScoped({ route: 'v2-execute' }), makeReq({ accountType: SCOPED }));
        assert.equal(passed, false);
        assert.equal(res._status, 403);
        assert.equal(res._body.error.code, DENY_CODE);
        assert.equal(res._body.data, null);
    });

    it('trả shape legacy cho /api/v1 (v1Adapter không bọc middleware này)', () => {
        const { res } = run(denyScoped({ route: 'v1-execute', legacy: true }), makeReq({ accountType: SCOPED }));
        assert.equal(res._status, 403);
        assert.equal(res._body.ok, false);
        assert.ok(!('error' in res._body), 'v1 không dùng envelope v2');
    });

    it('tài khoản hệ thống đi tiếp bình thường', () => {
        const { passed } = run(denyScoped({ route: 'v2-execute' }), makeReq({ accountType: 'system' }));
        assert.equal(passed, true);
    });
});

describe('api_scope · isScopedRequest', () => {
    it('chỉ true với tài khoản đã xác thực và account_type khác system', () => {
        assert.equal(isScopedRequest({ user: { account_type: 'member' } }), true);
        assert.equal(isScopedRequest({ user: { account_type: 'system' } }), false);
        assert.equal(isScopedRequest({ user: {} }), false);
        assert.equal(isScopedRequest({}), false);
    });
});

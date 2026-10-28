const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const ctrl = require('../api');

// Upstream (b99dc09d "upgrade module api") chỉ còn ctrl.execute — bỏ các test của ctrl.search/write/read/delete
// đã bị xoá (SPEC-ycbs01 §13: 13 test chết).

function makeRes() {
    const res = {
        _status: 200,
        _body: null,
        status(code) { this._status = code; return this; },
        json(body) { this._body = body; return this; },
    };
    return res;
}

function makeReq({ body = {}, user = { admin: true, username: 'test' }, model = null } = {}) {
    const mockModel = model || {
        permissions: () => ({ read: true, write: true, delete: true }),
        _base_permissions: () => ({}),
        search: async () => [],
        count: async () => 0,
        write: async (args) => ({ id: 1, ...args }),
        read: async () => [{ id: 1 }],
        remove: async () => ({ rowCount: 1 }),
        findById: async () => ({ id: 1 }),
    };
    return {
        body,
        user,
        params: {},
        db: {
            getModel: () => mockModel,
            log: async () => {},
            app: { getContext: () => ({ user: null }) },
        },
        core: {
            logger: { error: () => {} },
        },
        required: (perm) => { throw new Error('Permission denied'); },
    };
}

// ─── ctrl.search ───
describe('ctrl.execute — security blacklist', () => {
    function makeExecReq(body) {
        return {
            ...makeReq({ body }),
            db: {
                getModel: () => ({
                    permissions: () => ({ execute: true }),
                    _base_permissions: () => ({}),
                    search: async () => [],
                }),
                app: { getContext: () => ({ user: null }) },
                log: async () => {},
            },
        };
    }

    it('should reject sys.* models', async () => {
        const req = makeExecReq({ model: 'sys.setting', method: 'search', args: [[], {}] });
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.ok(res._body.error);
        assert.equal(res._body.error.code, 'API_ERROR');
    });

    it('should reject res.* models (not in whitelist)', async () => {
        const req = makeExecReq({ model: 'res.user', method: 'search', args: [[], {}] });
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.ok(res._body.error);
    });

    it('should reject "user" model', async () => {
        const req = makeExecReq({ model: 'user', method: 'search', args: [[], {}] });
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.ok(res._body.error);
    });

    it('should reject private method starting with _', async () => {
        const req = makeExecReq({ model: 'sale.order', method: '_private', args: [1] });
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.ok(res._body.error);
        assert.equal(res._body.error.code, 'API_ERROR');
    });

    it('should reject "init" method', async () => {
        const req = makeExecReq({ model: 'sale.order', method: 'init', args: [] });
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.ok(res._body.error);
    });

    it('should reject "sync" method', async () => {
        const req = makeExecReq({ model: 'sale.order', method: 'sync', args: [] });
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.ok(res._body.error);
    });

    it('should reject search with limit > 100', async () => {
        const req = makeExecReq({ model: 'sale.order', method: 'search', args: [[], { limit: 200 }] });
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.ok(res._body.error);
    });

    it('should reject search with limit = 0', async () => {
        const req = makeExecReq({ model: 'sale.order', method: 'search', args: [[], { limit: 0 }] });
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.ok(res._body.error);
    });

    it('should allow res.address.entity (whitelisted)', async () => {
        const model = {
            permissions: () => ({}),
            _base_permissions: () => ({ search: true }),
            search: async () => [{ id: 1 }],
        };
        const req = {
            ...makeExecReq({ model: 'res.address.entity', method: 'search', args: [[], { limit: 10 }] }),
            db: {
                getModel: () => model,
                app: { getContext: () => ({ user: null }) },
                log: async () => {},
            },
        };
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.equal(res._body.error, null);
    });
});

// ─── ctrl.execute — missing paths ───
describe('ctrl.execute — missing coverage paths', () => {
    function makeExecReq(body, model) {
        const m = model || {
            permissions: () => ({ execute: true }),
            _base_permissions: () => ({}),
        };
        return {
            ...makeReq({ body }),
            db: {
                getModel: () => m,
                app: { getContext: () => ({ user: null }) },
                log: async () => {},
            },
        };
    }

    it('should reject when method does not exist on model', async () => {
        const model = {
            permissions: () => ({ ghost: true }),
            _base_permissions: () => ({}),
            // ghost method intentionally absent
        };
        const req = makeExecReq({ model: 'sale.order', method: 'ghost', args: [1] }, model);
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.ok(res._body.error);
        assert.equal(res._body.error.code, 'API_ERROR');
    });

    it('should call method with domains when args absent', async () => {
        const model = {
            permissions: () => ({ list: true }),
            _base_permissions: () => ({}),
            list: async (domains, options) => [{ id: 99 }],
        };
        const req = makeExecReq({
            model: 'sale.order',
            method: 'list',
            domains: [['status', '=', 1]],
            options: {},
        }, model);
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.equal(res._body.error, null);
        assert.equal(res._body.data[0].id, 99);
    });

    it('should throw when neither args nor domains provided', async () => {
        const model = {
            permissions: () => ({ execute: true }),
            _base_permissions: () => ({}),
            execute: async () => true,
        };
        const req = makeExecReq({ model: 'sale.order', method: 'execute' }, model);
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.ok(res._body.error);
        assert.equal(res._body.error.code, 'API_ERROR');
    });

    it('should strip private options keys starting with _', async () => {
        let receivedOptions = null;
        const model = {
            permissions: () => ({ list: true }),
            _base_permissions: () => ({}),
            list: async (domains, options) => { receivedOptions = options; return []; },
        };
        const req = makeExecReq({
            model: 'sale.order',
            method: 'list',
            domains: [],
            options: { limit: 10, _internal: 'secret', orderBy: 'id' },
        }, model);
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.equal(receivedOptions._internal, undefined);
        assert.equal(receivedOptions.orderBy, 'id');
    });

    it('should use _base_permissions when method not in model permissions', async () => {
        const model = {
            permissions: () => ({}),
            _base_permissions: () => ({ customMethod: true }),
            customMethod: async () => 'ok',
        };
        const req = makeExecReq({ model: 'sale.order', method: 'customMethod', args: [] }, model);
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.equal(res._body.error, null);
    });

    it('should call req.required with object when permission is an object', async () => {
        let requiredCalledWith = null;
        const permObj = { id: 'sale_custom_perm' };
        const model = {
            permissions: () => ({ customMethod: permObj }),
            _base_permissions: () => ({}),
            customMethod: async () => 'ok',
        };
        const req = {
            ...makeExecReq({ model: 'sale.order', method: 'customMethod', args: [] }, model),
            required: (perm) => { requiredCalledWith = perm; throw new Error('Permission denied'); },
        };
        const res = makeRes();
        await ctrl.execute(req, res, () => {});
        assert.deepEqual(requiredCalledWith, permObj);
    });
});

// ─── ctrl.execute2 ───
describe('ctrl.execute2', () => {
    function makeExec2Req({ model, method, body = [], modelImpl = null } = {}) {
        const m = modelImpl || {
            permissions: () => ({ execute: true }),
            _base_permissions: () => ({}),
            execute: async (...args) => ({ called: true, args }),
        };
        return {
            body,
            user: { admin: true, username: 'test' },
            params: { model, method },
            db: {
                getModel: () => m,
                app: { getContext: () => ({ user: null }) },
            },
            core: { logger: { error: () => {} } },
            required: (perm) => { throw new Error('Permission denied'); },
        };
    }

    it('should call method with spread args when body is array', async () => {
        const model = {
            permissions: () => ({ greet: true }),
            _base_permissions: () => ({}),
            greet: async (name) => `hello ${name}`,
        };
        const req = makeExec2Req({ model: 'sale-order', method: 'greet', body: ['world'], modelImpl: model });
        const res = makeRes();
        await ctrl.execute2(req, res, () => {});
        assert.equal(res._body.error, null);
        assert.equal(res._body.data, 'hello world');
    });

    it('should call method with single arg when body is object', async () => {
        const model = {
            permissions: () => ({ process: true }),
            _base_permissions: () => ({}),
            process: async (data) => ({ processed: data.id }),
        };
        const req = makeExec2Req({ model: 'sale-order', method: 'process', body: { id: 5 }, modelImpl: model });
        const res = makeRes();
        await ctrl.execute2(req, res, () => {});
        assert.equal(res._body.error, null);
        assert.equal(res._body.data.processed, 5);
    });

    it('should convert hyphenated model name to dot notation', async () => {
        let calledModel = null;
        const req = {
            body: [],
            user: { admin: true, username: 'test' },
            params: { model: 'sale-order', method: 'execute' },
            db: {
                getModel: (name) => {
                    calledModel = name;
                    return {
                        permissions: () => ({ execute: true }),
                        _base_permissions: () => ({}),
                        execute: async () => true,
                    };
                },
                app: { getContext: () => ({ user: null }) },
            },
            core: { logger: { error: () => {} } },
            required: () => {},
        };
        const res = makeRes();
        await ctrl.execute2(req, res, () => {});
        assert.equal(calledModel, 'sale.order');
    });

    it('should reject sys.* model', async () => {
        const req = makeExec2Req({ model: 'sys-setting', method: 'search', body: [[], { limit: 10 }] });
        const res = makeRes();
        await ctrl.execute2(req, res, () => {});
        assert.ok(res._body.error);
        assert.equal(res._body.error.code, 'API_ERROR');
    });

    it('should reject private method', async () => {
        const req = makeExec2Req({ model: 'sale-order', method: '_internal', body: [] });
        const res = makeRes();
        await ctrl.execute2(req, res, () => {});
        assert.ok(res._body.error);
        assert.equal(res._body.error.code, 'API_ERROR');
    });

    it('should reject search with limit > 100', async () => {
        const req = makeExec2Req({ model: 'sale-order', method: 'search', body: [[], { limit: 150 }] });
        const res = makeRes();
        await ctrl.execute2(req, res, () => {});
        assert.ok(res._body.error);
    });

    it('should reject when method does not exist on model', async () => {
        const model = {
            permissions: () => ({ ghost: true }),
            _base_permissions: () => ({}),
        };
        const req = makeExec2Req({ model: 'sale-order', method: 'ghost', body: [], modelImpl: model });
        const res = makeRes();
        await ctrl.execute2(req, res, () => {});
        assert.ok(res._body.error);
        assert.equal(res._body.error.code, 'API_ERROR');
    });

    it('should return EXECUTE_ERROR for non-ApiError exceptions', async () => {
        const model = {
            permissions: () => ({ boom: true }),
            _base_permissions: () => ({}),
            boom: async () => { throw new Error('DB exploded'); },
        };
        const req = makeExec2Req({ model: 'sale-order', method: 'boom', body: [], modelImpl: model });
        const res = makeRes();
        await ctrl.execute2(req, res, () => {});
        assert.equal(res._body.error.code, 'EXECUTE_ERROR');
    });
});

// ─── ctrl.delete — permission paths ───

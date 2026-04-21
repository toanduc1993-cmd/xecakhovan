const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const ctrl = require('../api');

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
describe('ctrl.search', () => {
    it('should return ok response with pagination meta', async () => {
        const req = makeReq({ body: { model: 'sale.order', page: 1, perpage: 10 } });
        const res = makeRes();
        await ctrl.search(req, res, () => {});
        assert.equal(res._body.error, null);
        assert.ok(Array.isArray(res._body.data));
        assert.equal(res._body.meta.page, 1);
        assert.equal(res._body.meta.perpage, 10);
        assert.ok('total' in res._body.meta);
    });

    it('should default to page=1 perpage=20 when not provided', async () => {
        const req = makeReq({ body: { model: 'sale.order' } });
        const res = makeRes();
        await ctrl.search(req, res, () => {});
        assert.equal(res._body.meta.page, 1);
        assert.equal(res._body.meta.perpage, 20);
    });

    it('should return all items when fetchall=true', async () => {
        const model = {
            permissions: () => ({ read: true }),
            _base_permissions: () => ({}),
            search: async () => [{ id: 1 }, { id: 2 }],
            count: async () => 999,
        };
        const req = makeReq({ body: { model: 'sale.order', fetchall: true }, model });
        const res = makeRes();
        await ctrl.search(req, res, () => {});
        assert.equal(res._body.data.length, 2);
        assert.equal(res._body.meta.total, 2);
    });
});

// ─── ctrl.write ───
describe('ctrl.write', () => {
    it('should return ok with written record', async () => {
        const req = makeReq({ body: { model: 'sale.order', args: { name: 'test' } } });
        const res = makeRes();
        await ctrl.write(req, res, () => {});
        assert.equal(res._body.error, null);
        assert.ok(res._body.data);
    });

    it('should return fail on write error', async () => {
        const model = {
            permissions: () => ({ write: true }),
            _base_permissions: () => ({}),
            write: async () => { throw new Error('DB error'); },
        };
        const req = makeReq({ body: { model: 'sale.order', args: {} }, model });
        const res = makeRes();
        await ctrl.write(req, res, () => {});
        assert.equal(res._status, 500);
        assert.equal(res._body.data, null);
        assert.equal(res._body.error.code, 'WRITE_ERROR');
    });
});

// ─── ctrl.read ───
describe('ctrl.read', () => {
    it('should return ok with single record', async () => {
        const req = makeReq({ body: { model: 'sale.order', id: 1 } });
        const res = makeRes();
        await ctrl.read(req, res, () => {});
        assert.equal(res._body.error, null);
        assert.equal(res._body.data.id, 1);
    });

    it('should return fail on read error', async () => {
        const model = {
            permissions: () => ({ read: true }),
            _base_permissions: () => ({}),
            read: async () => { throw new Error('not found'); },
        };
        const req = makeReq({ body: { model: 'sale.order', id: 999 }, model });
        const res = makeRes();
        await ctrl.read(req, res, () => {});
        assert.equal(res._status, 500);
        assert.equal(res._body.error.code, 'READ_ERROR');
    });
});

// ─── ctrl.delete ───
describe('ctrl.delete', () => {
    it('should return ok with deleted count', async () => {
        const req = makeReq({ body: { model: 'sale.order', ids: [1, 2] } });
        const res = makeRes();
        await ctrl.delete(req, res, () => {});
        assert.equal(res._body.error, null);
        assert.equal(res._body.data.deleted, 1);
    });

    it('should return 400 when no records deleted', async () => {
        const model = {
            permissions: () => ({ write: true }),
            _base_permissions: () => ({}),
            remove: async () => ({ rowCount: 0 }),
        };
        const req = makeReq({ body: { model: 'sale.order', ids: [999] }, model });
        const res = makeRes();
        await ctrl.delete(req, res, () => {});
        assert.equal(res._status, 400);
        assert.equal(res._body.error.code, 'DELETE_FAILED');
    });
});

// ─── ctrl.execute — blacklist / security ───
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
describe('ctrl.delete — permission branches', () => {
    it('should check write perm when delete perm undefined', async () => {
        let requiredCalled = false;
        const model = {
            permissions: () => ({ write: { id: 'sale_write' } }),
            _base_permissions: () => ({}),
            remove: async () => ({ rowCount: 1 }),
        };
        const req = {
            ...makeReq({ body: { model: 'sale.order', ids: [1] }, model }),
            required: () => { requiredCalled = true; },
        };
        const res = makeRes();
        await ctrl.delete(req, res, () => {});
        assert.ok(requiredCalled);
    });

    it('should check delete perm when defined and not true', async () => {
        let requiredCalled = false;
        const model = {
            permissions: () => ({ delete: { id: 'sale_delete' } }),
            _base_permissions: () => ({}),
            remove: async () => ({ rowCount: 1 }),
        };
        const req = {
            ...makeReq({ body: { model: 'sale.order', ids: [1] }, model }),
            required: () => { requiredCalled = true; },
        };
        const res = makeRes();
        await ctrl.delete(req, res, () => {});
        assert.ok(requiredCalled);
    });

    it('should return 500 on remove exception', async () => {
        const model = {
            permissions: () => ({ delete: true }),
            _base_permissions: () => ({}),
            remove: async () => { throw new Error('lock timeout'); },
        };
        const req = makeReq({ body: { model: 'sale.order', ids: [1] }, model });
        const res = makeRes();
        await ctrl.delete(req, res, () => {});
        assert.equal(res._status, 500);
        assert.equal(res._body.error.code, 'DELETE_ERROR');
    });
});

// ─── ctrl.search — count branch ───
describe('ctrl.search — count branch', () => {
    it('should call model.count when items fill the page', async () => {
        let countCalled = false;
        const items = Array.from({ length: 20 }, (_, i) => ({ id: i }));
        const model = {
            permissions: () => ({ read: true }),
            _base_permissions: () => ({}),
            search: async () => items,
            count: async () => { countCalled = true; return 100; },
        };
        const req = makeReq({ body: { model: 'sale.order', page: 1, perpage: 20 }, model });
        const res = makeRes();
        await ctrl.search(req, res, () => {});
        assert.ok(countCalled);
        assert.equal(res._body.meta.total, 100);
    });
});

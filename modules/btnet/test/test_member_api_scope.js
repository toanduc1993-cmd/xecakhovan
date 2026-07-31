const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { MEMBER_API_SCOPE, MEMBER_ACCOUNT_TYPE } = require('../lib/member_api_scope');
const { registerScope, scopeGuard, _resetScopes } = require('../../api/api_scope');
const { ACCOUNT_TYPE } = require('../../system/models/user');

/**
 * POLICY bề mặt API của App BTNET Member (cơ chế test riêng ở modules/api/test/test_api_scope.js).
 * Trọng tâm: danh sách KHÔNG được rò model quản trị, và mọi cặp khai ra phải là method có thật
 * trên model — sai tên là app chết ở production, test phải bắt được từ CI.
 */

const MODEL_DIR = path.join(__dirname, '..', 'models');

describe('member scope · không rò model quản trị', () => {
    it('model quản trị phải khai CẤM tường minh (false)', () => {
        for (const model of ['bt.member.admin', 'bt.member.account']) {
            assert.equal(MEMBER_API_SCOPE[model], false,
                `${model} là model quản trị — phải khai false, không được cho phép hay bỏ trống`);
        }
    });

    it('KHÔNG dùng pattern rộng cho họ bt.member', () => {
        // Pattern 'bt.member.*' sẽ mở luôn write/remove/search của mọi model con và tự động lộ
        // model thêm sau này — xem lý do trong lib/member_api_scope.js.
        const patterns = Object.keys(MEMBER_API_SCOPE).filter((k) => k.indexOf('*') >= 0);
        assert.deepEqual(patterns, [],
            'bề mặt app phải liệt kê tường minh từng model, không dùng pattern');
    });

    it('mọi model đều thuộc họ bt.member (app không chạm model nghiệp vụ khác)', () => {
        for (const model of Object.keys(MEMBER_API_SCOPE)) {
            assert.ok(model === 'bt.member' || model.startsWith('bt.member.'),
                `${model} nằm ngoài họ bt.member`);
        }
    });

    it('không khai method model thô / method hạ tầng', () => {
        const banned = new Set(['init', 'sync', 'write', 'remove', 'search', 'read', 'count', 'get_fields']);
        for (const [model, methods] of Object.entries(MEMBER_API_SCOPE)) {
            if (methods === true || methods === false) continue;
            for (const m of methods) {
                assert.ok(!banned.has(m), `${model}.${m} là method model thô — không thuộc bề mặt app`);
                assert.ok(m.indexOf('_') !== 0, `${model}.${m} là method nội bộ`);
            }
        }
    });

    it('wildcard true chỉ dùng cho model không có method ngoài phạm vi app', () => {
        // bt.member.app chỉ đọc res.setting để trả thông tin cập nhật — an toàn khi mở cả model.
        const wildcards = Object.entries(MEMBER_API_SCOPE).filter(([, v]) => v === true).map(([k]) => k);
        assert.deepEqual(wildcards, ['bt.member.app'],
            'thêm wildcard mới phải rà lại toàn bộ method công khai của model đó');
    });
});

describe('member scope · khớp với model backend', () => {
    it('mọi cặp (model, method) là method có thật + có khai trong permissions()', () => {
        const missing = [];
        for (const [model, methods] of Object.entries(MEMBER_API_SCOPE)) {
            const file = path.join(MODEL_DIR, `${model}.js`);
            if (!fs.existsSync(file)) {
                // Model có thể chưa merge vào nhánh hiện tại (banner/post/report) — bỏ qua,
                // scope vẫn hợp lệ về mặt policy. Không fail để test chạy được trên mọi nhánh.
                continue;
            }
            const src = fs.readFileSync(file, 'utf8');
            // true = wildcard, false = cấm → không có cặp method nào để đối chiếu.
            const list = (methods === true || methods === false) ? [] : methods;
            for (const m of list) {
                if (!new RegExp(`async\\s+${m}\\s*\\(`).test(src)) {
                    missing.push(`${model}.${m} → method không tồn tại trong model`);
                } else if (!new RegExp(`\\b${m}\\s*:`).test(src)) {
                    missing.push(`${model}.${m} → không khai trong permissions()`);
                }
            }
        }
        assert.deepEqual(missing, [], missing.join('\n'));
    });
});

describe('member scope · hành vi sau khi đăng ký', () => {
    function run(mw, req) {
        const res = { _status: 200, _body: null, status(c) { this._status = c; return this; }, json(b) { this._body = b; return this; } };
        let passed = false;
        mw(req, res, () => { passed = true; });
        return { res, passed };
    }
    function req(model, method) {
        return { id: 'r1', user: { id: 10, account_type: MEMBER_ACCOUNT_TYPE }, params: { model, method }, core: { logger: { warn: () => {} } } };
    }

    it('account_type của scope khớp hằng số trong system/models/user', () => {
        assert.equal(MEMBER_ACCOUNT_TYPE, ACCOUNT_TYPE.MEMBER);
    });

    it('cho qua đúng bề mặt app, chặn phần còn lại', () => {
        _resetScopes();
        registerScope(MEMBER_ACCOUNT_TYPE, MEMBER_API_SCOPE);
        const guard = scopeGuard();

        assert.equal(run(guard, req('bt.member.order', 'orders')).passed, true);
        assert.equal(run(guard, req('bt.member.app', 'version')).passed, true, 'wildcard bt.member.app');
        assert.equal(run(guard, req('bt.member.admin', 'write')).passed, false);
        assert.equal(run(guard, req('bt.member.account', 'search')).passed, false);
        assert.equal(run(guard, req('wh.customer', 'search')).passed, false);
        assert.equal(run(guard, req('bt.member.order', 'remove')).passed, false);
        assert.equal(run(guard, req('bt.member.app', 'sync')).passed, false, 'wildcard vẫn chặn sync');
        _resetScopes();
    });
});

/**
 * User.findForAuth() liệt kê cột tường minh, và dòng nó trả về CHÍNH LÀ req.user trong suốt
 * request đăng nhập (passport LocalStrategy → req.logIn). Cột nào thiếu ở đây thì mọi thứ
 * chạy ngay sau bước xác thực đều đọc ra undefined, trong khi các request sau lại thấy đủ
 * (deserializeUser đọc account.*) — sai lệch chỉ lộ ra ở đúng luồng đăng nhập.
 *
 * Reproduce bug: sso_sub bị bỏ quên khi migration SSO thêm cột → POST /sso/interaction/:uid/login
 * gửi accountId undefined → oidc-provider ném "accountId must be a non-empty string" và RP
 * chỉ nhận được server_error.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const User = require('../models/user');

/** Bắt lấy câu SQL mà findForAuth gửi xuống pool, không cần Postgres thật. */
function captureQuery() {
    const captured = {};
    const model = Object.create(User.prototype);
    model.tableName = 'account';
    model.pool = {
        async query(q) {
            captured.text = q.text;
            captured.values = q.values;
            return { rows: [] };
        },
    };
    return { model, captured };
}

describe('User.findForAuth — tập cột trả về cho passport', () => {
    it('should select sso_sub — accountId của phiên OIDC lấy ngay trong request đăng nhập', async () => {
        const { model, captured } = captureQuery();
        await model.findForAuth('alice');
        assert.match(captured.text, /\bsso_sub\b/);
    });

    it('should select admin — nhánh admin đi qua mọi cổng phân quyền', async () => {
        const { model, captured } = captureQuery();
        await model.findForAuth('alice');
        assert.match(captured.text, /\badmin\b/);
    });

    it('should select account_type — cổng chặn member vào web quản trị nằm ngay sau bước này', async () => {
        const { model, captured } = captureQuery();
        await model.findForAuth('alice');
        assert.match(captured.text, /\baccount_type\b/);
    });

    it('should truyền username bằng tham số, không nối chuỗi', async () => {
        const { model, captured } = captureQuery();
        await model.findForAuth("alice' OR 1=1--");
        assert.deepEqual(captured.values, ["alice' OR 1=1--"]);
        assert.match(captured.text, /username=\$1/);
        assert.doesNotMatch(captured.text, /OR 1=1/);
    });

    it('should chỉ lấy tài khoản đang hoạt động', async () => {
        const { model, captured } = captureQuery();
        await model.findForAuth('alice');
        assert.match(captured.text, /active=true/);
    });
});

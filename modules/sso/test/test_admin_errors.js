/**
 * Lỗi nghiệp vụ ở màn quản trị ứng dụng SSO phải quay về đúng màn đang thao tác kèm thông
 * báo, KHÔNG rơi xuống error handler chung (trang trắng kèm stack trace lộ đường dẫn file).
 *
 * Reproduce bug: nhập redirect_uri http://libe-os.lab.liberico.com.vn/sso rồi bấm Lưu.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const admin = require('../admin');
const providerLib = require('../lib/provider');

/** Bản ghi client giả, đủ cho ctrl.save/remove/rotate_secret. */
function fakeModel(overrides = {}) {
    return Object.assign({
        rows: [],
        async search() { return this.rows },
        async get_redirect_uris() { return [] },
        async findById() { return null },
        async write(args) { return Object.assign({ id: 1 }, args) },
        async set_redirect_uris() { },
        async remove() { },
    }, overrides);
}

function fakeReq({ body = {}, params = {}, model } = {}) {
    const Client = model || fakeModel();
    return {
        body,
        params,
        user: { username: 'tester' },
        required() { },
        _url: (name) => '/' + name,
        core: {
            db: { getModel: () => Client },
            config: { sso: { issuer: 'https://lilog.test/sso/oidc' } },
            auth: { permissions: [] },
            logger: { warn() { }, error() { } },
        },
    };
}

/** res giả: ghi lại lần render/redirect duy nhất. */
function fakeRes() {
    const res = { rendered: null, redirected: null };
    res.render = (view, locals) => { res.rendered = { view, locals } };
    res.redirect = (url) => { res.redirected = url };
    return res;
}

/** next() không được gọi cho lỗi nghiệp vụ — gọi là rơi xuống trang lỗi hệ thống. */
function failingNext() {
    return (e) => { throw new Error('next() bị gọi với lỗi nghiệp vụ: ' + (e && e.message)) };
}

const VALID_BODY = {
    client_id: 'demo-app',
    client_name: 'Demo',
    application_type: 'web',
    token_endpoint_auth_method: 'none',
    redirect_uris: 'https://demo.lilog.vn/cb',
    active: 'on',
};

describe('SSO admin — lỗi nghiệp vụ hiển thị trên giao diện', () => {
    it('should render lại form kèm error khi redirect_uri dùng http', async () => {
        const req = fakeReq({ body: Object.assign({}, VALID_BODY, { redirect_uris: 'http://libe-os.lab.liberico.com.vn/sso' }) });
        const res = fakeRes();
        await admin.save(req, res, failingNext());

        assert.equal(res.rendered.view, 'sso:client-form');
        assert.match(res.rendered.locals.error, /http/);
        assert.equal(res.redirected, null);
    });

    it('should giữ nguyên dữ liệu người dùng vừa nhập khi báo lỗi', async () => {
        const req = fakeReq({
            body: Object.assign({}, VALID_BODY, {
                client_name: 'Tên đã gõ',
                redirect_uris: 'http://libe-os.lab.liberico.com.vn/sso\nhttps://ok.lilog.vn/cb',
                post_logout_redirect_uris: 'https://ok.lilog.vn/bye',
            }),
        });
        const res = fakeRes();
        await admin.save(req, res, failingNext());

        const l = res.rendered.locals;
        assert.equal(l.client.client_name, 'Tên đã gõ');
        assert.equal(l.client.client_id, 'demo-app');
        assert.equal(l.is_edit, false);
        assert.match(l.redirect_uris, /libe-os\.lab\.liberico\.com\.vn/);
        assert.match(l.redirect_uris, /ok\.lilog\.vn\/cb/);
        assert.equal(l.post_logout, 'https://ok.lilog.vn/bye');
    });

    it('should reject client_id sai định dạng bằng thông báo trên form', async () => {
        const req = fakeReq({ body: Object.assign({}, VALID_BODY, { client_id: 'ab' }) });
        const res = fakeRes();
        await admin.save(req, res, failingNext());

        assert.equal(res.rendered.view, 'sso:client-form');
        assert.match(res.rendered.locals.error, /Client ID/);
    });

    it('should reject form không có redirect_uri nào', async () => {
        const req = fakeReq({ body: Object.assign({}, VALID_BODY, { redirect_uris: '  \n ' }) });
        const res = fakeRes();
        await admin.save(req, res, failingNext());

        assert.match(res.rendered.locals.error, /ít nhất 1 redirect URI/);
    });

    it('should đổi lỗi trùng khoá của Postgres thành câu tiếng Việt dễ hiểu', async () => {
        const model = fakeModel({
            async write() { throw Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' }) },
        });
        const req = fakeReq({ body: VALID_BODY, model });
        const res = fakeRes();
        await admin.save(req, res, failingNext());

        assert.match(res.rendered.locals.error, /Client ID này đã tồn tại/);
    });

    it('should về danh sách kèm thông báo khi xoay secret của public client', async () => {
        const model = fakeModel({
            async findById() { return { id: 7, client_id: 'spa', token_endpoint_auth_method: 'none' } },
        });
        const req = fakeReq({ params: { id: '7' }, model });
        const res = fakeRes();
        await admin.rotate_secret(req, res, failingNext());

        assert.equal(res.rendered.view, 'sso:clients');
        assert.match(res.rendered.locals.error, /PKCE/);
    });

    it('should về danh sách kèm thông báo khi xoá thất bại', async () => {
        const model = fakeModel({
            async findById() { return { id: 7, client_id: 'demo' } },
            async remove() { throw new Error('còn phiên đăng nhập tham chiếu') },
        });
        const req = fakeReq({ params: { id: '7' }, model });
        const res = fakeRes();
        await admin.remove(req, res, failingNext());

        assert.equal(res.rendered.view, 'sso:clients');
        assert.match(res.rendered.locals.error, /còn phiên đăng nhập/);
    });

    /**
     * Regression sự cố live: client nằm trong DB nhưng tiến trình khác không hề biết, vì
     * reload() chỉ dựng lại provider TRONG tiến trình phục vụ request quản trị. Lưu xong
     * phải phát tín hiệu, nếu không các worker còn lại trả "client_id không tồn tại" tới
     * tận lần restart.
     */
    it('should nạp lại tại chỗ RỒI phát tín hiệu cho các tiến trình khác', async () => {
        const original = { reload: providerLib.reload, broadcast: providerLib.broadcast };
        const calls = [];
        providerLib.reload = async () => { calls.push('reload'); return {} };
        providerLib.broadcast = async () => { calls.push('broadcast'); return {} };
        try {
            const req = fakeReq({ body: VALID_BODY });
            const res = fakeRes();
            await admin.save(req, res, failingNext());

            assert.deepEqual(calls, ['reload', 'broadcast'],
                'phát trước khi nạp tại chỗ là báo cho cả cụm một cấu hình mà chính mình '
                + 'chưa xác nhận nạp được');
            assert.equal(res.redirected, '/sso-client-list');
        } finally {
            Object.assign(providerLib, original);
        }
    });

    it('should KHÔNG phát tín hiệu khi cấu hình mới không nạp được', async () => {
        const original = { reload: providerLib.reload, broadcast: providerLib.broadcast };
        let broadcasted = false;
        providerLib.reload = async () => { throw new Error('client secret giải mã thất bại') };
        providerLib.broadcast = async () => { broadcasted = true };
        try {
            const req = fakeReq({ body: VALID_BODY });
            const res = fakeRes();
            await admin.save(req, res, failingNext());

            assert.equal(broadcasted, false,
                'bảo cả cụm nạp một cấu hình hỏng là biến sự cố một tiến trình thành sự cố toàn hệ thống');
            assert.equal(res.rendered.view, 'sso:clients');
            assert.match(res.rendered.locals.error, /nạp lại dịch vụ SSO thất bại/);
        } finally {
            Object.assign(providerLib, original);
        }
    });

    it('should vẫn đẩy lỗi phân quyền xuống error handler (403 là việc của hệ thống)', async () => {
        const req = fakeReq({ body: VALID_BODY });
        req.required = () => { throw Object.assign(new Error('Không có quyền'), { status: 403 }) };
        const res = fakeRes();
        let passed = null;
        await admin.save(req, res, (e) => { passed = e });

        assert.equal(passed.status, 403);
        assert.equal(res.rendered, null);
    });
});

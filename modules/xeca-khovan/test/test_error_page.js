/**
 * YCBS-03 đợt 3 — lỗi kiểm thử lab 03/12/2026 số 9, cách (b): trang 404 không lộ đường dẫn mã nguồn (core/lib/error-page.js,
 * core/index.js, views/metronic/error404.pug). Vết lỗi chỉ hiện khi cấu hình bật riêng show_error_stack: true (mặc định tắt).
 * Mã ngoài mô-đun (core) — kiểm ở đây để chạy cùng bộ kiểm thử XECA.
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const E = require(path.join(ROOT, 'core', 'lib', 'error-page.js'));

describe('Lỗi lab số 9 — trang lỗi không lộ mã nguồn', () => {
    it('vết lỗi chỉ khi cấu hình ghi đúng show_error_stack: true; thiếu khoá, false, chuỗi "true" đều tắt', () => {
        assert.equal(E.showStack({env: 'development'}), false);
        assert.equal(E.showStack({env: 'development', show_error_stack: false}), false);
        assert.equal(E.showStack({env: 'development', show_error_stack: 'true'}), false);
        assert.equal(E.showStack(undefined), false);
        assert.equal(E.showStack({env: 'development', show_error_stack: true}), true);
        const tpl = require(path.join(ROOT, 'config', 'template.js'));
        assert.equal(tpl.show_error_stack, false, 'mẫu cấu hình để tắt');
    });

    it('404: thông điệp không chứa địa chỉ trang (địa chỉ chỉ để ghi nhật ký); trang riêng error404', () => {
        const err = E.notFound({url: '/admin/khong-co/../../etc'});
        assert.equal(err.message, 'Not Found');
        assert.equal(err.status, 404);
        assert.equal(err.url, '/admin/khong-co/../../etc');
        assert.deepEqual(E.view(err), {name: 'error404', locals: {}});
    });

    it('403 và lỗi khác: như trang của env production trước đây', () => {
        assert.deepEqual(E.view({status: 403, message: 'Không có quyền'}), {name: 'error403', locals: {message: 'Không có quyền'}});
        assert.deepEqual(E.view(new Error('boom')), {name: 'error', locals: {message: 'Opps! :-(', error: false}});
    });

    it('trang 404 tiếng Việt, không đường dẫn, không vết lỗi, không cần đăng nhập (không dùng layout)', () => {
        const pug = require('pug');
        const f = path.join(ROOT, 'views', 'metronic', 'error404.pug');
        const src = fs.readFileSync(f, 'utf8');
        assert.doesNotMatch(src, /^extends/m);
        const html = pug.render(src, {filename: f, message: 'Not Found: /app/core/index.js', error: {stack: 'at /app/core/index.js:185:19'}});
        assert.match(html, /Không tìm thấy trang/);
        assert.match(html, /<html lang="vi">/);
        assert.doesNotMatch(html, /\/app\/|index\.js|Not Found|stack/);
    });

    it('core/index.js: 404 qua notFound, trang có vết lỗi chỉ khi development VÀ showStack, còn lại qua view()', () => {
        const src = fs.readFileSync(path.join(ROOT, 'core', 'index.js'), 'utf8');
        assert.match(src, /next\(errorPage\.notFound\(req\)\);/);
        assert.doesNotMatch(src, /new Error\('Not Found: ' \+ req\.url\)/);
        assert.match(src, /if \(app\.get\('env'\) === 'development' && errorPage\.showStack\(config\)\) \{/);
        assert.match(src, /const page = errorPage\.view\(err\);\n\s+res\.render\(page\.name, page\.locals\);/);
    });
});

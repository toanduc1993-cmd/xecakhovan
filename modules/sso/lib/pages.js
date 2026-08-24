/**
 * Render trang pug đứng một mình cho các hook của oidc-provider.
 *
 * Các hook này (logoutSource, postLogoutSuccessSource, renderError) chạy trong ngữ cảnh Koa
 * của provider, KHÔNG phải Express — không có res.render, không có res.locals mà
 * core/module.js gắn vào. Nên phải tự compile pug và gán ctx.body.
 *
 * Trang ở đây cố ý KHÔNG extends /layout: người xem chúng đang ở giữa luồng đăng xuất, có
 * thể đã mất phiên, mà layout cần user + navigation. Chúng dựng như login.pug — trang độc
 * lập chỉ nạp style bundle của theme.
 */
const path = require('path');
const pug = require('pug');

const VIEW_DIR = path.join(__dirname, '..', 'views');
const compiled = new Map();

function render(view, locals) {
    if (!compiled.has(view)) {
        compiled.set(view, pug.compileFile(path.join(VIEW_DIR, `${view}.pug`)));
    }
    return compiled.get(view)(locals);
}

/** Locals tối thiểu mọi trang độc lập cần. `app` lấy từ config vì không có res.locals. */
function baseLocals(config) {
    return { app: { theme: config.theme, name: config.app_name } };
}

module.exports = { render, baseLocals, VIEW_DIR };

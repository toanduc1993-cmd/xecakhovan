/**
 * Dựng trang Pug của mô-đun trên bố cục giả, rồi phân tích HTML theo luật của trình duyệt (đủ dùng cho kiểm thử, không thêm thư viện):
 *  - thẻ khối (div, table, ul, p…) mở khi đang ở trong <p> làm <p> tự đóng — Vue dịch mẫu trong trang theo cây trình duyệt dựng,
 *    nên một <div> viết bên trong p(v-if) sẽ thoát khỏi điều kiện (lỗi kiểm thử lab 03/12/2026);
 *  - bỏ qua nội dung <script>, <style>.
 * Trả về các mẩu chữ (nút chữ và thuộc tính title / placeholder) kèm chuỗi điều kiện v-if / v-show / v-else-if của mọi tổ tiên.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);
// <p> chỉ bị đóng ngầm khi nằm trong "phạm vi nút" (không xuyên qua ô bảng, nút…).
const SCOPE_STOP = new Set(['td', 'th', 'table', 'button', 'caption', 'template', 'html', 'object', 'marquee', 'applet']);
const LAYOUT = `doctype html
html
  head
    block vars
    block css
  body
    block subheader
    block main
    block content
    block script
`;

/** Dựng tệp .pug (extends /layout) với bố cục giả. */
function render(file, locals = {}){
    const pug = require('pug');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kv-view-'));
    fs.writeFileSync(path.join(dir, 'layout.pug'), LAYOUT);
    try {
        // Biến chung máy chủ đặt cho mọi trang (core): url(tên trang) và người dùng.
        const common = {url: (name, params) => `/${name}${params ? '?' + new URLSearchParams(params) : ''}`, user: {id: 1, username: 'thu', name: 'Thử'}};
        return pug.renderFile(file, Object.assign({basedir: dir, cache: false}, common, locals));
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
}

function attrsOf(s){
    const out = {};
    const re = /([^\s=]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|[^\s"'>]+))?/g;
    let m;
    while ((m = re.exec(s))){
        out[m[1]] = m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : (m[2] || '');
    }
    return out;
}
const decode = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** @returns {{text: string, conds: string[], tag: string}[]} */
function texts(html){
    const out = [];
    const stack = [];
    const conds = () => stack.flatMap(e => e.cond ? [e.cond] : []);
    const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)/g;
    let m;
    let raw = null; // trong script / style
    while ((m = re.exec(html))){
        if (m[0].startsWith('<!--')) continue;
        if (m[4] !== undefined){
            if (!raw && m[4].trim()) out.push({text: decode(m[4]).trim(), conds: conds(), tag: stack.length ? stack[stack.length - 1].tag : ''});
            continue;
        }
        const close = m[1] === '/';
        const tag = m[2].toLowerCase();
        if (raw){
            if (close && tag === raw) raw = null;
            continue;
        }
        if (close){
            const i = stack.map(e => e.tag).lastIndexOf(tag);
            if (i >= 0) stack.length = i;
            continue;
        }
        if (BLOCK.has(tag)){
            for (let i = stack.length - 1; i >= 0; i--){
                if (SCOPE_STOP.has(stack[i].tag)) break;
                if (stack[i].tag === 'p'){ stack.length = i; break; }
            }
        }
        const a = attrsOf(m[3] || '');
        const cond = a['v-if'] || a['v-show'] || a['v-else-if'] || (('v-else' in a) ? 'v-else' : null);
        const el = {tag, cond: cond ? decode(cond) : null};
        for (const k of ['title', 'placeholder']){
            if (a[k]) out.push({text: decode(a[k]), conds: conds().concat(el.cond ? [el.cond] : []), tag, attr: k});
        }
        if (tag === 'script' || tag === 'style'){ raw = tag; continue; }
        if (VOID.has(tag) || /\/\s*$/.test(m[3] || '')) continue;
        stack.push(el);
    }
    return out;
}

module.exports = {render, texts};

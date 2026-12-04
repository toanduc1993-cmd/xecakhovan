/**
 * YCBS-03 Gói C tắt: mọi trang web của XECA không hiện chữ "số kiện" (sửa lỗi kiểm thử lab 03/12/2026 — dòng "Chưa có tổng số kiện thực giao —
 * tài xế nhập từng dòng" hiện ở chi tiết yêu cầu khi xeca-khovan.packs.enabled tắt).
 * Dựng trang Pug ra HTML, phân tích theo luật trình duyệt (test/helpers/html-scope.js): mỗi chữ có "kiện" phải nằm dưới một điều kiện
 * v-if / v-show theo số kiện của máy chủ (packs.enabled, hasPacks, needs('packs_…')) — tắt thì máy chủ trả packs.enabled = false, không có
 * packs_total, không có nút set_packs (lib/packs.js visibleActions).
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {render, texts} = require('./helpers/html-scope');

const VIEWS = path.join(__dirname, '..', 'views');
const PACKS_COND = /packs|hasPacks/;
// Biến máy chủ một số trang cần khi dựng (không liên quan số kiện).
const LOCALS = {
    bbcl: {doc: {no: 'BB-1', step: 9, status: 'confirmed', data: {lines: [], photos: []}, created_at: new Date()}, req: {code: 'KV1-THU', meta: {}}, user: {}},
};
// Biến mô-đun đặt cho mọi trang (index.js: res.locals.kv).
const BASE = {canManage: true, canEdit: true, kv: {statusText: require('../lib/state-machine').STATUS_TEXT}};
const view = (file, extra) => render(path.join(VIEWS, file), Object.assign({}, BASE, LOCALS[file.replace('.pug', '')] || {}, extra || {}));
const leaks = file => texts(view(file))
    .filter(t => /kiện/i.test(t.text) && !t.conds.some(c => PACKS_COND.test(c)));

describe('Gói C tắt — trang web không lộ số kiện', () => {
    for (const file of fs.readdirSync(VIEWS).filter(f => f.endsWith('.pug'))){
        it(`${file}: mọi chữ "kiện" nằm dưới điều kiện số kiện`, () => {
            let bad;
            try {
                bad = leaks(file);
            } catch (e){
                // Trang cần biến máy chủ chưa giả lập: báo rõ để bổ sung LOCALS (không bỏ qua im lặng).
                assert.fail(`${file}: không dựng được (${e.message.split('\n')[0]}) — bổ sung biến vào LOCALS`);
            }
            assert.deepEqual(bad.map(t => `${t.tag}: ${t.text.slice(0, 80)}`), []);
        });
    }

    it('chi tiết yêu cầu: "Chưa có tổng số kiện thực giao" nằm trong khối v-if="packs && packs.enabled" sau khi trình duyệt dựng cây', () => {
        const t = texts(view('request.pug')).find(x => x.text.startsWith('Chưa có tổng số kiện thực giao'));
        assert.ok(t, 'có câu này trong trang');
        assert.ok(t.conds.includes('packs && packs.enabled'), `điều kiện tổ tiên: ${JSON.stringify(t.conds)}`);
    });

    it('bộ phân tích bắt đúng lỗi cũ: <div> trong p(v-if) thoát khỏi điều kiện', () => {
        const html = '<div><p v-if="packs && packs.enabled"><b>Số kiện</b><div><span>Chưa có tổng số kiện thực giao</span></div></p></div>';
        const t = texts(html).find(x => x.text.startsWith('Chưa có'));
        assert.deepEqual(t.conds, [], 'trình duyệt đóng <p> trước <div>: câu không còn dưới v-if');
    });

    it('biên bản chênh lệch có số kiện (máy chủ dựng) chỉ khi bản ghi có số kiện', () => {
        const withPacks = Object.assign({}, LOCALS.bbcl, {doc: Object.assign({}, LOCALS.bbcl.doc, {data: {lines: [], photos: [], packs: {expected: 3, received: 2}}})});
        assert.match(view('bbcl.pug', withPacks), /Số kiện:/);
        assert.doesNotMatch(view('bbcl.pug'), /Số kiện:/);
    });
});

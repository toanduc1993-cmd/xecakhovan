/**
 * ycbs03.4 — web: người nhận tại bến = tài xế đối tác được gán (Phần 2 mục B).
 * Dựng trang Pug ra HTML (test/helpers/html-scope.js) và đọc phần script của trang.
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {render, texts} = require('./helpers/html-scope');

const VIEWS = path.join(__dirname, '..', 'views');
const BASE = {canManage: true, canEdit: true, kv: {statusText: require('../lib/state-machine').STATUS_TEXT}};
const html = file => render(path.join(VIEWS, file), BASE);
const src = file => fs.readFileSync(path.join(VIEWS, file), 'utf8');

describe('Hộp "Xác nhận" / "Đổi tài xế đối tác"', () => {
    it('không còn ô người nhận, giờ hẹn, ghi chú người nhận; chọn tài xế xong có dòng chỉ đọc "Người nhận tại bến"', () => {
        const h = html('request.pug');
        assert.doesNotMatch(h, /form\.input\.receiver/);
        assert.doesNotMatch(h, /Người nhận tại bến — họ tên/);
        assert.doesNotMatch(h, /receiver_time_local"/);
        const line = texts(h).find(t => /Người nhận tại bến:/.test(t.text) && t.conds.some(c => /chosenPhone/.test(c)));
        assert.ok(line, 'dòng "Người nhận tại bến: <tên> · <số>" dưới điều kiện đã có số');
    });

    it('tài xế chưa có số: ô "Số điện thoại tài xế (chỉ khai một lần)" + "Lưu số"; nút Xác nhận khoá tới khi lưu', () => {
        const h = html('request.pug');
        assert.match(h, /Số điện thoại tài xế \(chỉ khai một lần\)/);
        assert.match(h, /Lưu số/);
        assert.match(h, /:disabled="busy \|\| needPhone"/);
        assert.match(src('request.pug'), /set_driver_phone/);
        // Gọi qua đường web có danh sách cho phép (index.js WEB_CALLS) — trả câu lỗi chi tiết của máy chủ.
        assert.match(fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8'), /'kv\.request': \[[^\]]*'set_driver_phone'/);
    });

    it('bỏ nút "Người nhận tại bến" trên chi tiết; nhãn vẫn còn cho nhật ký', () => {
        const s = src('request.pug');
        const actionText = s.slice(s.indexOf('var ACTION_TEXT'), s.indexOf('};', s.indexOf('var ACTION_TEXT')));
        assert.doesNotMatch(actionText, /set_receiver/);
        const logText = s.slice(s.indexOf('var LOG_TEXT'), s.indexOf('};', s.indexOf('var LOG_TEXT')));
        assert.match(logText, /set_receiver: 'Người nhận tại bến'/);
    });
});

describe('Màn Kho trung chuyển — bảng "Người thuộc kho"', () => {
    it('có cột Số điện thoại; tài xế chưa có số đánh dấu vàng "Chưa có số"; Quản trị sửa được', () => {
        const h = html('hubs.pug');
        assert.match(h, /<th[^>]*>Số điện thoại<\/th>/);
        const badge = texts(h).find(t => t.text === 'Chưa có số');
        assert.ok(badge && badge.conds.some(c => /is_driver/.test(c)));
        assert.match(h, /kt-badge--warning[^>]*>Chưa có số/);
        assert.match(src('hubs.pug'), /method: 'set_driver_phone'/);
    });
});

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');

/**
 * Chuẩn GMT+7 toàn hệ thống: app.js/config/index.js ép process.env.TZ='Asia/Ho_Chi_Minh'
 * TRƯỚC mọi tính toán thời gian. Giả lập server UTC bằng child process TZ=UTC rồi nạp
 * config — ranh giới ngày phải theo giờ VN (00:00 VN = 17:00Z hôm trước).
 */
function runNode(code) {
    return execFileSync(process.execPath, ['-e', code], {
        cwd: path.resolve(__dirname, '../../..'),
        env: Object.assign({}, process.env, { TZ: 'UTC', SA_CONFIG: undefined }),
        encoding: 'utf8',
    }).trim();
}

describe('chuẩn GMT+7 · server UTC nạp config → mọi mốc ngày theo giờ VN', () => {
    it('config/index.js ép TZ → getTimezoneOffset = -420 (GMT+7)', () => {
        const out = runNode(`require('./config'); console.log(new Date().getTimezoneOffset());`);
        assert.equal(out, '-420');
    });
    it("moment('yyyy-MM-dd').startOf('day') = 17:00Z hôm trước (00:00 VN) — hết lệch 7h", () => {
        const out = runNode(`require('./config'); const m = require('moment'); console.log(m('2026-07-13').startOf('day').toISOString());`);
        assert.equal(out, '2026-07-12T17:00:00.000Z');
    });
    it('kiểm chứng bug cũ: check-in 06:30 VN (23:30Z hôm trước) NẰM TRONG "hôm nay" theo GMT+7', () => {
        const out = runNode(`require('./config'); const m = require('moment');
            const checkin = new Date('2026-07-12T23:30:00Z'); // 06:30 sáng 13/07 giờ VN
            const start = m('2026-07-13').startOf('day').toDate();
            console.log(checkin >= start);`);
        assert.equal(out, 'true');
    });
    it('ÉP CỨNG: server đặt sẵn TZ=UTC vẫn bị ghi đè về Asia/Ho_Chi_Minh (triệt để)', () => {
        const out = execFileSync(process.execPath, ['-e', `require('./config'); console.log(process.env.TZ, new Date().getTimezoneOffset());`], {
            cwd: path.resolve(__dirname, '../../..'),
            env: Object.assign({}, process.env, { TZ: 'UTC' }),
            encoding: 'utf8',
        }).trim();
        assert.equal(out, 'Asia/Ho_Chi_Minh -420');
    });
});

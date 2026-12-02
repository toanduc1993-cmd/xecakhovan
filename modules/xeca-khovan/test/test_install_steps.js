/**
 * Cài đặt module theo bước có tên, lỗi bước cài đặt thì không mở cổng (lib/install-steps.js; ghi chú phát hành đợt 2
 * mục "Bản mới không khởi động được"). Sự cố 01/12/2026: mô tả thiết lập quá 250 ký tự làm cài đặt dừng giữa chừng mà máy chủ vẫn chạy.
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {InstallError, isTransient, runSteps, holdPortUntil} = require('../lib/install-steps');

function fakeLogger(){
    const lines = [];
    const rec = level => (obj, msg) => lines.push({level, obj, msg});
    // Đúng các mức của bộ ghi nhật ký lõi (core/services/logger.js): KHÔNG có fatal — lần chạy thật đầu tiên đã vấp lỗi này.
    return {lines, info: rec('info'), warn: rec('warn'), error: rec('error'), debug: rec('debug'), trace: rec('trace')};
}

/** App giả có startExpress trả http.Server thật (như lõi), để kiểm cổng có mở hay không. */
function fakeApp(){
    const logger = fakeLogger();
    const app = {logger, startExpress(){ return http.createServer((req, res) => res.end('ok')); }};
    return app;
}

const tick = () => new Promise(r => setImmediate(r));

describe('Cài đặt theo bước có tên (runSteps)', () => {
    it('chạy lần lượt, ghi nhật ký "xong bước" từng bước và "hoàn tất"', async () => {
        const log = fakeLogger();
        const order = [];
        const done = await runSteps([['một', async () => order.push(1)], ['hai', () => order.push(2)]], log);
        assert.deepEqual(done, ['một', 'hai']);
        assert.deepEqual(order, [1, 2]);
        assert.deepEqual(log.lines.map(l => [l.msg, l.obj.step || l.obj.steps]),
            [['xeca-khovan cài đặt: xong bước', 'một'], ['xeca-khovan cài đặt: xong bước', 'hai'], ['xeca-khovan cài đặt: hoàn tất', 2]]);
    });

    it('lỗi ở một bước: dừng, không chạy bước sau, lỗi nêu tên bước và lỗi gốc', async () => {
        const log = fakeLogger();
        let after = false;
        const cause = new Error('value too long for type character varying(250)');
        const err = await runSteps([['thiết lập', () => {}], ['quyền vai trò', async () => { throw cause; }], ['cuối', () => { after = true; }]], log)
            .then(() => null, e => e);
        assert.ok(err instanceof InstallError);
        assert.equal(err.step, 'quyền vai trò');
        assert.equal(err.cause, cause);
        assert.match(err.message, /bước "quyền vai trò": value too long/);
        assert.equal(after, false);
        assert.deepEqual(log.lines.map(l => l.obj.step), ['thiết lập'], 'nhật ký chỉ có bước đã xong');
    });
});

describe('Phân biệt lỗi kết nối tạm thời (isTransient)', () => {
    it('lỗi kết nối cơ sở dữ liệu / Redis là tạm thời', () => {
        for (const e of [Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), {code: 'ECONNREFUSED'}),
            Object.assign(new Error('x'), {code: 'ETIMEDOUT'}), Object.assign(new Error('terminating connection'), {code: '57P01'}),
            Object.assign(new Error('x'), {code: '08006'}), new Error('Connection terminated unexpectedly'),
            new Error('timeout exceeded when trying to connect'), new Error('Connection is closed.')]){
            assert.equal(isTransient(e), true, e.message);
            assert.equal(isTransient(new InstallError('bước', e)), true, 'xét theo lỗi gốc');
        }
    });

    it('lỗi dữ liệu, lỗi mã nguồn không phải tạm thời', () => {
        for (const e of [Object.assign(new Error('value too long for type character varying(250)'), {code: '22001'}),
            Object.assign(new Error('column "x" does not exist'), {code: '42703'}), new TypeError("Cannot read properties of undefined (reading 'PRINTABLE')"),
            null, undefined, 'chuỗi']){
            assert.equal(isTransient(e), false, String(e && e.message));
        }
    });
});

describe('Giữ cổng tới khi cài đặt xong (holdPortUntil)', () => {
    it('cài đặt lỗi: KHÔNG mở cổng, ghi lỗi nêu tên bước và lỗi gốc, thoát mã 1', async () => {
        const app = fakeApp();
        const exits = [];
        const installing = runSteps([['thiết lập', async () => { throw Object.assign(new Error('value too long'), {code: '22001'}); }]]);
        holdPortUntil(app, installing, {exit: c => exits.push(c)});
        const server = app.startExpress();
        assert.equal(server.listen(0), server, 'listen vẫn trả server như lõi chờ');
        await tick(); await tick();
        assert.equal(server.listening, false, 'cổng không mở');
        assert.deepEqual(exits, [1]);
        const fatal = app.logger.lines.find(l => l.level === 'error' && l.obj.fatal);
        assert.equal(fatal.obj.step, 'thiết lập');
        assert.equal(fatal.obj.err, 'value too long');
        assert.equal(fatal.obj.code, '22001');
        assert.match(fatal.msg, /ở bước "thiết lập" — KHÔNG mở cổng, thoát mã 1/);
    });

    it('cài đặt xong: mở cổng sau khi cài đặt xong, không thoát', async () => {
        const app = fakeApp();
        const exits = [];
        let finish;
        const installing = new Promise(r => { finish = r; });
        holdPortUntil(app, installing, {exit: c => exits.push(c)});
        const server = app.startExpress();
        server.listen(0);
        await tick();
        assert.equal(server.listening, false, 'chưa mở khi đang cài');
        finish(['thiết lập']);
        await new Promise(r => server.once('listening', r));
        assert.equal(server.listening, true);
        assert.deepEqual(exits, []);
        await new Promise(r => server.close(r));
    });

    it('lỗi kết nối tạm thời: giữ hành vi cũ — ghi lỗi, vẫn mở cổng, không thoát', async () => {
        const app = fakeApp();
        const exits = [];
        const installing = runSteps([['bảng giá mặc định', async () => {
            throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432'), {code: 'ECONNREFUSED'});
        }]]);
        holdPortUntil(app, installing, {exit: c => exits.push(c)});
        const server = app.startExpress();
        server.listen(0);
        await new Promise(r => server.once('listening', r));
        assert.deepEqual(exits, []);
        const e = app.logger.lines.find(l => l.level === 'error');
        assert.ok(e, 'có ghi lỗi');
        assert.equal(e.obj.transient, true);
        assert.equal(e.obj.step, 'bảng giá mặc định');
        assert.ok(!app.logger.lines.some(l => l.obj.fatal));
        await new Promise(r => server.close(r));
    });

    it('dùng được với bộ ghi nhật ký THẬT của lõi (không gọi mức không có)', async () => {
        const log = require('../../../core/services/logger');
        log.init({path: 'console', level: 'silent'});
        const app = {logger: log.getLogger('test-install-steps'), startExpress(){ return http.createServer(); }};
        const exits = [];
        holdPortUntil(app, Promise.reject(new InstallError('thiết lập', new Error('x'))), {exit: c => exits.push(c)});
        const server = app.startExpress();
        server.listen(0);
        await tick(); await tick();
        assert.deepEqual(exits, [1], 'thoát mã 1, không văng lỗi "không phải hàm"');
        assert.equal(server.listening, false);
    });

    it('lỗi cài đặt trước khi lõi mở cổng vẫn không làm hỏng tiến trình (không có lỗi chưa bắt)', async () => {
        const app = fakeApp();
        const exits = [];
        const installing = Promise.reject(new InstallError('quyền vai trò', new Error('x')));
        const outcome = holdPortUntil(app, installing, {exit: c => exits.push(c)});
        assert.deepEqual(await outcome, {ok: false, err: await installing.catch(e => e)});
        const server = app.startExpress();
        server.listen(0);
        await tick();
        assert.deepEqual(exits, [1]);
        assert.equal(server.listening, false);
    });
});

describe('Cài đặt thật của module (index.js) qua bước có tên', () => {
    function fakeDb(failOn){
        const written = [];
        const log = fakeLogger();
        const db = {
            app: {logger: log},
            getModel: name => ({categories: {PRINTABLE: 'printable'}, write: async s => {
                if (name === failOn) throw Object.assign(new Error('value too long for type character varying(250)'), {code: '22001'});
                written.push([name, s]);
            }}),
            pool: {query: async () => ({rows: [], rowCount: 0})},
            hasModel: () => false,
        };
        return {db, written, log};
    }

    it('lỗi khi ghi thiết lập: lỗi nêu bước "thiết lập", các bước sau không chạy', async () => {
        const {db, written, log} = fakeDb('res.setting');
        const err = await require('../index').install(db).then(() => null, e => e);
        assert.ok(err instanceof InstallError, String(err));
        assert.equal(err.step, 'thiết lập');
        assert.equal(err.cause.code, '22001');
        assert.ok(!written.some(([m]) => m === 'res.enum'), 'mẫu in không cài sau bước lỗi');
        assert.ok(!log.lines.some(l => l.obj.step), 'không bước nào xong');
    });

    it('lỗi ở mẫu in tờ khai: nhật ký có "xong bước thiết lập", lỗi nêu bước "mẫu in tờ khai"', async () => {
        const {db, log} = fakeDb('res.enum');
        const err = await require('../index').install(db).then(() => null, e => e);
        assert.equal(err.step, 'mẫu in tờ khai');
        assert.deepEqual(log.lines.filter(l => l.obj.step).map(l => l.obj.step), ['thiết lập']);
    });

    it('init() bọc startExpress của ứng dụng (giữ cổng chờ cài đặt)', () => {
        const mod = require('../index');
        const worker = require('../worker');
        const origListen = worker.listen;
        worker.listen = () => {};
        try {
            const {db} = fakeDb(null);
            const original = function(){ return http.createServer(); };
            const app = {db, logger: fakeLogger(), startExpress: original};
            mod.init(app);
            assert.notEqual(app.startExpress, original, 'startExpress đã được bọc');
        } finally {
            worker.listen = origListen;
        }
    });
});

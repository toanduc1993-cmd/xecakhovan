/**
 * Cài đặt module theo bước có tên (YCBS-03 đợt 2 — bảo vệ bước cài đặt; ghi chú phát hành đợt 2 mục "Bản mới không khởi động được").
 *
 * Trước đây install() chạy SAU khi máy chủ mở cổng (lõi gọi init() không chờ) và lỗi chỉ ghi một dòng "xeca-khovan install failed":
 * máy chủ vẫn phục vụ với cài đặt dở, các bước sau bước lỗi bị bỏ qua (sự cố 01/12/2026: mô tả thiết lập quá 250 ký tự).
 * Nay:
 *  - mỗi bước có tên; nhật ký ghi "xong bước" / "lỗi ở bước";
 *  - lỗi của chính bước cài đặt -> KHÔNG mở cổng, thoát mã 1 (Kubernetes giữ bản cũ vì bản mới không bao giờ sẵn sàng);
 *  - lỗi kết nối tạm thời tới cơ sở dữ liệu / Redis -> giữ hành vi cũ: ghi lỗi, máy chủ vẫn chạy (lõi tự kết nối lại khi dùng).
 * Giữ cổng: bọc app.startExpress để server.listen() chờ cài đặt xong — chỉ trong module, không sửa lõi.
 */
class InstallError extends Error {
    constructor(step, cause){
        super(`Cài đặt module xeca-khovan lỗi ở bước "${step}": ${cause && cause.message ? cause.message : cause}`);
        this.step = step;
        this.cause = cause;
    }
}

// Mã lỗi kết nối (Node / pg / ioredis) — không phải lỗi của bước cài đặt.
const TRANSIENT_CODES = ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH',
    '57P01', '57P02', '57P03', '53300'];
function isTransient(err){
    const e = err && err.cause ? err.cause : err;
    const code = String((e && e.code) || '');
    if (TRANSIENT_CODES.includes(code) || /^08/.test(code)) return true; // 08xxx: connection exception (PostgreSQL)
    return /Connection terminated|timeout exceeded when trying to connect|connect ECONNREFUSED|Redis connection|Connection is closed/i
        .test(String((e && e.message) || ''));
}

/**
 * Chạy lần lượt [[tên, hàm], ...]; lỗi ở bước nào thì ném InstallError(tên bước, lỗi gốc), không chạy bước sau.
 * @returns {string[]} tên các bước đã xong
 */
async function runSteps(steps, logger){
    const done = [];
    for (const [name, fn] of steps){
        try {
            await fn();
        } catch (e){
            throw new InstallError(name, e);
        }
        done.push(name);
        if (logger) logger.info({step: name}, 'xeca-khovan cài đặt: xong bước');
    }
    if (logger) logger.info({steps: done.length}, 'xeca-khovan cài đặt: hoàn tất');
    return done;
}

/**
 * Giữ cổng tới khi cài đặt xong: bọc app.startExpress (gọi sau init() của mọi module) để server.listen() chờ [installing].
 * Cài đặt lỗi (không phải lỗi kết nối tạm thời) -> ghi lỗi (fatal: true) nêu tên bước và lỗi gốc, thoát mã 1, không mở cổng.
 * @param {object} app SagaApp (app.startExpress, app.logger)
 * @param {Promise} installing
 * @param {{exit?: Function}} [opts] exit: thay process.exit trong kiểm thử
 */
function holdPortUntil(app, installing, {exit = code => process.exit(code)} = {}){
    const outcome = installing.then(() => ({ok: true}), err => ({ok: false, err}));
    const original = app.startExpress;
    app.startExpress = function(...args){
        const server = original.apply(this, args);
        const listen = server.listen.bind(server);
        server.listen = (...listenArgs) => {
            outcome.then(r => {
                if (r.ok) return listen(...listenArgs);
                const err = r.err;
                if (isTransient(err)){
                    // Hành vi cũ: ghi lỗi, máy chủ vẫn chạy.
                    app.logger.error({step: err.step, err: err.cause ? err.cause.message : err.message, transient: true},
                        'xeca-khovan install failed (lỗi kết nối tạm thời — máy chủ vẫn chạy)');
                    return listen(...listenArgs);
                }
                // Bộ ghi nhật ký của lõi (core/services/logger.js) chỉ có info / warn / error / debug / trace — không có fatal.
                app.logger.error({step: err.step, err: err.cause ? err.cause.message : err.message, code: err.cause && err.cause.code, fatal: true},
                    `xeca-khovan install failed ở bước "${err.step}" — KHÔNG mở cổng, thoát mã 1 (bản đang chạy giữ nguyên)`);
                exit(1);
            });
            return server;
        };
        return server;
    };
    return outcome;
}

module.exports = {InstallError, isTransient, runSteps, holdPortUntil, TRANSIENT_CODES};

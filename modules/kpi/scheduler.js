/**
 * scheduler.js — job hằng đêm của module KPI (đổi nghiệp vụ 2026-08-13).
 *
 * Màn Kết quả/App nay MẶC ĐỊNH đọc số tính sẵn trong kpi_actual (xem lib/results.build_row)
 * thay vì tính real-time — job này là nguồn ghi số đó:
 *   1. Mỗi đêm (mặc định 2h sáng — setting `kpi.scheduler.cron`) tính lại thực đạt các KPI
 *      nguồn 'auto' cho MỌI KỲ CÒN MỞ (compute_period — tôn trọng khoá kỳ/ghi đè tay).
 *   2. Kỳ đã qua MỐC CHỐT (0h ngày 6 tháng kế tiếp — auto_metrics.period_cutoff) mà chưa khoá:
 *      tính lần cuối rồi KHOÁ toàn kỳ → số bất biến, dữ liệu đơn/thanh toán có sửa sau đó
 *      cũng không đổi kết quả. Job các đêm sau bỏ qua kỳ đã khoá hết.
 *
 * Chạy qua BullMQ repeat (cùng nếp modules/loyalty/scheduler.js): jobId cố định nên nhiều
 * tiến trình pm2 cùng add cũng chỉ có MỘT lịch; đổi cron trong setting thì restart để nhận.
 */
const moment = require('moment');
const auto_metrics = require('./lib/auto_metrics');
const results = require('./lib/results');

const QUEUE_NAME = 'kpi-daily-results';
const DEFAULT_CRON = '0 2 * * *';

/** Lịch chạy từ setting `kpi.scheduler.cron` (seed ở lib/settings.js) — thiếu/lỗi → 2h sáng. */
async function resolve_cron(db) {
    try {
        const cron = await db.getModel('res.setting').readStr('kpi.scheduler.cron');
        if (cron) {
            return cron;
        }
    } catch (e) { /* setting chưa có → dùng mặc định */ }
    return DEFAULT_CRON;
}

/**
 * Kỳ còn phải chạy = kỳ có bản gán VÀ còn ≥1 assignment chưa khoá. Chỉ quét các kỳ gần
 * (từ 2 tháng trước tới nay + kỳ tương lai đã gán trước) — kỳ cũ hơn đã khoá từ các đêm trước,
 * không quét lại cả lịch sử. So sánh chuỗi 'YYYY-MM' đúng thứ tự thời gian vì định dạng cố định.
 */
async function open_periods(db, now) {
    const since = moment(now).subtract(2, 'months').format('YYYY-MM');
    const r = await db.pool.query({
        text: `SELECT a.period
               FROM kpi_assignment a
               LEFT JOIN kpi_actual t ON t.assignment = a.id
               WHERE a.period >= $1
               GROUP BY a.period
               HAVING COUNT(*) FILTER (WHERE COALESCE(t.locked, false) = false) > 0
               ORDER BY a.period`,
        values: [since],
    });
    return r.rows.map((row) => row.period);
}

/**
 * Một lượt chạy: tính thực đạt các kỳ còn mở, khoá kỳ đã qua mốc chốt.
 * `now` truyền được từ ngoài để test; lỗi 1 kỳ không chặn kỳ khác (ghi log, chạy tiếp).
 */
async function run_daily(db, { now } = {}) {
    const at = now ? moment(now) : moment();
    const log = db.app && db.app.logger;
    const periods = await open_periods(db, at);
    const out = { periods: [], locked: [] };
    for (const period of periods) {
        try {
            // compute_period bỏ qua dòng đã khoá / ghi đè tay; compute() tự lấy mốc chốt theo kỳ.
            const r = await results.compute_period(db, { period });
            out.periods.push({ period, computed: r.computed });
            // Qua mốc chốt (0h ngày 6 tháng kế tiếp) → khoá TOÀN KỲ ngay sau lượt tính cuối:
            // từ đây số bất biến; job/nút Làm mới/ghi tay đều không đổi được (trừ admin mở khoá).
            if (at.isSameOrAfter(moment(auto_metrics.period_cutoff(period)))) {
                await results.lock(db, { period, locked: true });
                out.locked.push(period);
            }
        } catch (e) {
            if (log) {
                log.error({ err: e.message, period }, 'kpi daily results failed for period');
            }
        }
    }
    if (log) {
        log.info(out, 'kpi daily results done');
    }
    return out;
}

/** Gắn queue + lịch lặp lúc boot (gọi từ index.js root.loaded). Không có Redis/queue → bỏ qua. */
function start(db) {
    if (typeof db.queue !== 'function') {
        return;
    }
    const queue = db.queue(QUEUE_NAME);
    queue.process(async () => {
        await run_daily(db);
    });
    resolve_cron(db).then((cron) => {
        queue.add({}, {
            repeat: { cron, tz: 'Asia/Ho_Chi_Minh' },
            jobId: `${QUEUE_NAME}-repeat`,
        }).catch((err) => db.app.logger.error({ err: err.message }, 'failed to schedule kpi daily results'));
    });
}

module.exports = { start, run_daily, open_periods, resolve_cron, QUEUE_NAME, DEFAULT_CRON };

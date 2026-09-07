/**
 * Scheduled task (sys.schedule → modules/system/schedule.js runner) — C3: đồng bộ tồn kho VNPOST từ btcom26.
 * Runner gọi execute({ db, args }) với args = phần sau tên script trong cột sys_schedule.task.
 *   task = "route/tasks/vnpost-stock-sync.js incremental"  → cron 30 6 * * *  (hằng ngày 06:30)
 *   task = "route/tasks/vnpost-stock-sync.js full"         → cron 0 5 * * 0   (Chủ nhật 05:00)
 * Hoãn (dữ liệu đêm chưa về) → lib tự tạo dòng sys.schedule chạy 1 lần sau 30' (tối đa 6 lần/ngày).
 * Kết quả ghi rt_vnpost_stock_sync_log; lỗi không ném để runner không đánh dấu job fail lặp.
 */
exports.execute = async function ({ db, args }) {
    const mode = /\bfull\b/i.test(String(args || '')) ? 'full' : 'incremental';
    const by = (String(args || '').match(/--by=(\S+)/) || [])[1];
    const M = db.getModel('rt.vnpost.stock');
    let r;
    try {
        r = await M.run_sync({ mode, triggered_by: by || 'schedule' });
    } catch (e) {
        // Thiếu provider/cấu hình → ghi log để màn admin thấy, không làm vỡ queue.
        const Log = db.getModel('rt.vnpost.stock.sync.log');
        await Log.write({ mode, status: 'error', started_at: new Date(), finished_at: new Date(), duration_ms: 0, message: e.message, errors: [{ message: e.message }], triggered_by: 'schedule' });
        r = { ok: false, status: 'error', message: e.message };
    }
    if (db.app && db.app.logger) db.app.logger.info({ mode, status: r.status, message: r.message }, 'vnpost-stock-sync');
    return r;
};

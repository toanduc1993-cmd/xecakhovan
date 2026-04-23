/**
 * Scheduled task: refresh toàn bộ materialized views liên quan báo cáo GT/BTNET.
 *
 * Thứ tự refresh bắt buộc theo dependency chain:
 *   1. mv_sale_gt_report             (nguồn — wrap vw_sale_gt_report)
 *   2. mv_btd_gt_monthly             (agg tháng từ mv_sale_gt_report)
 *   3. mv_btd_target_monthly         (agg tháng từ mv_sale_gt_report + bt_target)
 *   4. mv_btd_member_channel_monthly (agg tháng × nhóm kênh từ mv_sale_gt_report)
 *
 * 2-4 có thể refresh song song (cùng phụ thuộc vào 1), nhưng dùng tuần tự cho đơn
 * giản, tránh tăng contention. Mỗi MV có fallback non-concurrent nếu concurrent fail.
 *
 * Đăng ký qua sys.schedule với:
 *   - task = "sale/tasks/refresh-gt-report.js"
 *   - cron_string = "*\/15 * * * *"  (mỗi 15 phút)
 */
exports.execute = async function({db}){
    const names = [
        'sale.gt.report.mv',
        'btd.gt.monthly',
        'btd.target.monthly',
        'btd.member.channel.monthly',
    ];
    for (const name of names){
        const m = db.getModel(name);
        await m.refresh();
    }
};

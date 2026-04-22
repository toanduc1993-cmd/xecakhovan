/**
 * Scheduled task: refresh MV mv_sale_gt_report.
 *
 * Đăng ký qua sys.schedule với task = "sale/tasks/refresh-gt-report.js"
 * và cron_string = "*\/15 * * * *" (mỗi 15 phút).
 *
 * Entrypoint được gọi bởi modules/system/schedule.js → TaskQueue processor.
 */
exports.execute = async function({db}){
    const MV = db.getModel('sale.gt.report.mv');
    await MV.refresh();
};

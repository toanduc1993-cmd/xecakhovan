/**
 * Scheduled task: refresh materialized view phục vụ dashboard "Chi phí dịch vụ kho FMCG".
 *
 * MV cần refresh:
 *   1. mv_tp_warehouse_cost_monthly (wrap vw_tp_warehouse_cost_monthly)
 *
 * vw_tp_warehouse_cost_latest là VIEW (không materialized) — đọc trực tiếp từ MV
 * nên không cần refresh riêng.
 *
 * Đăng ký qua sys.schedule với:
 *   - task = "transport/tasks/refresh-cost-report.js"
 *   - cron_string = "0 * * * *"  (mỗi giờ — chi phí kho đổi theo tháng nên dư)
 */
exports.execute = async function ({ db }) {
    const names = [
        'tp.warehouse.cost.monthly.mv',
    ];
    for (const name of names) {
        const m = db.getModel(name);
        await m.refresh();
    }
};

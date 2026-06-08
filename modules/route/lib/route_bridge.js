/**
 * Bridge tuyến rt.* → pilot: chiếu (rt_route_line × CVKD phân công × ngày) thành bản ghi
 * bt_saleman_route để App pilot (bt.saleman/today_route) thấy tuyến. Logic thuần (test được).
 *
 * Quy ước ngày: 2..8 (T2..CN), KHỚP bt_saleman_route + nhãn UI "Thứ trong tuần (vd 2,4)".
 * weekdays trống hoặc chứa 0 = mọi ngày (2..8).
 */
const ALL_DAYS = [2, 3, 4, 5, 6, 7, 8];

/** Mảng weekdays (giá trị 2..8) → danh sách ngày; trống/[0] → mọi ngày. */
function daysOf(weekdays) {
    const arr = Array.isArray(weekdays) ? weekdays.filter((d) => Number.isInteger(d)) : [];
    if (!arr.length || arr.includes(0)) return ALL_DAYS.slice();
    return [...new Set(arr.filter((d) => d >= 2 && d <= 8))].sort((a, b) => a - b);
}

/**
 * @param {Array} lines  rt_route_line của tuyến [{customer, weekdays, sequence, active}]
 * @param {Array} salesmanIds  CVKD được phân công tuyến (rt_route_assignment.saleman)
 * @param {number} routeId  id tuyến (gắn external_id để rebuild idempotent)
 * @returns {Array} bản ghi bt_saleman_route mong muốn [{saleman_id, customer_id, day_of_week, sequence, external_id}]
 */
function projectRouteLines(lines, salesmanIds, routeId) {
    const out = [];
    const seen = new Set();
    for (const sid of salesmanIds || []) {
        for (const l of lines || []) {
            if (l.active === false || l.customer == null) continue;
            for (const d of daysOf(l.weekdays)) {
                const key = `${sid}|${l.customer}|${d}`;
                if (seen.has(key)) continue;
                seen.add(key);
                out.push({
                    saleman_id: sid,
                    customer_id: l.customer,
                    day_of_week: d,
                    sequence: l.sequence || 0,
                    external_id: `route:${routeId}`,
                });
            }
        }
    }
    return out;
}

module.exports = { ALL_DAYS, daysOf, projectRouteLines };

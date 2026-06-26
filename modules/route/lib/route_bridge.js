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
 * Chuẩn hoá visit_weekdays CẤP TUYẾN (rt_route.visit_weekdays): int[] 2..8, loại trùng/ngoài khoảng,
 * sắp tăng. Trống hoặc chứa 0 (không giới hạn) → [] (lưu rỗng cho rõ "không giới hạn theo thứ").
 */
function normalizeVisitWeekdays(input) {
    const arr = Array.isArray(input) ? input.map((d) => parseInt(d, 10)).filter((d) => Number.isInteger(d)) : [];
    if (!arr.length || arr.includes(0)) return [];
    return [...new Set(arr.filter((d) => d >= 2 && d <= 8))].sort((a, b) => a - b);
}

/**
 * @param {Array} lines  rt_route_line của tuyến [{customer, weekdays, sequence, active}]
 * @param {Array} salesmanIds  CVKD được phân công tuyến (rt_route_assignment.saleman)
 * @param {number} routeId  id tuyến (gắn external_id để rebuild idempotent)
 * @param {boolean} [unlimited]  tuyến "Không giới hạn" → MỌI line chiếu thành mọi ngày (2..8),
 *        bỏ qua weekdays cấp line. Để App pilot (bt_saleman_route) thấy KH mọi ngày = đúng tuyến.
 * @returns {Array} bản ghi bt_saleman_route mong muốn [{saleman_id, customer_id, day_of_week, sequence, external_id}]
 */
function projectRouteLines(lines, salesmanIds, routeId, unlimited) {
    const out = [];
    const seen = new Set();
    for (const sid of salesmanIds || []) {
        for (const l of lines || []) {
            if (l.active === false || l.customer == null) continue;
            const days = unlimited ? ALL_DAYS.slice() : daysOf(l.weekdays);
            for (const d of days) {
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

/**
 * Ngày hiệu lực của 1 line trong 1 tuyến (đọc thẳng rt.*, tính tại query):
 * - tuyến unlimited → mọi ngày (2..8);
 * - line có weekdays riêng → dùng weekdays đó (giao với visit_weekdays cấp tuyến nếu tuyến có giới hạn);
 * - line không có weekdays → theo visit_weekdays cấp tuyến (nếu có), ngược lại mọi ngày.
 */
function effectiveLineDays(route, line) {
    if (route && route.unlimited) return ALL_DAYS.slice();
    const routeWd = normalizeVisitWeekdays(route && route.visit_weekdays); // [] = không giới hạn
    const lineWd = normalizeVisitWeekdays(line && line.weekdays);          // [] = không chỉ định
    if (lineWd.length) {
        return routeWd.length ? lineWd.filter((d) => routeWd.includes(d)) : lineWd;
    }
    return routeWd.length ? routeWd : ALL_DAYS.slice();
}

/**
 * Chọn điểm bán áp dụng cho 1 ngày (dow 2..8) từ rt.*, KHỬ TRÙNG customer (giữ sequence nhỏ nhất).
 * @param {Object} routeById  map routeId → { unlimited, visit_weekdays, active }
 * @param {Array}  lines      rt_route_line [{route, customer, weekdays, sequence, active}]
 * @returns {Array} [{ customer, sequence }] đã sắp theo sequence tăng
 */
function selectLinesForDay(routeById, lines, dow) {
    const byCustomer = new Map();
    for (const l of lines || []) {
        if (!l || l.active === false || l.customer == null) continue;
        const route = routeById[l.route];
        if (!route || route.active === false) continue;
        const days = effectiveLineDays(route, l);
        if (!days.includes(dow)) continue;
        const seq = l.sequence || 0;
        const prev = byCustomer.get(l.customer);
        if (prev == null || seq < prev) byCustomer.set(l.customer, seq);
    }
    return [...byCustomer.entries()]
        .map(([customer, sequence]) => ({ customer, sequence }))
        .sort((a, b) => a.sequence - b.sequence || a.customer - b.customer);
}

/** Đếm số KH (distinct) theo từng ngày 2..8 từ rt.* (suy như selectLinesForDay). */
function countByDay(routeById, lines) {
    const counts = {};
    for (const d of ALL_DAYS) counts[d] = selectLinesForDay(routeById, lines, d).length;
    return counts;
}

module.exports = {
    ALL_DAYS, daysOf, normalizeVisitWeekdays, projectRouteLines,
    effectiveLineDays, selectLinesForDay, countByDay,
};

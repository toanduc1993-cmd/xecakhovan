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
 * ⚠ bt_saleman_route = bảng PILOT CŨ, chỉ còn GHI (rebuild khi đổi dòng/phân công), KHÔNG còn ai đọc
 * (today_route App + web đọc thẳng rt.* qua effectiveLineDays/selectLinesForDay) — TODO drop.
 * @param {Array} lines  rt_route_line của tuyến [{customer, weekdays, sequence, active}]
 * @param {Array} salesmanIds  CVKD được phân công tuyến (rt_route_assignment.saleman)
 * @param {number} routeId  id tuyến (gắn external_id để rebuild idempotent)
 * @param {Object} [route]  bản ghi rt.route { unlimited, visit_weekdays } → ngày của mỗi dòng tính bằng
 *        effectiveLineDays(route, line) cho NHẤT QUÁN với mọi engine đọc (09/09). Tương thích: truyền
 *        boolean (chữ ký cũ `unlimited`) vẫn hiểu.
 * @returns {Array} bản ghi bt_saleman_route mong muốn [{saleman_id, customer_id, day_of_week, sequence, external_id}]
 */
function projectRouteLines(lines, salesmanIds, routeId, route) {
    const out = [];
    const seen = new Set();
    const routeObj = typeof route === 'boolean' ? { unlimited: route } : (route || {});
    for (const sid of salesmanIds || []) {
        for (const l of lines || []) {
            if (l.active === false || l.customer == null) continue;
            const days = effectiveLineDays(routeObj, l);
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
 * ENGINE DUY NHẤT (chốt 09/09) — ngày hiệu lực của 1 dòng trong 1 tuyến, đọc thẳng rt.*, trả 2..8:
 * - tuyến `unlimited` → ALL_DAYS (mọi ngày);
 * - dòng có weekdays (2..8, không rỗng/không chứa 0) → DÙNG THỨ CỦA DÒNG (dòng ghi đè tuyến — KHÔNG giao:
 *   giao rỗng = "không bao giờ ghé" là bẫy);
 * - dòng không có → visit_weekdays cấp tuyến (nếu có); còn lại → ALL_DAYS.
 * Cả rt_route.visit_weekdays lẫn rt_route_line.weekdays LƯU 2..8 (2=T2 … 8=CN). lib/schedule.effectiveWeekdays
 * chỉ là lớp bọc quy đổi kết quả này sang 1..7 iso (moment.isoWeekday + payload App).
 */
function effectiveLineDays(route, line) {
    if (route && route.unlimited) return ALL_DAYS.slice();
    const lineWd = normalizeVisitWeekdays(line && line.weekdays);          // [] = không chỉ định
    if (lineWd.length) return lineWd;
    const routeWd = normalizeVisitWeekdays(route && route.visit_weekdays); // [] = không giới hạn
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

/**
 * Tối ưu thứ tự ghé điểm (TSP heuristic) — logic thuần trên ma trận khoảng cách.
 * Dùng cho rt.route/optimize (E-BE-8.1). Nguồn ma trận: Goong Distance Matrix.
 */

/** Tổng quãng đường của 1 thứ tự (mảng index, đường mở từ điểm đầu → cuối). */
function routeDistance(matrix, order) {
    let d = 0;
    for (let i = 0; i < order.length - 1; i++) {
        const seg = matrix[order[i]][order[i + 1]];
        if (seg === Infinity) return Infinity;
        d += seg;
    }
    return d;
}

/** Nearest-neighbor: từ `start`, lần lượt chọn waypoint gần nhất chưa thăm. */
function nearestNeighbor(matrix, start, waypoints) {
    const visited = new Set([start]);
    const order = [];
    let current = start;
    while (order.length < waypoints.length) {
        let best = Infinity;
        let bestIdx = -1;
        for (const w of waypoints) {
            if (visited.has(w)) continue;
            const dist = matrix[current][w];
            if (dist < best) { best = dist; bestIdx = w; }
        }
        if (bestIdx === -1) break;
        visited.add(bestIdx);
        order.push(bestIdx);
        current = bestIdx;
    }
    return order;
}

/** 2-opt: cải thiện 1 thứ tự đầy đủ (giữ cố định điểm đầu order[0]). */
function twoOpt(matrix, route) {
    let best = route.slice();
    let improved = true;
    while (improved) {
        improved = false;
        for (let i = 1; i < best.length - 1; i++) {
            for (let k = i + 1; k < best.length; k++) {
                const candidate = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
                if (routeDistance(matrix, candidate) < routeDistance(matrix, best) - 1e-9) {
                    best = candidate;
                    improved = true;
                }
            }
        }
    }
    return best;
}

/**
 * Tối ưu thứ tự n điểm (index 0..n-1), cố định điểm đầu là 0.
 * @returns {{order:number[], before:number, after:number}} order theo index, KPI trước/sau (m).
 */
function optimizeOrder(matrix, n) {
    if (n <= 2) {
        const trivial = Array.from({ length: n }, (_, i) => i);
        const d = routeDistance(matrix, trivial);
        return { order: trivial, before: d, after: d };
    }
    const current = Array.from({ length: n }, (_, i) => i);
    const waypoints = current.slice(1);
    const nn = [0].concat(nearestNeighbor(matrix, 0, waypoints));
    const opt = twoOpt(matrix, nn);
    return {
        order: opt,
        before: routeDistance(matrix, current),
        after: routeDistance(matrix, opt),
    };
}

module.exports = { routeDistance, nearestNeighbor, twoOpt, optimizeOrder };

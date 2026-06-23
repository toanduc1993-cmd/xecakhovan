const axios = require('axios');
const querystring = require('querystring');

const GOONG_BASE = 'https://rsapi.goong.io/';

class DirectionsService {
    constructor(apiKey) {
        this.apiKey = apiKey;
        this.baseURL = GOONG_BASE;
    }

    /** GET JSON từ Goong REST (axios — axios ném lỗi khi status >= 400, giữ ngữ nghĩa cũ của bent). */
    async _get(path) {
        const res = await axios.get(this.baseURL + path, { timeout: 15000 });
        return res.data;
    }

    /**
     * Get distance matrix between all points using Goong Distance Matrix API
     * @param {Array} points - [{lat, lng}, ...]
     * @returns {Array} matrix[i][j] = distance in meters from point i to point j
     */
    async getDistanceMatrix(points) {
        const origins = points.map(p => `${p.lat},${p.lng}`).join('|');
        const destinations = origins; // same set

        const qs = querystring.stringify({
            origins: origins,
            destinations: destinations,
            vehicle: 'car',
            api_key: this.apiKey
        });

        const result = await this._get('DistanceMatrix?' + qs);
        // Goong có thể không trả `status` → chấp nhận khi có `rows` (tránh ném nhầm như Direction).
        if (!result || !result.rows || !result.rows.length) {
            throw new Error('Distance Matrix API error: ' + ((result && result.status) || 'no rows'));
        }

        // Parse matrix: rows[i].elements[j].distance.value
        const matrix = [];
        for (const row of result.rows) {
            const distances = row.elements.map(el => {
                return el.status === 'OK' ? el.distance.value : Infinity;
            });
            matrix.push(distances);
        }
        return matrix;
    }

    /**
     * Nearest-neighbor algorithm for TSP (Traveling Salesman Problem)
     * Starts from origin, greedily visits the nearest unvisited waypoint
     * @param {Array} matrix - distance matrix
     * @param {number} originIdx - starting point index
     * @returns {Array} ordered indices of waypoints (excluding origin)
     */
    nearestNeighborOrder(matrix, originIdx, waypointIndices) {
        const visited = new Set();
        const order = [];
        let current = originIdx;

        while (order.length < waypointIndices.length) {
            let bestDist = Infinity;
            let bestIdx = -1;
            for (const idx of waypointIndices) {
                if (visited.has(idx)) continue;
                const dist = matrix[current][idx];
                if (dist < bestDist) {
                    bestDist = dist;
                    bestIdx = idx;
                }
            }
            if (bestIdx === -1) break;
            visited.add(bestIdx);
            order.push(bestIdx);
            current = bestIdx;
        }
        return order;
    }

    /**
     * Get optimized route: uses Distance Matrix + nearest-neighbor + Directions
     * @param {Object} origin - {lat, lng} starting point
     * @param {Array} waypoints - [{lat, lng}, ...] delivery points
     * @returns {Object} { waypoint_order, overview_polyline, legs, total_distance, total_duration }
     */
    async getOptimizedRoute(origin, waypoints) {
        // Build all points: [origin, ...waypoints]
        const allPoints = [origin, ...waypoints];

        // Step 1: Get distance matrix
        const matrix = await this.getDistanceMatrix(allPoints);

        // Step 2: Nearest-neighbor optimization (origin = index 0)
        const waypointIndices = waypoints.map((_, i) => i + 1); // indices 1..n
        const optimizedIndices = this.nearestNeighborOrder(matrix, 0, waypointIndices);

        // waypoint_order: map back to original waypoint indices (0-based)
        const waypoint_order = optimizedIndices.map(idx => idx - 1);

        // Step 3: Get actual route via Directions API in optimized order
        const orderedPoints = optimizedIndices.map(idx => allPoints[idx]);
        const routeResult = await this.getDirections(origin, orderedPoints);

        return {
            waypoint_order: waypoint_order,
            overview_polyline: routeResult.overview_polyline,
            legs: routeResult.legs,
            total_distance: routeResult.total_distance,
            total_duration: routeResult.total_duration,
        };
    }

    /**
     * Get directions from origin through ordered waypoints
     * @param {Object} origin - {lat, lng}
     * @param {Array} orderedWaypoints - [{lat, lng}, ...] in delivery order
     * @returns {Object} { overview_polyline, legs, total_distance, total_duration }
     */
    async getDirections(origin, orderedWaypoints) {
        // Goong Directions: origin → destination (semicolon-separated for multiple stops)
        const originStr = `${origin.lat},${origin.lng}`;
        const destinationStr = orderedWaypoints.map(p => `${p.lat},${p.lng}`).join(';');

        const qs = querystring.stringify({
            origin: originStr,
            destination: destinationStr,
            vehicle: 'car',
            api_key: this.apiKey
        });

        const result = await this._get('Direction?' + qs);
        // Goong (drop-in Google) có thể KHÔNG trả field `status` → chỉ cần có `routes` là hợp lệ.
        // (Trước đây ép `status === 'OK'` làm ném lỗi "no routes" dù routes hợp lệ.)
        if (!result || !result.routes || !result.routes.length) {
            const raw = JSON.stringify(result || {}).slice(0, 200); // phản hồi Goong, KHÔNG chứa api_key
            throw new Error('Directions API error: ' + ((result && result.status) || 'no routes') + ' | resp=' + raw);
        }

        const route = result.routes[0];
        return {
            overview_polyline: route.overview_polyline ? route.overview_polyline.points : '',
            legs: route.legs.map(leg => ({
                distance: leg.distance,
                duration: leg.duration,
                start_address: leg.start_address,
                end_address: leg.end_address
            })),
            total_distance: route.legs.reduce((t, l) => t + l.distance.value, 0),
            total_duration: route.legs.reduce((t, l) => t + l.duration.value, 0),
        };
    }
}

module.exports = DirectionsService;

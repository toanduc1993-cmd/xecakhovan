const bent = require('bent');
const querystring = require('querystring');

class DirectionsService {
    constructor(apiKey) {
        this.apiKey = apiKey;
        this._get = bent('https://rsapi.goong.io/', 'GET', 'json');
    }

    /**
     * Get distance matrix between all points using Goong Distance Matrix API
     * @param {Array} points - [{lat, lng}, ...]
     * @returns {Array} matrix[i][j] = distance in meters from point i to point j
     */
    async getDistanceMatrix(points) {
        let origins = points.map(p => `${p.lat},${p.lng}`).join('|');
        let destinations = origins; // same set

        let qs = querystring.stringify({
            origins: origins,
            destinations: destinations,
            vehicle: 'car',
            api_key: this.apiKey
        });

        let result = await this._get('DistanceMatrix?' + qs);
        if (result.status !== 'OK') {
            throw new Error('Distance Matrix API error: ' + (result.status || 'unknown'));
        }

        // Parse matrix: rows[i].elements[j].distance.value
        let matrix = [];
        for (let row of result.rows) {
            let distances = row.elements.map(el => {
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
        let visited = new Set();
        let order = [];
        let current = originIdx;

        while (order.length < waypointIndices.length) {
            let bestDist = Infinity;
            let bestIdx = -1;
            for (let idx of waypointIndices) {
                if (visited.has(idx)) continue;
                let dist = matrix[current][idx];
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
        let allPoints = [origin, ...waypoints];

        // Step 1: Get distance matrix
        let matrix = await this.getDistanceMatrix(allPoints);

        // Step 2: Nearest-neighbor optimization (origin = index 0)
        let waypointIndices = waypoints.map((_, i) => i + 1); // indices 1..n
        let optimizedIndices = this.nearestNeighborOrder(matrix, 0, waypointIndices);

        // waypoint_order: map back to original waypoint indices (0-based)
        let waypoint_order = optimizedIndices.map(idx => idx - 1);

        // Step 3: Get actual route via Directions API in optimized order
        let orderedPoints = optimizedIndices.map(idx => allPoints[idx]);
        let routeResult = await this.getDirections(origin, orderedPoints);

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
        let originStr = `${origin.lat},${origin.lng}`;
        let destinationStr = orderedWaypoints.map(p => `${p.lat},${p.lng}`).join(';');

        let qs = querystring.stringify({
            origin: originStr,
            destination: destinationStr,
            vehicle: 'car',
            api_key: this.apiKey
        });

        let result = await this._get('Direction?' + qs);
        if (result.status !== 'OK' || !result.routes || !result.routes.length) {
            throw new Error('Directions API error: ' + (result.status || 'no routes'));
        }

        let route = result.routes[0];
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

const Model = require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
const moment = require('moment');

class TpTrip extends Model {
    constructor(db) {
        super("tp_trip", {
            id: { pk: true, datatype: "serial", label: 'ID' },
            vehicle: { datatype: DATATYPES.INTEGER, required: true, relationship: { model: 'tp.vehicle' }, label: 'Xe' },
            driver: { datatype: DATATYPES.INTEGER, required: true, relationship: { model: 'tp.driver' }, label: 'Lái xe' },
            assistant: { datatype: DATATYPES.INTEGER, relationship: { model: 'res.party' }, label: 'Phụ xe' },
            planned_date: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày xuất phát' },
            planned_time: { datatype: DATATYPES.STRING, label: 'Thời gian' },
            status: { datatype: DATATYPES.SMALLINT, label: 'Trạng thái', required: true },
            notes: { datatype: DATATYPES.STRING, label: 'Ghi chú' },
            weight: { datatype: DATATYPES.FLOAT, label: 'Trọng lượng', default: 0 },
            volume: { datatype: DATATYPES.FLOAT, label: 'Thể tích (m³)', default: 0 },
            weight_capacity: { datatype: DATATYPES.FLOAT, label: 'Tải trọng xe (kg)', default: 0 },
            volume_capacity: { datatype: DATATYPES.FLOAT, label: 'Dung tích xe (m³)', default: 0 },
            weight_used_percent: { datatype: DATATYPES.FLOAT, label: 'Khối lượng (%)', default: 0 },
            volume_used_percent: { datatype: DATATYPES.FLOAT, label: 'Thể tích (%)', default: 0 },
            weight_empty_percent: { datatype: DATATYPES.FLOAT, label: 'Rỗng khối lượng (%)', default: 100 },
            volume_empty_percent: { datatype: DATATYPES.FLOAT, label: 'Rỗng thể tích (%)', default: 100 },
            actual_km: { datatype: DATATYPES.FLOAT, label: 'Km thực tế', default: 0 },
            fuel_cost: { datatype: DATATYPES.FLOAT, label: 'Nhiên liệu (VND)', default: 0 },
            toll_cost: { datatype: DATATYPES.FLOAT, label: 'Cầu đường (VND)', default: 0 },
            driver_cost: { datatype: DATATYPES.FLOAT, label: 'Nhân công lái xe (VND)', default: 0 },
            other_cost: { datatype: DATATYPES.FLOAT, label: 'Chi phí khác (VND)', default: 0 },
        }, db);

        this.statuses = {
            DRAFT: { id: 1, text: 'Mới' },
            ON_ROAD: { id: 20, text: 'Đang đi' },
            COMPLETED: { id: 80, text: 'Hoàn thành' },
            CANCELED: { id: 99, text: 'Hủy' },
        }
        this.fields.status.options = Object.values(this.statuses);
    }

    lines(){
        return this.db.getModel('tp.trip.line');
    }

    /**
     * Haversine distance (km) between 2 coordinates
     */
    _haversine(lat1, lng1, lat2, lng2) {
        const R = 6371;
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLng = (lng2 - lng1) * Math.PI / 180;
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
            + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180)
            * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    /**
     * Build distance matrix between all points
     */
    _buildDistMatrix(origin, points) {
        let all = [origin, ...points];
        let n = all.length;
        let dist = [];
        for (let i = 0; i < n; i++) {
            dist[i] = [];
            for (let j = 0; j < n; j++) {
                dist[i][j] = i === j ? 0 : this._haversine(all[i].lat, all[i].lng, all[j].lat, all[j].lng);
            }
        }
        return dist;
    }

    /**
     * Total route distance for a given order
     * route[0] = origin (index 0), route[1..n] = delivery points (indices 1..n)
     */
    _routeDistance(dist, route) {
        let total = 0;
        for (let i = 0; i < route.length - 1; i++) {
            total += dist[route[i]][route[i + 1]];
        }
        return total;
    }

    /**
     * Nearest-neighbor to build initial route
     */
    _nearestNeighbor(dist, n) {
        let route = [0]; // start from origin
        let visited = new Set([0]);
        let current = 0;
        for (let step = 1; step <= n; step++) {
            let bestDist = Infinity;
            let bestIdx = -1;
            for (let j = 1; j <= n; j++) {
                if (visited.has(j)) continue;
                if (dist[current][j] < bestDist) {
                    bestDist = dist[current][j];
                    bestIdx = j;
                }
            }
            if (bestIdx === -1) break;
            route.push(bestIdx);
            visited.add(bestIdx);
            current = bestIdx;
        }
        return route;
    }

    /**
     * 2-opt improvement: repeatedly reverse segments to shorten the route
     */
    _twoOpt(dist, route) {
        let n = route.length;
        let improved = true;
        while (improved) {
            improved = false;
            for (let i = 1; i < n - 1; i++) {
                for (let j = i + 1; j < n; j++) {
                    // Cost of current edges: (i-1 -> i) + (j -> j+1 or end)
                    let d1 = dist[route[i - 1]][route[i]];
                    let d2 = j + 1 < n ? dist[route[j]][route[j + 1]] : 0;
                    // Cost after reversing segment [i..j]: (i-1 -> j) + (i -> j+1 or end)
                    let d3 = dist[route[i - 1]][route[j]];
                    let d4 = j + 1 < n ? dist[route[i]][route[j + 1]] : 0;
                    if (d3 + d4 < d1 + d2) {
                        // Reverse segment [i..j]
                        let segment = route.slice(i, j + 1).reverse();
                        route.splice(i, segment.length, ...segment);
                        improved = true;
                    }
                }
            }
        }
        return route;
    }

    /**
     * Optimized route: nearest-neighbor + 2-opt improvement
     * @param {Object} origin - {lat, lng} starting point
     * @param {Array} points - [{idx, lat, lng}, ...]
     * @returns {Array} ordered original indices
     */
    _optimizeOrder(origin, points) {
        if (points.length <= 1) return points.map(p => p.idx);

        // Build distance matrix: index 0 = origin, 1..n = points
        let dist = this._buildDistMatrix(origin, points);

        // Step 1: Nearest-neighbor initial route
        let route = this._nearestNeighbor(dist, points.length);

        // Step 2: 2-opt improvement
        route = this._twoOpt(dist, route);

        // Map back to original indices (skip index 0 = origin)
        return route.slice(1).map(i => points[i - 1].idx);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.TRIP.id,
            delete: auth.TRIP.id,
            pick: auth.TRIP_PICK.id,
            deliver: auth.TRIP_DROP.id,
            delivery_failed: auth.TRIP_DROP.id,
            reappoint: auth.TRIP_DROP.id,
            complete: auth.TRIP_COMPLETE.id,
            optimize_route: auth.TRIP.id,
        }
    }

    async _update_status(id, pre, target) {
        let order = await this.findById(id);
        //this status checking is not 100% guaranted
        if ((Array.isArray(pre) && pre.includes(order.status)) ||
            order.status == pre) {
            let _client = await this.pool.connect();
            try {
                await _client.query("BEGIN");
                let rs = await super.write({
                    id,
                    status: target
                }, { _client });
                await _client.query("COMMIT");
                _client.emit('committed');
                await this.db.log(this.user.username, 'Cập nhật trạng thái chuyến', 'tp.trip.update', { id, from: order.status, to: target }, id);
                return rs;
            } catch (e) {
                await _client.query("ROLLBACK");
                throw e;
            } finally {
                _client.release();
            }
        } else {
            throw new Error("Không thể thay đổi trạng thái.")
        }
    }

    async complete(id) {
        //all order must be delivered
        const Line = this.db.getModel('tp.trip.line');
        let pending = await Line.count([['trip', '=', id], ['status', '<', 30]]);
        if (pending > 0){
            throw new Error('Chuyến có đơn chưa hoàn thành');
        }

        return this._update_status(id, [
            this.statuses.ON_ROAD.id,
            this.statuses.DRAFT.id], this.statuses.COMPLETED.id);
    }

    async pick(id) {
        let line = await this.lines().findById(id);
        if (line.status != this.lines().statuses.DRAFT.id) {
            throw new Error("Trạng thái không được phép thực hiện");
        }
        const Order = this.db.getModel("tp.order", this.context);
        const History = this.db.getModel('tp.order.history');
        let trip;
        if (!this._user_can(auth.TRIP_VIEW_ALL.id)){
            trip = await this.findById(line.trip);
            if (trip.driver != this.user.party_id && trip.assistant != this.user.party_id){
                throw new Error('Bạn không phải là lái hoặc phụ xe');
            }
        }
        //make sure all line are issued
        const TpOrderLine = this.db.getModel('tp.order.line');
        const Setting = this.db.getModel('res.setting');
        let check_inventory = await Setting.readBool('transport.force_pick_inventory_shipped');
        if (check_inventory){
            //2 = da xuat kho
            //khong kiem tra doi voi don nhap kho.
            let unissued = await TpOrderLine.count([
                    ['tporder', '=', line.tporder], ['inv.operation', '<>', 1], ['l.status', 'IN', [1,9,11]]], {
                joins: [
                    {to: 'tp.order.wh', by: 'id', column: 'torder_line', as: 'wh'},
                    {to: 'wh.inventory.line', by: 'wh.inventory_line', column: 'id', as: 'l'},
                    {to: 'wh.inventory', by: 'l.inventory', column: 'id', as: 'inv'},
                ]
            });
            if (unissued > 0){
                throw new Error('Hàng chưa xuất kho');
            }
        }

        let _client = await this.pool.connect();
        try {
            _client.query("BEGIN");
            //
            line.status = this.lines().statuses.PICKED.id;
            await this.lines().write(line, { _client });
            let order = await Order.findById(line.tporder);
            if (order.status == Order.statuses.READY.id) {
                if (!trip){
                    trip = await this.findById(line.trip);
                }
                //get assistant name and mobile
                let opts = {_client}
                try {
                    const Party = this.db.getModel('res.party');
                    opts.shipper =  await Party.findById(trip.assistant);
                } catch (error) {
                    this.db.app.logger.warn({err: error.message, trip_id: trip.id, assistant_id: trip.assistant}, 'failed to load assistant shipper info');
                }
                await Order._update_status_forced(line.tporder, Order.statuses.PICKED.id, opts);
            }
            //set history
            await History.write({
                tporder: order.id,
                category: 'pick',
                action: 'Đã lấy hàng',
                who: this.user.username,
                info: { trip: line.trip }
            }, { _client });

            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Cập nhật trạng thái: lấy hàng', 'tp.trip.update', { tporder: order.code, trip: line.trip }, id);
            return {
                line,
                order
            };
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async _attachDeliveryPhotos(orderId, urls, label, opts) {
        if (!Array.isArray(urls) || urls.length === 0) return;
        const Notes = this.db.getModel('res.notes', this.context);
        const body = urls.map(u => `![](${u})`).join('\n\n');
        const content = `**${label}:**\n\n${body}`;
        await Notes.write({
            oid: 'tp.order:' + orderId,
            content,
        }, opts);
    }

    async deliver(id, address, opts = {}) {
        let line = await this.lines().findById(id);
        if (line.status != this.lines().statuses.PICKED.id) {
            throw new Error("Trạng thái không được phép thực hiện");
        }
        const Order = this.db.getModel("tp.order", this.context);
        const History = this.db.getModel('tp.order.history');
        if (!this._user_can(auth.TRIP_VIEW_ALL.id)){
            let trip = await this.findById(line.trip);
            if (trip.driver != this.user.party_id && trip.assistant != this.user.party_id){
                throw new Error('Bạn không phải là lái hoặc phụ xe');
            }
        }
        let _client = await this.pool.connect();
        try {
            _client.query("BEGIN");
            //
            line.status = this.lines().statuses.DELIVERED.id;
            line.delivered_time = new Date();
            await this.lines().write(line, { _client });
            //update status of order if it the final destination.
            let order = await Order.findById(line.tporder);
            if (order.drop_point == address || !address) {
                await Order._update_status_forced(line.tporder, Order.statuses.DELIVERED.id, { _client });
            }
            await History.write({
                tporder: order.id,
                category: 'drop',
                action: 'Đã giao hàng',
                who: this.user.username,
                info: { trip: line.trip }
            }, { _client });

            await this._attachDeliveryPhotos(order.id, opts.images, 'Ảnh giao hàng', { _client });

            //tu dong chuyen trang thai
            let c = await this.lines().count([['trip', '=', line.trip],
                '|', ['status', '=', this.lines().statuses.DRAFT.id],
            ['status', '=', this.lines().statuses.PICKED.id]], { _client });
            if (c == 0) {
                await super.write({ id: line.trip, status: this.statuses.COMPLETED.id })
            }

            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Cập nhật trạng thái: đã giao', 'tp.trip.update', { trip: line.trip, tporder: order.code }, id);
            return {
                line,
                order
            };
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async delivery_failed(id, address, opts={}) {
        let line = await this.lines().findById(id);
        if (line.status != this.lines().statuses.PICKED.id) {
            throw new Error("Trạng thái không được phép thực hiện");
        }
        const Order = this.db.getModel("tp.order", this.context);
        const History = this.db.getModel('tp.order.history');
        if (!this._user_can(auth.TRIP_VIEW_ALL.id)){
            let trip = await this.findById(line.trip);
            if (trip.driver != this.user.party_id && trip.assistant != this.user.party_id){
                throw new Error('Bạn không phải là lái hoặc phụ xe');
            }
        }
        let _client = await this.pool.connect();
        try {
            _client.query("BEGIN");
            //
            line.status = this.lines().statuses.DELIVERY_FAILED.id;
            await this.lines().write(line, { _client });
            //update status of order if it the final destination.
            let order = await Order.findById(line.tporder);
            if (order.drop_point == address || !address) {
                await Order._update_status_forced(line.tporder, Order.statuses.DELIVERY_FAILED.id, { _client });
            }
            await History.write({
                tporder: order.id,
                category: 'delivery_failed',
                action: 'Giao không thành công',
                who: this.user.username,
                info: { trip: line.trip, notes: opts.notes }
            }, { _client });

            await this._attachDeliveryPhotos(order.id, opts.images, 'Ảnh giao không thành công', { _client });

            //tu dong chuyen trang thai
            let c = await this.lines().count([['trip', '=', line.trip],
                '|', ['status', '=', this.lines().statuses.DRAFT.id],
            ['status', '=', this.lines().statuses.PICKED.id]], { _client });
            if (c == 0) {
                await super.write({ id: line.trip, status: this.statuses.COMPLETED.id })
            }

            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Cập nhật trạng thái: giao không thành công', 'tp.trip.update', { trip: line.trip, tporder: order.code }, id);
            return {
                line,
                order
            };
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async reappoint(id, data) {
        let line = await this.lines().findById(id);
        if (line.status != this.lines().statuses.PICKED.id) {
            throw new Error("Trạng thái không được phép thực hiện");
        }
        const Order = this.db.getModel("tp.order", this.context);
        const History = this.db.getModel('tp.order.history');
        if (!this._user_can(auth.TRIP_VIEW_ALL.id)){
            let trip = await this.findById(line.trip);
            if (trip.driver != this.user.party_id && trip.assistant != this.user.party_id){
                throw new Error('Bạn không phải là lái hoặc phụ xe');
            }
        }
        let _client = await this.pool.connect();
        try {
            _client.query("BEGIN");
            //
            line.status = this.lines().statuses.REAPPOINTED.id;
            await this.lines().write(line, { _client });
            //update status of order if it the final destination.
            let order = await Order.findById(line.tporder);
            //set status back to ready
            //set date and time for this order
            await Order._write({
                id: line.tporder,
                status: Order.statuses.READY.id,
                planned_date: data.date,
                planned_time: data.time,
                notes: [order.notes, data.notes].filter(n => !!n).join('\n'),
            }, { _client })
            await History.write({
                tporder: order.id,
                category: 'reappoint',
                action: `Hẹn giao lại vào ${data.time} ngày ${moment(data.date).format('DD/MM/YYYY')}`,
                who: this.user.username,
                info: data
            }, { _client });
            await _client.query("COMMIT");
            _client.emit('committed');
            return {};
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async optimize_route(tripId) {
        // 1. Load trip + lines với lat/lng
        let records = await this.read([['id', '=', tripId]]);
        if (!records.length) throw new Error('Chuyến không tồn tại');
        let trip = records[0];

        // 2. Filter lines có tọa độ
        let geoLines = trip.lines.filter(l =>
            l.order && l.order.drop_point_lat && l.order.drop_point_lng
        );
        if (geoLines.length < 2) {
            throw new Error('Cần ít nhất 2 đơn có tọa độ để tối ưu tuyến');
        }
        if (geoLines.length > 25) {
            throw new Error('Google Directions API hỗ trợ tối đa 25 điểm giao');
        }

        // 3. Get API key
        const Setting = this.db.getModel('res.setting');
        const apiKey = await Setting.readStr('goong.api_key');
        if (!apiKey) throw new Error('Chưa cấu hình Google Maps API Key');

        // 4. Gọi Directions API
        const DirectionsService = require('../lib/directions');
        const ds = new DirectionsService(apiKey);

        // Origin = pickup đầu tiên (hoặc drop_point nếu pickup không có tọa độ)
        let firstLine = geoLines[0];
        let origin = firstLine.order.pickup_lat
            ? { lat: firstLine.order.pickup_lat, lng: firstLine.order.pickup_lng }
            : { lat: firstLine.order.drop_point_lat, lng: firstLine.order.drop_point_lng };

        // Waypoints = tất cả drop_point
        let waypoints = geoLines.map(l => ({
            lat: l.order.drop_point_lat,
            lng: l.order.drop_point_lng
        }));

        // Goong: Distance Matrix + nearest-neighbor optimization
        let result = await ds.getOptimizedRoute(origin, waypoints);

        // 5. Update sort_order theo waypoint_order trả về
        let _client = await this.pool.connect();
        try {
            await _client.query("BEGIN");
            for (let i = 0; i < result.waypoint_order.length; i++) {
                let originalIdx = result.waypoint_order[i];
                await this.lines().write({
                    id: geoLines[originalIdx].id,
                    sort_order: i + 1
                }, { _client });
            }
            // Các line không có tọa độ → sort_order = 900+ (cuối)
            let noGeoLines = trip.lines.filter(l =>
                !l.order || !l.order.drop_point_lat || !l.order.drop_point_lng
            );
            for (let i = 0; i < noGeoLines.length; i++) {
                await this.lines().write({
                    id: noGeoLines[i].id,
                    sort_order: 900 + i
                }, { _client });
            }
            await _client.query("COMMIT");
            _client.emit('committed');
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }

        await this.db.log(this.user.username, 'Tối ưu tuyến chuyến', 'tp.trip.optimize', {
            id: tripId,
            waypoint_order: result.waypoint_order,
            total_distance: result.total_distance,
            total_duration: result.total_duration
        }, tripId);

        return {
            waypoint_order: result.waypoint_order,
            polyline: result.overview_polyline,
            total_distance: result.total_distance,
            total_duration: result.total_duration,
            legs: result.legs
        };
    }

    async search(domains, opts) {
        if (!this._user_can(auth.TRIP_VIEW_ALL.id)){
            domains = ['|',['driver', '=', this.user.party_id],['assistant', '=', this.user.party_id]].concat(domains);
        }
        let results = [];
        if (opts && opts.mode == 'detail') {
            results = await this.read(domains, opts);
        } else {
            results = await super.search(domains, opts);
        };
        let status_map = {};
        Object.values(this.statuses).map(s => {
            status_map[s.id] = s;
        })
        for (let r of results) {
            r.status_text = status_map[r.status] ? status_map[r.status].text : '-';
        }
        return results;
    }

    async write(data, options) {
        let lines = data.lines;
        //TODO: save history
        let current_lines = [];
        if (data.id) {
            //TODO: check trang thai.
            let inv = await this.findById(data.id);
            if (inv.status != this.statuses.DRAFT.id) {
                throw new Error('Không thể cập nhật ở trạng thái này');
            }
            current_lines = await this.lines().search([['trip', '=', data.id]]);
            delete data.code;
            delete data.status;
        } else {
            data.status = this.statuses.DRAFT.id;
        }
        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        //chi co the xoa don chua lay.
        let should_removed = current_lines.filter(l => {
            return l.status == 1 && !unchanged_ids.includes(l.id);
        });
        //re-use line id. be carefull when map line with order.
        let new_lines = lines.map(l => {
            if (!l.id && should_removed.length > 0) {
                let line = should_removed.pop();
                l.id = line.id;
            }
            return l;
        });
        const OrderLine = this.db.getModel('tp.order.line');
        const Vehicle = this.db.getModel('tp.vehicle');

        // Get vehicle capacity
        let vehicle = await Vehicle.findById(data.vehicle);
        data.weight_capacity = vehicle.weight_capacity || 0;
        data.volume_capacity = vehicle.volume_capacity || 0;

        // Initialize totals
        data.weight = 0;
        data.volume = 0;

        for (let line of new_lines) {
            let cond = [['tporder', '=', line.tporder], ['status', '=', this.lines().statuses.DRAFT.id]];
            if (line.id) {
                cond.push(['id', '<>', line.id]);
            }
            let exist = await this.lines().count(cond);
            if (exist > 0) {
                throw new Error(`Vận đơn ${line.order.code} đã được thêm vào chuyến khác`);
            }

            // Weight calculation
            let w = await OrderLine._search([['tporder', '=', line.tporder]], {orderBy: []}, {select: "SUM(weight) as weight"});
            line.weight = w[0].weight || 0;
            data.weight += line.weight;

            // Volume calculation - SUM((size_h * size_w * size_d * quantity) / 1000000)
            let v = await OrderLine._search([['tporder', '=', line.tporder]], {orderBy: []}, {select: "SUM((COALESCE(size_h, 0) * COALESCE(size_w, 0) * COALESCE(size_d, 0) * COALESCE(quantity, 1)) / 1000000) as volume"});
            line.volume = v[0].volume || 0;
            data.volume += line.volume;
        }

        // Calculate percentages
        data.weight_used_percent = data.weight_capacity > 0
            ? parseFloat((data.weight / data.weight_capacity * 100).toFixed(2))
            : 0;
        data.volume_used_percent = data.volume_capacity > 0
            ? parseFloat((data.volume / data.volume_capacity * 100).toFixed(2))
            : 0;
        data.weight_empty_percent = parseFloat((100 - data.weight_used_percent).toFixed(2));
        data.volume_empty_percent = parseFloat((100 - data.volume_used_percent).toFixed(2));

        const OrderHistory = this.db.getModel('tp.order.history');

        let _client = await this.pool.connect();
        try {
            //start transaction
            await _client.query("BEGIN");
            let rs = await super.write(data, { _client });
            let line_changes = false;
            for (let line of should_removed) {
                await this.lines().remove([['id', '=', line.id]], { _client });
                line_changes = true;
                await OrderHistory.write({
                    tporder: line.tporder,
                    category: 'remove-from-trip',
                    action: 'Bỏ khỏi chuyến: ' + rs.id,
                    who: this.user.username,
                    info: {}
                })
            }
            for (let line of new_lines) {
                line.trip = rs.id;
                let lr = await this.lines().write(line, { _client });
                if (lr.meta.row_count > 0) {
                    line_changes = true;
                    let current_line = current_lines.find(l => l.id == line.id);
                    if (!current_line || current_line.tporder != line.tporder){
                        await OrderHistory.write({
                            tporder: line.tporder,
                            category: 'add-from-trip',
                            action: 'Thêm vào chuyến: ' + rs.id,
                            who: this.user.username,
                            info: {}
                        })
                    }
                }
            }

            // Auto-optimize sort_order by nearest-neighbor
            if (new_lines.length >= 2) {
                try {
                    const Order = this.db.getModel('tp.order');
                    const Address = this.db.getModel('res.address');
                    let points = [];
                    let lineMap = {};
                    let savedLines = await this.lines().search([['trip', '=', rs.id]], { _client });
                    for (let i = 0; i < savedLines.length; i++) {
                        let sl = savedLines[i];
                        let order = await Order.findById(sl.tporder);
                        if (order.drop_point) {
                            let addr = await Address.findById(order.drop_point);
                            if (addr && addr.lat && addr.lat != 0) {
                                points.push({ idx: i, lat: addr.lat, lng: addr.lng });
                                lineMap[i] = sl.id;
                            }
                        }
                    }
                    if (points.length >= 2) {
                        // Origin = kho của xe (vehicle.warehouse.address)
                        let origin = { lat: points[0].lat, lng: points[0].lng };
                        try {
                            if (vehicle.warehouse) {
                                const Warehouse = this.db.getModel('wh.warehouse');
                                let wh = await Warehouse.findById(vehicle.warehouse);
                                if (wh && wh.address) {
                                    let whAddr = await Address.findById(wh.address);
                                    if (whAddr && whAddr.lat && whAddr.lat != 0) {
                                        origin = { lat: whAddr.lat, lng: whAddr.lng };
                                    }
                                }
                            }
                        } catch(e) {}
                        let optimizedOrder = this._optimizeOrder(origin, points);
                        let geoLineIds = new Set();
                        for (let i = 0; i < optimizedOrder.length; i++) {
                            let lineId = lineMap[optimizedOrder[i]];
                            geoLineIds.add(lineId);
                            await this.lines().write({ id: lineId, sort_order: i + 1 }, { _client });
                        }
                        // Đơn không có tọa độ → sort_order 999 (xếp cuối)
                        for (let sl of savedLines) {
                            if (!geoLineIds.has(sl.id)) {
                                await this.lines().write({ id: sl.id, sort_order: 999 }, { _client });
                            }
                        }
                    }
                } catch (optErr) {
                    // Optimization failure does not block trip save
                    console.error('Route optimization error:', optErr.message);
                }
            }

            await _client.query("COMMIT");
            _client.emit('committed');

            //the order itself does not changes but its' lines
            if (rs.meta.row_count == 0 && line_changes){
                this._publish_change({id: rs.id, meta: { is_update: true, row_count: 1, changed: ['lines']}});
            }

            return rs;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async read(domains, options={}) {
        try {
            let records = await super.search(domains, options);
            const Order = this.db.getModel('tp.order');
            for (let i = 0; i < records.length; i++) {
                let record = records[i];
                let items = await this.lines().search([['trip', '=', record.id]], { orderBy: 'sort_order ASC, id ASC' });
                record.lines = items;
                for (let line of items) {
                    line.order = (await Order.read([['id', '=', line.tporder]], {
                        includes: ['pickup', 'drop_point', 'owner'],
                        fields: ['tp_order.*',
                            'pickup.line1', 'pickup.province', 'pickup.district', 'pickup.ward',
                            'pickup.lat', 'pickup.lng',
                            'drop_point.line1', 'drop_point.province', 'drop_point.district', 'drop_point.ward',
                            'drop_point.lat', 'drop_point.lng',
                            'owner.name',
                        ]
                    }))[0];
                }
                // Load warehouse coordinates from vehicle
                try {
                    if (record.vehicle) {
                        const Vehicle = this.db.getModel('tp.vehicle');
                        const Address = this.db.getModel('res.address');
                        let v = await Vehicle.findById(record.vehicle);
                        if (v && v.warehouse) {
                            const Warehouse = this.db.getModel('wh.warehouse');
                            let wh = await Warehouse.findById(v.warehouse);
                            if (wh && wh.address) {
                                let whAddr = await Address.findById(wh.address);
                                if (whAddr && whAddr.lat && whAddr.lat != 0) {
                                    record.warehouse_lat = whAddr.lat;
                                    record.warehouse_lng = whAddr.lng;
                                    record.warehouse_name = wh.name;
                                    record.warehouse_address = [whAddr.line1, whAddr.ward, whAddr.province].filter(Boolean).join(', ');
                                }
                            }
                        }
                    }
                } catch(e) {}

                //combined mode
                if (options.combine){
                    let products = {};
                    for(let line of record.lines){
                        for(let oline of line.order.lines){
                            if (products[oline.product]){
                                products[oline.product].quantity += oline.quantity;
                                products[oline.product].weight += oline.weight;
                            }else{
                                products[oline.product] = {
                                    quantity: oline.quantity,
                                    weight: oline.weight,
                                    product: oline.product,
                                    product_code: oline.product_code,
                                    orders: '',
                                    _orders: []
                                }
                            }
                            products[oline.product]._orders.push(line.order.code);
                            products[oline.product].orders = products[oline.product]._orders.join(", ");
                        }
                    }
                    record.combined_lines = Object.values(products);
                }
            }
            return records;
        } catch (error) {
            throw error;
        }
    }
}

module.exports = TpTrip;
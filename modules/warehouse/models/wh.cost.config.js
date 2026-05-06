const Model = require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
const moment = require('moment');

class WhCostConfig extends Model {
    constructor(db) {
        super("wh_cost_config", {
            id: { pk: true, datatype: "serial", label: 'ID' },
            warehouse: { datatype: DATATYPES.INTEGER, required: true, relationship: { model: 'wh.warehouse' }, label: 'Kho' },
            period: { datatype: DATATYPES.DATE, required: true, label: 'Kỳ (tháng)' },
            labor: { datatype: DATATYPES.JSONB, label: 'Nhân công', default: "'[]'::jsonb" },
            equipment: { datatype: DATATYPES.JSONB, label: 'Thiết bị', default: "'[]'::jsonb" },
            rental: { datatype: DATATYPES.JSONB, label: 'Thuê kho', default: "'[]'::jsonb" },
            operation: { datatype: DATATYPES.JSONB, label: 'Vận hành', default: "'[]'::jsonb" },
            status: { datatype: DATATYPES.SMALLINT, required: true, label: 'Trạng thái', default: 1 },
            notes: { datatype: DATATYPES.TEXT, label: 'Ghi chú' },
        }, db);

        this.statuses = {
            DRAFT: { id: 1, text: 'Nháp' },
            CONFIRMED: { id: 80, text: 'Đã xác nhận' },
        };
        this.fields.status.options = Object.values(this.statuses);
    }

    permissions() {
        return {
            read: auth.COST_VIEW.id,
            write: auth.COST_MANAGE.id,
            delete: auth.COST_MANAGE.id,
            confirm: auth.COST_MANAGE.id,
            cancel: auth.COST_MANAGE.id,
            calc_inbound: auth.COST_VIEW.id,
            calc_outbound: auth.COST_VIEW.id,
        }
    }

    async write(args, options) {
        // _write base không stringify JSONB array — node-pg sẽ convert sang Postgres array gây lỗi "invalid input syntax for type json"
        for (let f of ['labor', 'equipment', 'rental', 'operation']) {
            if (args[f] !== undefined && typeof args[f] === 'object' && args[f] !== null) {
                args[f] = JSON.stringify(args[f]);
            }
        }
        return super.write(args, options);
    }

    /**
     * Tinh tong CP nhan cong tu JSONB array
     * Format: [{position, headcount, daily_rate, work_days}]
     */
    calcLaborTotal(laborArr) {
        if (!laborArr || !Array.isArray(laborArr)) return 0;
        return laborArr.reduce((total, item) => {
            return total + (item.headcount || 0) * (item.daily_rate || 0) * (item.work_days || 0);
        }, 0);
    }

    /**
     * Tinh tong CP thiet bi tu JSONB array
     * Format: [{name, monthly_cost}]
     */
    calcEquipmentTotal(equipArr) {
        if (!equipArr || !Array.isArray(equipArr)) return 0;
        return equipArr.reduce((total, item) => {
            return total + (item.monthly_cost || 0);
        }, 0);
    }

    /**
     * Xac nhan ky chi phi
     */
    async confirm(id) {
        let record = await this.findById(id);
        if (!record) throw new Error('Không tìm thấy bản ghi');
        if (record.status === this.statuses.CONFIRMED.id) throw new Error('Đã xác nhận rồi');
        await this.write({ id, status: this.statuses.CONFIRMED.id });
        return { ok: true };
    }

    /**
     * Huy ky chi phi (chuyen ve Nhap)
     */
    async cancel(id) {
        let record = await this.findById(id);
        if (!record) throw new Error('Không tìm thấy bản ghi');
        if (record.status === this.statuses.DRAFT.id) throw new Error('Đang ở trạng thái Nháp');
        await this.write({ id, status: this.statuses.DRAFT.id });
        return { ok: true };
    }

    /**
     * Lay config theo kho va thang
     */
    async getByPeriod(warehouseId, period) {
        let results = await this.search([
            ['warehouse', '=', warehouseId],
            ['period', '=', period],
        ]);
        return results.length > 0 ? results[0] : null;
    }

    /**
     * Tinh tong CP kho tu config
     * Tong = nhan cong + thiet bi + thue kho + van hanh
     */
    calcWarehouseTotal(config) {
        if (!config) return 0;
        return this.calcLaborTotal(config.labor)
             + this.calcEquipmentTotal(config.equipment)
             + this.calcEquipmentTotal(config.rental)
             + this.calcEquipmentTotal(config.operation);
    }

    // ========== API Methods (goi tu dashboard) ==========

    /**
     * Tinh trong luong phieu tu inventory lines
     */
    _calcInvWeight(lines) {
        if (!lines || !Array.isArray(lines)) return 0;
        return lines.reduce((total, line) => {
            let weight = (line.product_weight || 0) * (line.qty_approved || 0);
            if (weight === 0) weight = line.qty_approved || 0;
            return total + weight;
        }, 0);
    }

    /**
     * Tinh CP sai lech kiem dem
     */
    _calcDiscrepancy(lines) {
        if (!lines || !Array.isArray(lines)) return 0;
        return lines.reduce((total, line) => {
            let diff = Math.abs((line.qty_approved || 0) - (line.qty_base || 0));
            return total + diff * (line.price || 0);
        }, 0);
    }

    /**
     * Tinh tong KG cua nhom phieu (inbound hoac outbound) hoan thanh trong ky
     * Dung de tinh ti trong chia CP kho giua 2 nhom
     * operation: 1=inbound (destination), 2=outbound (source)
     */
    async _getTotalGroupWeight(warehouseId, operation, periodStart, periodEnd) {
        let locationField = operation === 1 ? 'destination' : 'source';
        // Inbound: status IN (22,30) — 22=Da nhap kho, 30=Hoan thanh
        // Outbound: status IN (22,30) — 22=Da xuat kho, 30=Hoan thanh
        let statusFilter = 'i.status IN (22, 30)';
        let row = await this.pool.query(
            `SELECT COALESCE(SUM(
                 CASE WHEN p.weight > 0 THEN p.weight * il.qty_approved
                 ELSE il.qty_approved END
             ), 0) AS total_weight
             FROM wh_inventory i
             JOIN wh_inventory_line il ON il.inventory = i.id AND il.status != 8
             LEFT JOIN product p ON p.id = il.product
             WHERE i.${locationField} = $1
               AND i.operation = $2
               AND ${statusFilter}
               AND i.effective_date >= $3 AND i.effective_date <= $4`,
            [warehouseId, operation, periodStart, periodEnd]
        );
        return parseFloat(row.rows[0].total_weight) || 0;
    }

    /**
     * Bao cao CP Inbound theo thang.
     * Logic:
     *   1. Lay tong CP kho (labor + equipment + rental + operation)
     *   2. Lay tong KG inbound + outbound hoan thanh trong ky
     *   3. Phan CP kho cho inbound = totalWarehouse x (KG_inbound / KG_tong)
     *   4. Phan bo phan inbound xong tung phieu nhap theo ti trong KG noi bo
     *   5. Cong them CP sai lech kiem dem tung phieu
     * Chi tinh phieu status = 30 (Hoan thanh)
     */
    async calc_inbound(warehouseId, period) {
        let periodStart = moment(period + '-01').startOf('month').toISOString();
        let periodEnd = moment(period + '-01').endOf('month').toISOString();

        let config = await this.getByPeriod(warehouseId, period + '-01');
        let totalWarehouse = this.calcWarehouseTotal(config);
        let laborTotal    = config ? this.calcLaborTotal(config.labor) : 0;
        let equipTotal    = config ? this.calcEquipmentTotal(config.equipment) : 0;
        let rentalTotal   = config ? this.calcEquipmentTotal(config.rental) : 0;
        let operationTotal = config ? this.calcEquipmentTotal(config.operation) : 0;

        // Lay phieu nhap hoan thanh trong ky
        let invRows = await this.pool.query(
            `SELECT id, code, effective_date FROM wh_inventory
             WHERE destination = $1 AND operation = 1
               AND status = 30
               AND effective_date >= $2 AND effective_date <= $3
             ORDER BY effective_date`,
            [warehouseId, periodStart, periodEnd]
        );

        let results = [];
        let inboundWeight = 0;

        for (let inv of invRows.rows) {
            let lines = await this.pool.query(
                `SELECT il.qty_approved, p.weight as product_weight
                 FROM wh_inventory_line il
                 LEFT JOIN product p ON p.id = il.product
                 WHERE il.inventory = $1 AND il.status != 8`,
                [inv.id]
            );
            let weight = this._calcInvWeight(lines.rows);
            results.push({
                id: inv.id, code: inv.code, effective_date: inv.effective_date,
                weight, lines_count: lines.rows.length,
            });
            inboundWeight += weight;
        }

        // Lay tong KG outbound de tinh ti trong chia CP
        let outboundWeight = await this._getTotalGroupWeight(warehouseId, 2, periodStart, periodEnd);
        let totalCombined  = inboundWeight + outboundWeight;
        let inboundRatio   = totalCombined > 0 ? inboundWeight / totalCombined : 0;
        let inboundCost    = Math.round(totalWarehouse * inboundRatio);

        // CP tung thanh phan phan bo cho inbound
        let inboundLabor     = Math.round(laborTotal * inboundRatio);
        let inboundEquip     = Math.round(equipTotal * inboundRatio);
        let inboundRental    = Math.round(rentalTotal * inboundRatio);
        let inboundOperation = Math.round(operationTotal * inboundRatio);

        for (let r of results) {
            r.ratio          = inboundWeight > 0 ? r.weight / inboundWeight : 0;
            r.labor_cost     = Math.round(inboundLabor * r.ratio);
            r.equipment_cost = Math.round(inboundEquip * r.ratio);
            r.rental_cost    = Math.round(inboundRental * r.ratio);
            r.operation_cost = Math.round(inboundOperation * r.ratio);
            r.warehouse_cost = r.labor_cost + r.equipment_cost + r.rental_cost + r.operation_cost;
            r.total_cost     = r.warehouse_cost;
        }

        return {
            period, warehouse: warehouseId,
            config_id: config ? config.id : null,
            total_warehouse: totalWarehouse,
            labor: inboundLabor, equipment: inboundEquip,
            rental: inboundRental, operation: inboundOperation,
            inbound_weight: inboundWeight,
            outbound_weight: outboundWeight,
            inbound_ratio: parseFloat((inboundRatio * 100).toFixed(1)),
            inbound_cost: inboundCost,
            total_weight: inboundWeight,
            inventories: results,
            grand_total: results.reduce((t, r) => t + r.total_cost, 0),
        };
    }

    /**
     * Bao cao CP Outbound theo thang.
     * Logic:
     *   1. Lay tong CP kho
     *   2. Lay tong KG inbound + outbound hoan thanh trong ky
     *   3. Phan CP kho cho outbound = totalWarehouse x (KG_outbound / KG_tong)
     *   4. Phan bo phan outbound xuong tung phieu xuat theo ti trong KG noi bo
     * Chi tinh phieu status = 30 (Hoan thanh)
     */
    async calc_outbound(warehouseId, period) {
        let periodStart = moment(period + '-01').startOf('month').toISOString();
        let periodEnd = moment(period + '-01').endOf('month').toISOString();

        let config = await this.getByPeriod(warehouseId, period + '-01');
        let totalWarehouse = this.calcWarehouseTotal(config);
        let laborTotal     = config ? this.calcLaborTotal(config.labor) : 0;
        let equipTotal     = config ? this.calcEquipmentTotal(config.equipment) : 0;
        let rentalTotal    = config ? this.calcEquipmentTotal(config.rental) : 0;
        let operationTotal = config ? this.calcEquipmentTotal(config.operation) : 0;

        // Lay phieu xuat hoan thanh trong ky
        let invRows = await this.pool.query(
            `SELECT id, code, effective_date FROM wh_inventory
             WHERE source = $1 AND operation = 2
               AND status IN (22, 30)
               AND effective_date >= $2 AND effective_date <= $3
             ORDER BY effective_date`,
            [warehouseId, periodStart, periodEnd]
        );

        let results = [];
        let outboundWeight = 0;

        for (let inv of invRows.rows) {
            let lines = await this.pool.query(
                `SELECT il.qty_approved, p.weight as product_weight
                 FROM wh_inventory_line il
                 LEFT JOIN product p ON p.id = il.product
                 WHERE il.inventory = $1 AND il.status != 8`,
                [inv.id]
            );
            let weight = this._calcInvWeight(lines.rows);
            results.push({
                id: inv.id, code: inv.code, effective_date: inv.effective_date,
                weight, lines_count: lines.rows.length,
            });
            outboundWeight += weight;
        }

        // Lay tong KG inbound de tinh ti trong chia CP
        let inboundWeight  = await this._getTotalGroupWeight(warehouseId, 1, periodStart, periodEnd);
        let totalCombined  = outboundWeight + inboundWeight;
        let outboundRatio  = totalCombined > 0 ? outboundWeight / totalCombined : 0;
        let outboundCost   = Math.round(totalWarehouse * outboundRatio);

        // CP tung thanh phan phan bo cho outbound
        let outboundLabor     = Math.round(laborTotal * outboundRatio);
        let outboundEquip     = Math.round(equipTotal * outboundRatio);
        let outboundRental    = Math.round(rentalTotal * outboundRatio);
        let outboundOperation = Math.round(operationTotal * outboundRatio);

        for (let r of results) {
            r.ratio          = outboundWeight > 0 ? r.weight / outboundWeight : 0;
            r.labor_cost     = Math.round(outboundLabor * r.ratio);
            r.equipment_cost = Math.round(outboundEquip * r.ratio);
            r.rental_cost    = Math.round(outboundRental * r.ratio);
            r.operation_cost = Math.round(outboundOperation * r.ratio);
            r.warehouse_cost = r.labor_cost + r.equipment_cost + r.rental_cost + r.operation_cost;
            r.total_cost     = r.warehouse_cost;
        }

        return {
            period, warehouse: warehouseId,
            config_id: config ? config.id : null,
            total_warehouse: totalWarehouse,
            labor: outboundLabor, equipment: outboundEquip,
            rental: outboundRental, operation: outboundOperation,
            inbound_weight: inboundWeight,
            outbound_weight: outboundWeight,
            outbound_ratio: parseFloat((outboundRatio * 100).toFixed(1)),
            outbound_cost: outboundCost,
            total_weight: outboundWeight,
            inventories: results,
            grand_total: results.reduce((t, r) => t + r.total_cost, 0),
        };
    }

    /**
     * Bao cao CP Van chuyen theo thang (group theo xe)
     */
    async calc_transport(period) {
        let periodStart = moment(period + '-01').startOf('month').toISOString();
        let periodEnd = moment(period + '-01').endOf('month').toISOString();
        let daysInMonth = moment(period + '-01').daysInMonth();

        let trips = await this.pool.query(
            `SELECT t.id, t.vehicle, t.planned_date, t.weight, t.actual_km,
                    t.fuel_cost, t.toll_cost, t.driver_cost, t.other_cost,
                    v.name as vehicle_name, v.license_plate, v.monthly_cost as vehicle_monthly_cost
             FROM tp_trip t
             LEFT JOIN tp_vehicle v ON v.id = t.vehicle
             WHERE t.planned_date >= $1 AND t.planned_date <= $2
               AND t.status != 99
             ORDER BY t.vehicle, t.planned_date`,
            [periodStart, periodEnd]
        );

        let vehicleMap = {};
        for (let trip of trips.rows) {
            let vid = trip.vehicle;
            if (!vehicleMap[vid]) {
                vehicleMap[vid] = {
                    vehicle_id: vid, vehicle_name: trip.vehicle_name,
                    license_plate: trip.license_plate,
                    monthly_cost: trip.vehicle_monthly_cost || 0,
                    trips: [], total_km: 0, total_cost: 0, total_weight: 0,
                };
            }
            let depreciation = daysInMonth > 0 ? (trip.vehicle_monthly_cost || 0) / daysInMonth : 0;
            let tripCost = (trip.fuel_cost || 0) + (trip.toll_cost || 0)
                          + (trip.driver_cost || 0) + (trip.other_cost || 0)
                          + depreciation;
            let costPerKg = trip.weight > 0 ? tripCost / trip.weight : 0;

            vehicleMap[vid].trips.push({
                id: trip.id, planned_date: trip.planned_date,
                actual_km: trip.actual_km || 0, weight: trip.weight || 0,
                fuel_cost: trip.fuel_cost || 0, toll_cost: trip.toll_cost || 0,
                driver_cost: trip.driver_cost || 0, other_cost: trip.other_cost || 0,
                depreciation: Math.round(depreciation),
                trip_cost: Math.round(tripCost), cost_per_kg: Math.round(costPerKg),
            });
            vehicleMap[vid].total_km += (trip.actual_km || 0);
            vehicleMap[vid].total_cost += tripCost;
            vehicleMap[vid].total_weight += (trip.weight || 0);
        }

        let vehicles = Object.values(vehicleMap);
        for (let v of vehicles) {
            v.cost_per_km = v.total_km > 0 ? Math.round(v.total_cost / v.total_km) : 0;
            v.total_cost = Math.round(v.total_cost);
        }

        return {
            period, days_in_month: daysInMonth, vehicles,
            grand_total: vehicles.reduce((t, v) => t + v.total_cost, 0),
            grand_total_km: vehicles.reduce((t, v) => t + v.total_km, 0),
        };
    }
}

module.exports = WhCostConfig;

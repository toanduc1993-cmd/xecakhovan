const _actions = require('../auth');
const moment = require('moment');

var ctrl = {};

/**
 * Dashboard route handler
 */
ctrl.dashboard = async function(req, res, next) {
    try {
        req.required(_actions.COST_VIEW);
        res.render('transport:cost/dashboard');
    } catch(e) {
        next(e);
    }
};

ctrl.configList = async function(req, res, next) {
    try {
        req.required(_actions.COST_VIEW);
        res.render('transport:cost/list');
    } catch(e) {
        next(e);
    }
};

ctrl.configForm = async function(req, res, next) {
    try {
        req.required(_actions.COST_VIEW);
        res.render('transport:cost/config');
    } catch(e) {
        next(e);
    }
};

ctrl.vehicleList = async function(req, res, next) {
    try {
        req.required(_actions.COST_VIEW);
        res.render('transport:cost/vehicle_list');
    } catch(e) {
        next(e);
    }
};

ctrl.vehicleForm = async function(req, res, next) {
    try {
        req.required(_actions.COST_VIEW);
        res.render('transport:cost/vehicle_form');
    } catch(e) {
        next(e);
    }
};

/**
 * Tinh CP sai lech kiem dem cho 1 phieu nhap
 * |qty_approved - qty_base| * price cho tung dong
 */
function calcDiscrepancy(lines) {
    if (!lines || !Array.isArray(lines)) return 0;
    return lines.reduce(function(total, line) {
        let diff = Math.abs((line.qty_approved || 0) - (line.qty_base || 0));
        return total + diff * (line.price || 0);
    }, 0);
}

/**
 * Tinh trong luong cua 1 phieu nhap/xuat tu cac dong inventory line
 * Dung qty_approved * product.weight (neu co) hoac qty_approved lam fallback
 */
function calcInvWeight(lines) {
    if (!lines || !Array.isArray(lines)) return 0;
    return lines.reduce(function(total, line) {
        // Neu product co weight thi dung, khong thi dung qty_approved
        let weight = (line.product_weight || 0) * (line.qty_approved || 0);
        if (weight === 0) weight = line.qty_approved || 0;
        return total + weight;
    }, 0);
}

/**
 * Tinh tong CP nhan cong tu config array
 */
function calcLaborTotal(laborArr) {
    if (!laborArr || !Array.isArray(laborArr)) return 0;
    return laborArr.reduce(function(t, i) {
        return t + (i.headcount || 0) * (i.daily_rate || 0) * (i.work_days || 0);
    }, 0);
}

/**
 * Tinh tong CP thiet bi tu config array
 */
function calcEquipmentTotal(equipArr) {
    if (!equipArr || !Array.isArray(equipArr)) return 0;
    return equipArr.reduce(function(t, i) {
        return t + (i.monthly_cost || 0);
    }, 0);
}

/**
 * API: Tinh bao cao CP Inbound theo thang
 * Input: { warehouse, period (YYYY-MM) }
 * Duoc goi tu dashboard frontend qua execute
 */
ctrl.calcInboundReport = async function(db, warehouseId, period) {
    const CostConfig = db.getModel('wh.cost.config');
    const Inventory = db.getModel('wh.inventory');

    let periodStart = moment(period + '-01').startOf('month').toISOString();
    let periodEnd = moment(period + '-01').endOf('month').toISOString();

    // Lay config chi phi
    let config = await CostConfig.getByPeriod(warehouseId, period + '-01');
    let totalLabor = config ? calcLaborTotal(config.inbound_labor) : 0;
    let totalEquipment = config ? calcEquipmentTotal(config.inbound_equipment) : 0;

    // Lay tat ca phieu nhap trong thang
    let inventories = await Inventory.search([
        ['destination', '=', warehouseId],
        ['operation', '=', 1], // RECEIVE
        ['status', 'in', [20, 21, 22, 30]], // dang nhan tro len
        ['effective_date', '>=', periodStart],
        ['effective_date', '<=', periodEnd],
    ]);

    // Lay lines cho tung phieu va tinh trong luong
    let results = [];
    let grandTotalWeight = 0;

    for (let inv of inventories) {
        let lines = await db.query(
            `SELECT il.qty_base, il.qty_approved, il.price, p.weight as product_weight
             FROM wh_inventory_line il
             LEFT JOIN product p ON p.id = il.product
             WHERE il.inventory = $1 AND il.status != 8`,
            [inv.id]
        );
        let weight = calcInvWeight(lines.rows);
        let discrepancy = calcDiscrepancy(lines.rows);
        results.push({
            id: inv.id,
            code: inv.code,
            effective_date: inv.effective_date,
            weight,
            discrepancy,
            lines_count: lines.rows.length,
        });
        grandTotalWeight += weight;
    }

    // Tinh CP cho tung phieu
    for (let r of results) {
        r.ratio = grandTotalWeight > 0 ? r.weight / grandTotalWeight : 0;
        r.labor_cost = Math.round(totalLabor * r.ratio);
        r.equipment_cost = Math.round(totalEquipment * r.ratio);
        r.total_cost = r.labor_cost + r.equipment_cost + Math.round(r.discrepancy);
    }

    return {
        period,
        warehouse: warehouseId,
        config_id: config ? config.id : null,
        total_labor: totalLabor,
        total_equipment: totalEquipment,
        total_weight: grandTotalWeight,
        inventories: results,
        grand_total: results.reduce(function(t, r) { return t + r.total_cost; }, 0),
    };
};

/**
 * API: Tinh bao cao CP Outbound theo thang
 */
ctrl.calcOutboundReport = async function(db, warehouseId, period) {
    const CostConfig = db.getModel('wh.cost.config');
    const Inventory = db.getModel('wh.inventory');

    let periodStart = moment(period + '-01').startOf('month').toISOString();
    let periodEnd = moment(period + '-01').endOf('month').toISOString();

    let config = await CostConfig.getByPeriod(warehouseId, period + '-01');
    let totalLabor = config ? calcLaborTotal(config.outbound_labor) : 0;

    let inventories = await Inventory.search([
        ['source', '=', warehouseId],
        ['operation', '=', 2], // SHIP
        ['status', 'in', [21, 22, 30]], // da xuat 1 phan tro len
        ['effective_date', '>=', periodStart],
        ['effective_date', '<=', periodEnd],
    ]);

    let results = [];
    let grandTotalWeight = 0;

    for (let inv of inventories) {
        let lines = await db.query(
            `SELECT il.qty_base, il.qty_approved, il.price, p.weight as product_weight
             FROM wh_inventory_line il
             LEFT JOIN product p ON p.id = il.product
             WHERE il.inventory = $1 AND il.status != 8`,
            [inv.id]
        );
        let weight = calcInvWeight(lines.rows);
        results.push({
            id: inv.id,
            code: inv.code,
            effective_date: inv.effective_date,
            weight,
            lines_count: lines.rows.length,
        });
        grandTotalWeight += weight;
    }

    for (let r of results) {
        r.ratio = grandTotalWeight > 0 ? r.weight / grandTotalWeight : 0;
        r.labor_cost = Math.round(totalLabor * r.ratio);
        r.total_cost = r.labor_cost;
    }

    return {
        period,
        warehouse: warehouseId,
        config_id: config ? config.id : null,
        total_labor: totalLabor,
        total_weight: grandTotalWeight,
        inventories: results,
        grand_total: results.reduce(function(t, r) { return t + r.total_cost; }, 0),
    };
};

/**
 * API: Tinh bao cao CP Van chuyen theo thang
 * Group theo xe, tinh CP/km, CP/chuyen, CP/kg
 */
ctrl.calcTransportReport = async function(db, period) {
    let periodStart = moment(period + '-01').startOf('month').toISOString();
    let periodEnd = moment(period + '-01').endOf('month').toISOString();
    let daysInMonth = moment(period + '-01').daysInMonth();

    // Lay tat ca chuyen trong thang
    let trips = await db.query(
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

    // Group theo xe
    let vehicleMap = {};
    for (let trip of trips.rows) {
        let vid = trip.vehicle;
        if (!vehicleMap[vid]) {
            vehicleMap[vid] = {
                vehicle_id: vid,
                vehicle_name: trip.vehicle_name,
                license_plate: trip.license_plate,
                monthly_cost: trip.vehicle_monthly_cost || 0,
                trips: [],
                total_km: 0,
                total_cost: 0,
                total_weight: 0,
            };
        }
        let depreciation = daysInMonth > 0 ? (trip.vehicle_monthly_cost || 0) / daysInMonth : 0;
        let tripCost = (trip.fuel_cost || 0) + (trip.toll_cost || 0)
                      + (trip.driver_cost || 0) + (trip.other_cost || 0)
                      + depreciation;
        let costPerKg = trip.weight > 0 ? tripCost / trip.weight : 0;

        vehicleMap[vid].trips.push({
            id: trip.id,
            planned_date: trip.planned_date,
            actual_km: trip.actual_km || 0,
            weight: trip.weight || 0,
            fuel_cost: trip.fuel_cost || 0,
            toll_cost: trip.toll_cost || 0,
            driver_cost: trip.driver_cost || 0,
            other_cost: trip.other_cost || 0,
            depreciation: Math.round(depreciation),
            trip_cost: Math.round(tripCost),
            cost_per_kg: Math.round(costPerKg),
        });
        vehicleMap[vid].total_km += (trip.actual_km || 0);
        vehicleMap[vid].total_cost += tripCost;
        vehicleMap[vid].total_weight += (trip.weight || 0);
    }

    // Tinh CP/km cho tung xe
    let vehicles = Object.values(vehicleMap);
    for (let v of vehicles) {
        v.cost_per_km = v.total_km > 0 ? Math.round(v.total_cost / v.total_km) : 0;
        v.total_cost = Math.round(v.total_cost);
    }

    return {
        period,
        days_in_month: daysInMonth,
        vehicles,
        grand_total: vehicles.reduce(function(t, v) { return t + v.total_cost; }, 0),
        grand_total_km: vehicles.reduce(function(t, v) { return t + v.total_km; }, 0),
    };
};

/**
 * Handler: trang bao cao CP van chuyen (tu khai bao da xac nhan)
 */
ctrl.vehicleReport = async function(req, res, next) {
    try {
        req.required(_actions.COST_VIEW);
        res.render('transport:cost/vehicle_report');
    } catch(e) {
        next(e);
    }
};

module.exports = ctrl;

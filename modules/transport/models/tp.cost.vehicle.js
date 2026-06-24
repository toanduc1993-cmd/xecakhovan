const Model = require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');

class TpCostVehicle extends Model {
    constructor(db) {
        super("tp_cost_vehicle", {
            id: { pk: true, datatype: "serial", label: 'ID' },
            vehicle: { datatype: DATATYPES.INTEGER, required: true, relationship: { model: 'tp.vehicle' }, label: 'Xe' },
            period: { datatype: DATATYPES.DATE, required: true, label: 'Kỳ (tháng)' },
            labor: { datatype: DATATYPES.JSONB, label: 'Nhân công', default: "'[]'::jsonb" },
            rental: { datatype: DATATYPES.JSONB, label: 'Thuê xe / Khấu hao', default: "'[]'::jsonb" },
            fuel: { datatype: DATATYPES.JSONB, label: 'Nhiên liệu', default: "'[]'::jsonb" },
            toll: { datatype: DATATYPES.JSONB, label: 'Cầu đường', default: "'[]'::jsonb" },
            maintenance: { datatype: DATATYPES.JSONB, label: 'Bảo hành, bảo dưỡng', default: "'[]'::jsonb" },
            total_km: { datatype: DATATYPES.FLOAT, label: 'Tổng KM trong kỳ', default: 0 },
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
            calc_vehicle_cost_report: auth.COST_VIEW.id,
        }
    }

    async write(args, options) {
        // _write base không stringify JSONB array — node-pg sẽ convert sang Postgres array gây lỗi "invalid input syntax for type json"
        for (let f of ['labor', 'rental', 'fuel', 'toll', 'maintenance']) {
            if (args[f] !== undefined && typeof args[f] === 'object' && args[f] !== null) {
                args[f] = JSON.stringify(args[f]);
            }
        }
        return super.write(args, options);
    }

    calcCostArr(arr) {
        if (!arr || !Array.isArray(arr)) return 0;
        return arr.reduce((t, i) => t + (i.amount || 0), 0);
    }

    calcTotal(record) {
        return this.calcCostArr(record.labor)
             + this.calcCostArr(record.rental)
             + this.calcCostArr(record.fuel)
             + this.calcCostArr(record.toll)
             + this.calcCostArr(record.maintenance);
    }

    async confirm(id) {
        let record = await this.findById(id);
        if (!record) throw new Error('Không tìm thấy bản ghi');
        if (record.status === this.statuses.CONFIRMED.id) throw new Error('Đã xác nhận rồi');
        await this.write({ id, status: this.statuses.CONFIRMED.id });
        return { ok: true };
    }

    async cancel(id) {
        let record = await this.findById(id);
        if (!record) throw new Error('Không tìm thấy bản ghi');
        if (record.status === this.statuses.DRAFT.id) throw new Error('Đang ở trạng thái Nháp');
        await this.write({ id, status: this.statuses.DRAFT.id });
        return { ok: true };
    }

    _sumCostArr(arr) {
        if (!arr || !Array.isArray(arr)) return 0;
        return arr.reduce((t, i) => t + (i.amount || 0), 0);
    }

    /**
     * Bao cao CP van chuyen tu khai bao da xac nhan (status=80)
     * 4 chi tieu: CP/van don, CP/km, CP/kg, CP/gia niêm yet
     * CP/Gia niem yet = Tong CP / (SUM qty_base * product.list_price) * 100%
     * @param {string} period - YYYY-MM
     * @param {number|null} vehicleId - loc theo xe, null = tat ca
     */
    async calc_vehicle_cost_report(period, vehicleId) {
        let periodDate = period + '-01';

        let params = [periodDate];
        let vehicleFilter = '';
        if (vehicleId) {
            params.push(vehicleId);
            vehicleFilter = `AND cv.vehicle = $${params.length}`;
        }

        let result = await this.pool.query(
            `SELECT
                cv.id            AS cost_id,
                cv.vehicle,
                cv.period,
                cv.total_km,
                cv.labor,
                cv.rental,
                cv.fuel,
                cv.toll,
                cv.maintenance,
                cv.notes,
                v.name           AS vehicle_name,
                v.license_plate,
                COUNT(DISTINCT tl.tporder)                              AS order_count,
                COALESCE(SUM(tl.weight), 0)                             AS total_weight,
                COALESCE(SUM(ol.quantity * COALESCE(p.list_price, 0)), 0) AS total_product_value
             FROM tp_cost_vehicle cv
             LEFT JOIN tp_vehicle v ON v.id = cv.vehicle
             LEFT JOIN tp_trip t
                    ON t.vehicle = cv.vehicle
                   AND DATE_TRUNC('month', t.planned_date) = DATE_TRUNC('month', $1::date)
                   AND t.status != 99
             LEFT JOIN tp_trip_line tl ON tl.trip = t.id
             LEFT JOIN tp_order o ON o.id = tl.tporder AND o.status != 99
             LEFT JOIN tp_order_line ol ON ol.tporder = o.id
             LEFT JOIN product p ON p.code = ol.product_code
             WHERE cv.status = 80
               AND DATE_TRUNC('month', cv.period::timestamp) = DATE_TRUNC('month', $1::date)
               ${vehicleFilter}
             GROUP BY cv.id, cv.vehicle, cv.period, cv.total_km,
                      cv.labor, cv.rental, cv.fuel, cv.toll, cv.maintenance, cv.notes,
                      v.name, v.license_plate
             ORDER BY v.name`,
            params
        );

        let rows = result.rows.map(r => {
            let labor       = this._sumCostArr(r.labor);
            let rental      = this._sumCostArr(r.rental);
            let fuel        = this._sumCostArr(r.fuel);
            let toll        = this._sumCostArr(r.toll);
            let maintenance = this._sumCostArr(r.maintenance);
            let total_cost  = labor + rental + fuel + toll + maintenance;

            let order_count         = parseInt(r.order_count) || 0;
            let total_km            = parseFloat(r.total_km) || 0;
            let total_weight        = parseFloat(r.total_weight) || 0;
            let total_product_value = parseFloat(r.total_product_value) || 0;

            return {
                cost_id:      r.cost_id,
                vehicle_id:   r.vehicle,
                vehicle_name: r.vehicle_name,
                license_plate: r.license_plate,
                period:       r.period,
                notes:        r.notes,
                labor, rental, fuel, toll, maintenance, total_cost,
                total_km, order_count, total_weight, total_product_value,
                cost_per_order:   order_count > 0         ? Math.round(total_cost / order_count) : 0,
                cost_per_km:      total_km > 0            ? Math.round(total_cost / total_km) : 0,
                cost_per_kg:      total_weight > 0        ? Math.round(total_cost / total_weight) : 0,
                cost_ratio_value: total_product_value > 0
                    ? parseFloat((total_cost / total_product_value * 100).toFixed(2))
                    : 0,
            };
        });

        let gc = rows.reduce((t, r) => t + r.total_cost, 0);
        let go = rows.reduce((t, r) => t + r.order_count, 0);
        let gk = rows.reduce((t, r) => t + r.total_km, 0);
        let gw = rows.reduce((t, r) => t + r.total_weight, 0);
        let gv = rows.reduce((t, r) => t + r.total_product_value, 0);

        return {
            period,
            rows,
            summary: {
                total_cost:       gc,
                order_count:      go,
                total_km:         gk,
                total_weight:     gw,
                product_value:    gv,
                cost_per_order:   go > 0 ? Math.round(gc / go) : 0,
                cost_per_km:      gk > 0 ? Math.round(gc / gk) : 0,
                cost_per_kg:      gw > 0 ? Math.round(gc / gw) : 0,
                cost_ratio_value: gv > 0 ? parseFloat((gc / gv * 100).toFixed(2)) : 0,
            },
        };
    }
}

module.exports = TpCostVehicle;

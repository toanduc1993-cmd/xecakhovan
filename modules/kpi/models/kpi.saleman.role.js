const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

const ROLES = ['GDKD', 'GSBH', 'NVKD'];

/**
 * kpi.saleman.role — Chức vụ (role) của 1 NVKD trong KPI. 1 dòng/người (saleman unique).
 * role ∈ GDKD (giám đốc kinh doanh) | GSBH (giám sát bán hàng) | NVKD (nhân viên bán hàng).
 * Dùng để sắp xếp/gộp + xác định đội GSBH. Ai chưa set → suy mặc định (xem lib/roles.js).
 */
class KpiSalemanRole extends Model {
    constructor(db) {
        super('kpi_saleman_role', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            saleman: { datatype: DATATYPES.INTEGER, required, unique: true, label: 'Nhân viên', relationship: { model: 'user' } },
            role: { datatype: DATATYPES.SHORT_STRING, required, label: 'Chức vụ' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }

    /** Upsert theo saleman (1 người 1 role). Validate role hợp lệ. */
    async write(args, opts) {
        if (args.role && !ROLES.includes(args.role)) {
            throw new Error(`Chức vụ "${args.role}" không hợp lệ (GDKD | GSBH | NVKD)`);
        }
        if (!args.id && args.saleman != null) {
            const ex = await this.first([['saleman', '=', args.saleman]], { fields: ['id'] });
            if (ex) {
                args.id = ex.id;
            }
        }
        return this._write(args, opts);
    }
}

module.exports = KpiSalemanRole;

const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { validateGradeScale } = require('../lib/kpi_eval');
const kpi_formula = require('../lib/kpi_formula');
const required = true;

const LOGICS = ['ALL', 'ANY'];
const EVAL_METHODS = ['BINARY', 'PERCENT', 'BOTH'];
const COND_TYPES = ['compare', 'formula'];
const OPERATORS = ['>=', '>', '=', '<=', 'between'];

/**
 * kpi.assignment — Gán KPI cho NVKD theo kỳ (§3.2, §4 docs/kpi-module-design.md).
 * `saleman` → model 'user' (bảng account, như rt.route.assignment). UNIQUE
 * (saleman, kpi, period) do migration enforce. write() đồng bộ record con
 * kpi_condition theo khuôn bt.target.write().
 */
class KpiAssignment extends Model {
    constructor(db) {
        super('kpi_assignment', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            kpi: { datatype: DATATYPES.INTEGER, required, label: 'Loại KPI', relationship: { model: 'kpi.definition' } },
            period: { datatype: DATATYPES.SHORT_STRING, required, label: 'Kỳ' },
            target: { datatype: DATATYPES.MONEY_VND, required, label: 'Chỉ tiêu' },
            weight: { datatype: DATATYPES.DECIMAL, label: 'Trọng số' },
            logic: { datatype: DATATYPES.SHORT_STRING, label: 'Ghép điều kiện' },
            eval_method: { datatype: DATATYPES.SHORT_STRING, label: 'Cách đánh giá' },
            grade_scale: { datatype: DATATYPES.JSONB, label: 'Thang xếp loại' },
            note: { datatype: DATATYPES.STRING_LONG, label: 'Ghi chú' },
            meta: { datatype: DATATYPES.JSONB, label: 'Meta' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }

    /** Validate mảng điều kiện TRƯỚC khi ghi (§4) — sai throw message tiếng Việt. */
    _validate_conditions(conditions) {
        if (!Array.isArray(conditions)) {
            throw new Error('Danh sách điều kiện (conditions) phải là mảng');
        }
        conditions.forEach((cond, i) => {
            const label = cond && (cond.label || cond.metric) ? (cond.label || cond.metric) : `thứ ${i + 1}`;
            if (!cond || typeof cond !== 'object') {
                throw new Error(`Điều kiện ${label} không hợp lệ`);
            }
            const type = cond.cond_type || 'compare';
            if (!COND_TYPES.includes(type)) {
                throw new Error(`Điều kiện "${label}": kiểu "${type}" không hợp lệ (compare | formula)`);
            }
            if (type === 'compare') {
                if (!cond.operator || !OPERATORS.includes(cond.operator)) {
                    throw new Error(`Điều kiện "${label}": phép so sánh "${cond.operator || ''}" không hợp lệ (>= | > | = | <= | between)`);
                }
                if (cond.threshold === undefined || cond.threshold === null || cond.threshold === '') {
                    throw new Error(`Điều kiện "${label}": thiếu ngưỡng so sánh (threshold)`);
                }
                if (cond.operator === 'between' && (cond.threshold2 === undefined || cond.threshold2 === null || cond.threshold2 === '')) {
                    throw new Error(`Điều kiện "${label}": phép between cần cả cận dưới (threshold) và cận trên (threshold2)`);
                }
            } else {
                if (!cond.formula || !String(cond.formula).trim()) {
                    throw new Error(`Điều kiện "${label}": thiếu biểu thức công thức (formula)`);
                }
                try {
                    kpi_formula.parse(String(cond.formula));
                } catch (e) {
                    throw new Error(`Điều kiện "${label}": ${e.message}`);
                }
            }
        });
    }

    /**
     * §4 — ghi assignment, nhận args.conditions (mảng) → đồng bộ kpi_condition
     * theo khuôn bt.target.write(): xoá điều kiện bị bỏ, upsert phần còn lại.
     */
    async write(args, opts) {
        if (typeof args.grade_scale === 'string' && args.grade_scale.trim()) {
            try {
                args.grade_scale = JSON.parse(args.grade_scale);
            } catch (e) {
                throw new Error('Thang xếp loại không phải JSON hợp lệ');
            }
        }
        if (args.grade_scale) {
            validateGradeScale(args.grade_scale);
            // pg driver serialize mang JS thanh array literal (khong phai JSON)
            // -> stringify truoc khi ghi jsonb (nhu rt.route.line.weekdays).
            args.grade_scale = JSON.stringify(args.grade_scale);
        }
        if (args.logic && !LOGICS.includes(args.logic)) {
            throw new Error(`Ghép điều kiện "${args.logic}" không hợp lệ (ALL | ANY)`);
        }
        if (args.eval_method && !EVAL_METHODS.includes(args.eval_method)) {
            throw new Error(`Cách đánh giá "${args.eval_method}" không hợp lệ (BINARY | PERCENT | BOTH)`);
        }
        if (args.conditions) {
            this._validate_conditions(args.conditions);
        }

        const rec = await this._write(args, opts);
        if (args.conditions) {
            const Cond = this.db.getModel('kpi.condition');
            const current = await Cond.search([['assignment', '=', rec.id]]);
            // Xoá điều kiện bị bỏ khỏi danh sách gửi lên
            for (const item of current) {
                if (!args.conditions.find((c) => Number(c.id) === item.id)) {
                    await Cond.remove([['id', '=', item.id]]);
                }
            }
            // Upsert phần còn lại
            for (const item of args.conditions) {
                item.assignment = rec.id;
                await Cond.write(item);
            }
        }
        return rec;
    }

    /**
     * §4 — trả kèm conditions[], actual (nếu có) và tên hiển thị qua LEFT JOIN:
     * saleman_name, kpi_name, kpi_unit (alias của saleman.name, kpi.name, kpi.unit).
     */
    async read(domains, opts) {
        const records = await this.search(domains, Object.assign({}, opts, {
            includes: ['saleman', 'kpi'],
            fields: ['*', 'saleman.name', 'kpi.name', 'kpi.unit'],
        }));
        const Cond = this.db.getModel('kpi.condition');
        const Actual = this.db.getModel('kpi.actual');
        for (const r of records) {
            // 'id asc' = thu tu nhap (default cua search la id DESC — nguoc thu tu khai bao)
            r.conditions = await Cond.search([['assignment', '=', r.id]], { orderBy: 'id asc' });
            r.actual = (await Actual.first([['assignment', '=', r.id]])) || null;
        }
        return records;
    }
}

module.exports = KpiAssignment;

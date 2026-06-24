const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { validateGradeScale } = require('../lib/kpi_eval');
const required = true;

const SOURCES = ['auto', 'manual'];
const EVAL_METHODS = ['BINARY', 'PERCENT', 'BOTH'];

/**
 * kpi.definition — Danh mục loại KPI (§3.1, §4 docs/kpi-module-design.md).
 * Đợt 1 kind luôn 'SALESMAN'. KHÔNG cho xoá khi đang có kpi_assignment tham chiếu.
 * Kích thước cột do migration kpi-core enforce (kind vc30, agg/source/eval vc20...).
 */
class KpiDefinition extends Model {
    constructor(db) {
        super('kpi_definition', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            kind: { datatype: DATATYPES.SHORT_STRING, label: 'Phân loại' },
            code: { datatype: DATATYPES.SHORT_STRING, required, unique: true, label: 'Mã' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên' },
            kpi_group: { datatype: DATATYPES.SHORT_STRING, label: 'Nhóm' },
            object: { datatype: DATATYPES.SHORT_STRING, label: 'Đối tượng đo' },
            agg: { datatype: DATATYPES.SHORT_STRING, label: 'Tổng hợp' },
            filter_scope: { datatype: DATATYPES.STRING, label: 'Bộ lọc' },
            unit: { datatype: DATATYPES.SHORT_STRING, label: 'Đơn vị' },
            source: { datatype: DATATYPES.SHORT_STRING, label: 'Nguồn' },
            eval_method: { datatype: DATATYPES.SHORT_STRING, label: 'Cách đánh giá' },
            grade_scale: { datatype: DATATYPES.JSONB, label: 'Thang xếp loại' },
            active: { datatype: DATATYPES.BOOLEAN, label: 'Hoạt động' },
            meta: { datatype: DATATYPES.JSONB, label: 'Meta' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }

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
        if (args.source && !SOURCES.includes(args.source)) {
            throw new Error(`Nguồn "${args.source}" không hợp lệ (auto | manual)`);
        }
        if (args.eval_method && !EVAL_METHODS.includes(args.eval_method)) {
            throw new Error(`Cách đánh giá "${args.eval_method}" không hợp lệ (BINARY | PERCENT | BOTH)`);
        }
        return this._write(args, opts);
    }

    /** §4 — không cho xoá loại KPI đang được gán cho nhân viên. */
    async remove(domains, opts) {
        const rows = await this.search(domains, { fields: ['id'] });
        if (rows.length > 0) {
            const Assignment = this.db.getModel('kpi.assignment');
            const used = await Assignment.count([['kpi', 'IN', rows.map((r) => r.id)]]);
            if (used > 0) {
                throw new Error('Không thể xoá: loại KPI đang được gán cho nhân viên. Hãy gỡ các phân công KPI liên quan trước.');
            }
        }
        return super.remove(domains, opts);
    }
}

module.exports = KpiDefinition;

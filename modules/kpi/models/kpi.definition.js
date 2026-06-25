const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

const SOURCES = ['auto', 'manual'];

/**
 * kpi.definition — Danh mục loại KPI (§3.1, §4 docs/kpi-module-design.md).
 * Đợt 1 kind luôn 'SALESMAN'. KHÔNG cho xoá khi đang có kpi_assignment tham chiếu.
 *
 * Sau khi rút gọn KPI NVKD: bỏ eval_method/grade_scale (đánh giá chỉ còn % đạt).
 * GIỮ source/object/agg/filter_scope làm MẶC ĐỊNH cách lấy số tự động — nhưng lựa
 * chọn nhập tay/tự động theo từng kỳ chuyển xuống kpi.assignment.source.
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
        if (args.source && !SOURCES.includes(args.source)) {
            throw new Error(`Nguồn "${args.source}" không hợp lệ (auto | manual)`);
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

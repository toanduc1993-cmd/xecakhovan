const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * kpi.condition — Điều kiện đạt của một assignment (§3.3 docs/kpi-module-design.md).
 * Record con của kpi.assignment (FK CASCADE) — validate nghiệp vụ tập trung ở
 * kpi.assignment.write() trước khi đồng bộ xuống đây.
 */
class KpiCondition extends Model {
    constructor(db) {
        super('kpi_condition', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            assignment: { datatype: DATATYPES.INTEGER, required, label: 'Phân công KPI', relationship: { model: 'kpi.assignment', ondelete: 'CASCADE' } },
            label: { datatype: DATATYPES.STRING, label: 'Diễn giải' },
            cond_type: { datatype: DATATYPES.SHORT_STRING, label: 'Kiểu điều kiện' },
            metric: { datatype: DATATYPES.SHORT_STRING, label: 'Chỉ số đo' },
            operator: { datatype: DATATYPES.SHORT_STRING, label: 'Phép so sánh' },
            threshold: { datatype: DATATYPES.MONEY_VND, label: 'Ngưỡng' },
            threshold2: { datatype: DATATYPES.MONEY_VND, label: 'Ngưỡng trên (between)' },
            formula: { datatype: DATATYPES.STRING_LONG, label: 'Công thức' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = KpiCondition;

const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

const SOURCE_TYPES = ['auto', 'manual', 'override'];

/**
 * kpi.actual — Thực đạt theo kỳ, 1-1 với assignment (§3.4, §4 docs/kpi-module-design.md).
 * Ưu tiên khi chấm: override > manual > auto. UNIQUE(assignment) do migration enforce.
 */
class KpiActual extends Model {
    constructor(db) {
        super('kpi_actual', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            assignment: { datatype: DATATYPES.INTEGER, required, unique: true, label: 'Phân công KPI', relationship: { model: 'kpi.assignment', ondelete: 'CASCADE' } },
            value: { datatype: DATATYPES.MONEY_VND, label: 'Thực đạt' },
            value_detail: { datatype: DATATYPES.JSONB, label: 'Thực đạt theo chỉ số' },
            source_type: { datatype: DATATYPES.SHORT_STRING, label: 'Nguồn số liệu' },
            computed_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm tính' },
            entered_by: { datatype: DATATYPES.INTEGER, label: 'Người nhập', relationship: { model: 'user' } },
            locked: { datatype: DATATYPES.BOOLEAN, label: 'Đã khoá' },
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

    /**
     * §4 — quy tắc ghi thực đạt:
     * - Upsert theo assignment (1-1): không có id nhưng đã tồn tại bản ghi → update.
     * - locked=true → chặn ghi, TRỪ thao tác mở khoá (args.locked === false;
     *   quyền kpi_manage đã được common-model-write kiểm ở permissions().write).
     * - definition.source='auto' → người dùng ghi tay là GHI ĐÈ: ép
     *   source_type='override', bắt buộc note, snapshot số cũ vào meta.
     *   (Đợt sau: job auto tính truyền opts.system_compute=true để ghi 'auto' —
     *   opts không nhận từ client nên không giả mạo được.)
     * - entered_by lấy từ user phiên đăng nhập.
     */
    async write(args, opts) {
        if (args.source_type && !SOURCE_TYPES.includes(args.source_type)) {
            throw new Error(`Nguồn số liệu "${args.source_type}" không hợp lệ (auto | manual | override)`);
        }

        let existing = null;
        if (args.id) {
            existing = await this.first([['id', '=', args.id]]);
        } else if (args.assignment) {
            existing = await this.first([['assignment', '=', args.assignment]]);
            if (existing) {
                args.id = existing.id;
            }
        }

        const unlocking = args.locked === false || args.locked === 'false';
        if (existing && existing.locked && !unlocking) {
            throw new Error('Kỳ đã khoá — không thể sửa thực đạt. Cần mở khoá (quyền Quản trị KPI) trước khi sửa.');
        }

        const assignmentId = args.assignment || (existing && existing.assignment);
        const system_compute = opts && opts.system_compute === true;
        // Chi ep override+note khi THUC SU ghi so lieu (value/value_detail) —
        // thao tac chi doi co locked (Khoa ky man 4) khong phai ghi de.
        const writes_data = args.value !== undefined || args.value_detail !== undefined;
        if (assignmentId && !system_compute && writes_data) {
            const Assignment = this.db.getModel('kpi.assignment');
            const asg = await Assignment.first([['id', '=', assignmentId]], { fields: ['id', 'kpi'] });
            if (!asg) {
                throw new Error('Phân công KPI không tồn tại');
            }
            const Definition = this.db.getModel('kpi.definition');
            const def = await Definition.first([['id', '=', asg.kpi]], { fields: ['id', 'source'] });
            if (def && def.source === 'auto') {
                args.source_type = 'override';
                if (!args.note || !String(args.note).trim()) {
                    throw new Error('KPI nguồn auto: bắt buộc nhập lý do (ghi chú) khi ghi đè số liệu.');
                }
                if (existing && !args.meta) {
                    args.meta = {
                        override_snapshot: {
                            value: existing.value,
                            value_detail: existing.value_detail,
                            source_type: existing.source_type,
                            computed_at: existing.computed_at,
                        },
                    };
                }
            }
        }

        if (this.user && this.user.id) {
            args.entered_by = this.user.id;
        }
        return this._write(args, opts);
    }
}

module.exports = KpiActual;

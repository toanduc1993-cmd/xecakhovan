const core = require('template-core');
const { DATATYPES, Model } = core.models;
const moment = require('moment');
const auth = require('../auth');
const { computeDayMetrics, daysInRange, formatHM, local, localDayStartUtc, localDayEndUtc, TZ_OFFSET_MIN } = require('../lib/timesheet');

/**
 * rt.timesheet — Báo cáo chấm công tổng hợp (E-BE-8B). Model service (không bảng).
 * Tổng hợp từ rt.attendance theo ca (rt.shift). Group theo phòng ban.
 * Lưu ý: phòng ban/kênh từ DMS cần mapping employee_id↔user (chưa có) → tạm 'Mặc định'.
 */
class RtTimesheet extends Model {
    constructor(db) {
        super('rt_timesheet', { id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' } }, db);
        this.name = 'rt.timesheet';
    }
    async _drop() {}
    async _create_table() {}
    async sync() {}
    async init() {}

    permissions() {
        return { read: auth.VIEW.id, report: auth.VIEW };
    }

    async _shifts() {
        const Shift = this.db.getModel('rt.shift');
        const rows = await Shift.search([['active', '=', true]]);
        const def = rows.find((s) => s.is_default) || { name: 'Mặc định', start_time: '08:00', end_time: '17:00', workday_minutes: 480 };
        const byDept = {};
        for (const s of rows) if (s.department) byDept[s.department] = s;
        return { def, byDept };
    }

    /**
     * Báo cáo chấm công. body [{from_date, to_date, department?, title?, status?, today_only?}]
     */
    async report(arg) {
        arg = arg || {};
        // Kỳ báo cáo tính theo GMT+7 (không lệ thuộc TZ container).
        const nowLocal = moment().utcOffset(TZ_OFFSET_MIN);
        const fromStr = arg.from_date || nowLocal.clone().startOf('month').format('YYYY-MM-DD');
        const toStr = arg.to_date || nowLocal.clone().format('YYYY-MM-DD');
        const days = daysInRange(fromStr, toStr);
        const { def, byDept } = await this._shifts();

        const Att = this.db.getModel('rt.attendance');
        const domains = [
            ['check_in_at', '>=', localDayStartUtc(fromStr)],
            ['check_in_at', '<=', localDayEndUtc(toStr)],
            ['type', '=', 'shift'],
        ];
        if (arg.saleman) domains.push(['saleman', '=', arg.saleman]);
        const rows = await Att.search(domains, { includes: ['saleman'], fields: ['*', 'saleman.name', 'saleman.username'], orderBy: 'check_in_at ASC', limit: 100000 });

        const emps = {};
        for (const r of rows) {
            const sid = r.saleman;
            if (!emps[sid]) emps[sid] = { saleman: sid, code: r.saleman_username || '', name: r.saleman_name || ('NV ' + sid), department: r.department || 'Mặc định', byDay: {} };
            const day = local(r.check_in_at).format('YYYY-MM-DD');
            (emps[sid].byDay[day] = emps[sid].byDay[day] || []).push(r);
        }

        const today = nowLocal.clone().format('YYYY-MM-DD');
        let employees = Object.values(emps).map((e) => {
            const shift = byDept[e.department] || def;
            const cells = {};
            let tWorked = 0, tLate = 0, tEarly = 0, tCong = 0, present = 0;
            for (const d of days) {
                const m = computeDayMetrics(e.byDay[d.date], { start: shift.start_time, end: shift.end_time, workday_minutes: shift.workday_minutes });
                if (m) {
                    cells[d.date] = {
                        check_in_hm: m.check_in ? local(m.check_in).format('HH:mm') : '',
                        check_out_hm: m.check_out ? local(m.check_out).format('HH:mm') : '',
                        late_hm: m.late_min ? formatHM(m.late_min) : '',
                        early_hm: m.early_min ? formatHM(m.early_min) : '',
                        worked_hm: formatHM(m.worked_min),
                        cong: m.cong,
                    };
                    tWorked += m.worked_min; tLate += m.late_min; tEarly += m.early_min; tCong += m.cong; present += 1;
                } else {
                    cells[d.date] = null;
                }
            }
            return {
                saleman: e.saleman, code: e.code, name: e.name, department: e.department, shift_name: shift.name,
                cells,
                total: { worked_hm: formatHM(tWorked), late_hm: formatHM(tLate), early_hm: formatHM(tEarly), cong: Math.round(tCong * 100) / 100, days_present: present },
            };
        });

        if (arg.today_only) employees = employees.filter((e) => e.cells[today]);

        return { from_date: fromStr, to_date: toStr, days, employees };
    }
}

module.exports = RtTimesheet;

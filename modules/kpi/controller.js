/**
 * Controller module kpi — endpoint dữ liệu cho màn ④⑤ + export Excel.
 * Render màn tĩnh nằm ở index.js (helper get(), theo khuôn modules/route).
 *
 * Sau khi rút gọn KPI NVKD: đánh giá chỉ còn % đạt (bỏ điều kiện/công thức/xếp loại).
 */
const moment = require('moment');
const auth = require('./auth');
const results = require('./lib/results');
const excel_export = require('./lib/excel_export');
const channel_report = require('./lib/channel_report');
const combined_report = require('./lib/combined_report');
const results_report = require('./lib/results_report');

const ctrl = {};

/**
 * Gửi buffer .xlsx cho client theo ĐÚNG convention hệ thống (khớp res.printable.print_table_to_res):
 * Content-Type application/vnd.ms-excel + Content-disposition attachment. Dùng chung cho các
 * export dạng workbook tự dựng (buffer) để 1 chỗ định nghĩa header, tránh lặp mỗi endpoint.
 */
function send_xlsx_buffer(res, buffer, filename) {
    res.setHeader('Content-Type', 'application/vnd.ms-excel');
    res.setHeader('Content-disposition', 'attachment;filename=' + filename);
    res.end(buffer);
}

/** §6.4 — dữ liệu lưới nhập thực đạt theo kỳ (+ lọc NVKD). */
ctrl.actual_data = async function (req, res) {
    try {
        req.required(auth.VIEW);
        const rows = await results.grid(req.db, { period: req.body.period, saleman: req.body.saleman });
        res.json({ ok: true, result: rows });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

/** §6.4 — preview % ngay khi gõ (chưa lưu). */
ctrl.actual_preview = async function (req, res) {
    try {
        req.required(auth.VIEW);
        const r = await results.preview(req.db, {
            assignment: req.body.assignment,
            value: req.body.value,
        });
        res.json({ ok: true, result: r });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

/** §6.4 — "Tính tự động" thực đạt cho các KPI nguồn auto của kỳ (kpi_manage). */
ctrl.actual_compute = async function (req, res) {
    try {
        req.required(auth.MANAGE);
        const r = await results.compute_period(req.db, {
            period: req.body.period,
            saleman: req.body.saleman,
            user: req.user,
        });
        const parts = [`Đã tính ${r.computed} dòng`];
        if (r.skipped_override) {
            parts.push(`bỏ qua ${r.skipped_override} dòng (đã khoá/ghi đè)`);
        }
        if (r.skipped) {
            parts.push(`bỏ qua ${r.skipped} dòng (không có hàm tự động)`);
        }
        res.json({ ok: true, message: parts.join(' · '), result: r });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

/**
 * §6.4 — Ghi số NHẬP TAY của một dòng trong KPI kết hợp tay + máy (kpi_manage).
 * Số này nằm ở cấu hình bản gán (kpi_assignment.meta) chứ không ở kpi_actual, nên có endpoint
 * riêng: client chỉ gửi (assignment, key, value), server đọc–sửa–ghi để không đạp cấu hình khác.
 */
ctrl.actual_manual_line = async function (req, res) {
    try {
        req.required(auth.MANAGE);
        const r = await results.set_manual_line(req.db, {
            assignment: req.body.assignment,
            key: req.body.key,
            value: req.body.value,
            user: req.user,
        });
        res.json({ ok: true, message: 'Thành công!', result: r });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

/** §6.4 — Khoá kỳ / Mở khoá (kpi_manage). */
ctrl.actual_lock = async function (req, res) {
    try {
        req.required(auth.MANAGE);
        const r = await results.lock(req.db, {
            period: req.body.period,
            locked: req.body.locked !== false,
            user: req.user,
        });
        res.json({ ok: true, message: 'Thành công!', result: r });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

/** §6.5 — Theo dõi % thực đạt theo kỳ (mỗi NVKD × KPI một dòng). */
ctrl.results_data = async function (req, res) {
    try {
        req.required(auth.VIEW);
        const r = await results.by_saleman(req.db, {
            period: req.body.period,
            from: req.body.from,
            to: req.body.to,
            owner: req.body.owner,
            // Số auto được cache ngắn (xem RESULT_CACHE_TTL_MS); nút làm mới gửi refresh:true.
            cache: true,
            refresh: !!req.body.refresh,
        });
        res.json({ ok: true, result: r });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

/** §6.5 mức 2 — danh sách KPI + % của 1 NVKD. */
ctrl.results_scorecard = async function (req, res) {
    try {
        req.required(auth.VIEW);
        const r = await results.scorecard(req.db, { period: req.body.period, saleman: req.body.saleman });
        res.json({ ok: true, result: r });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

/** §6.5 — xuất Excel bảng theo dõi % thực đạt (tái dùng res.printable như route export). */
ctrl.results_export = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const { rows } = await results.by_saleman(req.db, {
            period: req.query.period,
            from: req.query.from,
            to: req.query.to,
            owner: req.query.owner,
        });
        const data = rows.map((r) => ({
            'Nhân viên': r.saleman_name || r.saleman,
            'Chủ hàng': r.owner_name || 'Tất cả',
            'KPI': r.kpi_name,
            'Chỉ tiêu': r.target === null ? '' : r.target,
            'Doanh số sau CK': r.revenue === null || r.revenue === undefined ? '' : r.revenue,
            'Thực thu kế toán': r.actual_value === null ? '' : r.actual_value,
            '% đạt': r.pct === null ? '' : r.pct,
            'Nguồn': r.source === 'auto' ? 'Tự động' : 'Nhập tay',
            'Trạng thái': r.missing ? 'Thiếu số liệu' : 'Đủ số liệu',
        }));
        const columns = ['Nhân viên', 'Chủ hàng', 'KPI', 'Chỉ tiêu', 'Doanh số sau CK', 'Thực thu kế toán', '% đạt', 'Nguồn', 'Trạng thái'];
        const Print = req.db.getModel('res.printable', { user: req.user });
        Print.print_table_to_res(res, { columns }, data, {
            format: 'xlsx',
            filename: `theo-doi-kpi-${req.query.period || ''}-${moment().unix()}`,
        });
    } catch (e) {
        next(e);
    }
};

/** Báo cáo chỉ tiêu doanh số theo nhóm thành viên (ma trận) cho web. */
ctrl.channel_report_data = async function (req, res) {
    try {
        req.required(auth.VIEW);
        const r = await channel_report.build_matrix(req.db, { period: req.body.period });
        res.json({ ok: true, result: r });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

/** Xuất Excel báo cáo chỉ tiêu doanh số theo nhóm thành viên (ma trận như mẫu). */
ctrl.channel_report_export = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const buffer = await channel_report.build_workbook(req.db, { period: req.query.period });
        send_xlsx_buffer(res, buffer, `chi-tieu-kenh-${req.query.period}-${moment().unix()}.xlsx`);
    } catch (e) {
        if (e.status) {
            return res.status(e.status).json({ ok: false, message: e.message });
        }
        next(e);
    }
};

/**
 * §6b — xuất Excel "mẫu chỉ tiêu" màn ③ theo bộ lọc đang chọn (kỳ bắt buộc,
 * NVKD tuỳ chọn). Aspose không nạp được → 501; lỗi nghiệp vụ (thiếu kỳ, kỳ
 * rỗng) → 400 kèm message tiếng Việt.
 */
ctrl.overview_export = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const buffer = await excel_export.build_assignment_workbook(req.db, {
            period: req.query.period,
            saleman: req.query.saleman,
            owner: req.query.owner,
        });
        send_xlsx_buffer(res, buffer, `chi-tieu-kpi-${req.query.period}-${moment().unix()}.xlsx`);
    } catch (e) {
        if (e.status) {
            return res.status(e.status).json({ ok: false, message: e.message });
        }
        next(e);
    }
};

/**
 * Xuất 1 file GỘP sau khi gán xong KPI cả kỳ: Sheet I = chỉ tiêu kênh (giám đốc),
 * Sheet II = KPI NVKD. Chỉ lấy dữ liệu hệ thống đang có.
 */
ctrl.combined_export = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const buffer = await combined_report.build_workbook(req.db, { period: req.query.period });
        send_xlsx_buffer(res, buffer, `chi-tieu-tong-hop-${req.query.period}-${moment().unix()}.xlsx`);
    } catch (e) {
        if (e.status) {
            return res.status(e.status).json({ ok: false, message: e.message });
        }
        next(e);
    }
};

/**
 * Mẫu in KẾT QUẢ KPI (1 sheet): như mẫu tổng hợp + 2 cột Thực đạt/% mỗi chỉ tiêu.
 * Thực đạt theo khoảng Từ/Đến ngày + chủ hàng đang lọc trên màn Kết quả.
 */
ctrl.results_combined_export = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const buffer = await results_report.build_workbook(req.db, {
            period: req.query.period,
            from: req.query.from,
            to: req.query.to,
            owner: req.query.owner,
        });
        send_xlsx_buffer(res, buffer, `ket-qua-kpi-${req.query.period}-${moment().unix()}.xlsx`);
    } catch (e) {
        if (e.status) {
            return res.status(e.status).json({ ok: false, message: e.message });
        }
        next(e);
    }
};

/**
 * Cấu hình "Mã SP loại trừ khỏi Doanh số sau CK" — quản lý TRONG module KPI (quyền kpi).
 * Vẫn lưu ở res.setting 'kpi.revenue.exclude_codes' (auto_metrics đọc nguyên), nhưng ĐỌC/GHI
 * qua đây với quyền KPI (VIEW xem, MANAGE sửa) — không cần quyền System Settings.
 */
ctrl.exclude_codes_get = async function (req, res) {
    try {
        req.required(auth.VIEW);
        const v = await req.db.getModel('res.setting').readStr('kpi.revenue.exclude_codes');
        res.json({ ok: true, result: { codes: v || '' } });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

ctrl.exclude_codes_set = async function (req, res) {
    try {
        req.required(auth.MANAGE);
        const codes = String(req.body.codes == null ? '' : req.body.codes);
        await req.db.getModel('res.setting').write({
            id: 'kpi.revenue.exclude_codes',
            name: 'Mã SP loại trừ khỏi Doanh số sau CK',
            category: 'kpi', module: 'kpi', datatype: 'string', _value: codes,
        });
        res.json({ ok: true, message: 'Đã lưu' });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

module.exports = ctrl;

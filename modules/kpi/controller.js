/**
 * Controller module kpi — endpoint dữ liệu cho màn ②④⑤ + export Excel.
 * Render màn tĩnh nằm ở index.js (helper get(), theo khuôn modules/route).
 */
const moment = require('moment');
const auth = require('./auth');
const results = require('./lib/results');
const kpi_formula = require('./lib/kpi_formula');
const excel_export = require('./lib/excel_export');

const ctrl = {};

/**
 * §6.2 — "Chạy thử" công thức ở màn ②. Dùng CHÍNH lib/kpi_formula phía server
 * (không port parser sang JS client — tránh 2 bản parser lệch nhau; mỗi lần
 * chạy thử chỉ 1 request nhỏ). Không gửi vars → trả danh sách biến của công
 * thức để UI sinh ô nhập; có vars → trả giá trị tính được.
 */
ctrl.formula_test = async function (req, res) {
    try {
        req.required(auth.VIEW);
        const body = req.body || {};
        const parsed = kpi_formula.parse(String(body.formula || ''));
        if (!body.vars) {
            return res.json({ ok: true, result: { vars: parsed.vars } });
        }
        const value = kpi_formula.evaluate(parsed, body.vars);
        res.json({ ok: true, result: { vars: parsed.vars, value } });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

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

/** §6.4 — preview %/xếp loại ngay khi gõ (chưa lưu). */
ctrl.actual_preview = async function (req, res) {
    try {
        req.required(auth.VIEW);
        const r = await results.preview(req.db, {
            assignment: req.body.assignment,
            value: req.body.value,
            value_detail: req.body.value_detail,
        });
        res.json({ ok: true, result: r });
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

/** §6.5 mức 1 — bảng xếp hạng theo kỳ. */
ctrl.results_data = async function (req, res) {
    try {
        req.required(auth.VIEW);
        const r = await results.by_saleman(req.db, { period: req.body.period });
        res.json({ ok: true, result: r });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

/** §6.5 mức 2 — scorecard 1 NVKD. */
ctrl.results_scorecard = async function (req, res) {
    try {
        req.required(auth.VIEW);
        const r = await results.scorecard(req.db, { period: req.body.period, saleman: req.body.saleman });
        res.json({ ok: true, result: r });
    } catch (e) {
        res.json({ ok: false, message: e.message });
    }
};

/** §6.5 — xuất Excel bảng kết quả (tái dùng res.printable như route export). */
ctrl.results_export = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const { rows } = await results.by_saleman(req.db, { period: req.query.period });
        const data = rows.map((r, i) => ({
            'Hạng': i + 1,
            'Nhân viên': r.saleman_name || r.saleman,
            'Số KPI gán': r.kpi_count,
            'Số KPI đạt': r.passed_count,
            'Thiếu số liệu': r.missing ? `${r.missing}/${r.kpi_count}` : '',
            'Điểm tổng (%)': r.total_pct === null ? '' : r.total_pct,
            'Xếp loại': r.grade || '',
        }));
        const columns = ['Hạng', 'Nhân viên', 'Số KPI gán', 'Số KPI đạt', 'Thiếu số liệu', 'Điểm tổng (%)', 'Xếp loại'];
        const Print = req.db.getModel('res.printable', { user: req.user });
        Print.print_table_to_res(res, { columns }, data, {
            format: 'xlsx',
            filename: `ket-qua-kpi-${req.query.period || ''}-${moment().unix()}`,
        });
    } catch (e) {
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
        });
        const filename = `chi-tieu-kpi-${req.query.period}-${moment().unix()}.xlsx`;
        res.setHeader('Content-Type', 'application/vnd.ms-excel');
        res.setHeader('Content-disposition', 'attachment;filename=' + filename);
        res.end(buffer);
    } catch (e) {
        if (e.status) {
            return res.status(e.status).json({ ok: false, message: e.message });
        }
        next(e);
    }
};

module.exports = ctrl;

/**
 * Controller web-admin module route (E-BE-5): export/import điểm bán Excel.
 * Mapping hàng ↔ record ở lib/excel (đã unit-test). aspose.cells.node lazy-require
 * trong handler import để module vẫn nạp được nơi chưa cài aspose (vd dev macOS).
 */
const moment = require('moment');
const auth = require('./auth');
const { COLUMNS, routeLineToRow, rowToRouteLine } = require('./lib/excel');

const ctrl = {};

/** T-BE-5.3 — Export điểm bán của 1 tuyến ra .xlsx (tái dùng res.printable). */
ctrl.export_lines = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const routeId = parseInt(req.query.route || (req.body && req.body.route), 10);
        const Line = req.db.getModel('rt.route.line', { user: req.user });
        const Cust = req.db.getModel('wh.customer', { user: req.user });
        const domains = Number.isInteger(routeId) ? [['route', '=', routeId]] : [];
        const lines = await Line.search(domains, { orderBy: 'sequence ASC' });
        const custIds = [...new Set(lines.map((l) => l.customer))];
        const custs = custIds.length ? await Cust.search([['id', 'IN', custIds]]) : [];
        const byId = {};
        for (const c of custs) byId[c.id] = c;
        const rows = lines.map((l) => routeLineToRow(l, byId[l.customer] || {}));
        const Print = req.db.getModel('res.printable', { user: req.user });
        Print.print_table_to_res(
            res,
            { columns: COLUMNS.map((c) => c.key) },
            rows,
            { format: 'xlsx', filename: `route-${Number.isInteger(routeId) ? routeId : 'all'}-${moment().unix()}` }
        );
    } catch (error) {
        next(error);
    }
};

/** T-BE-5.3 — Import điểm bán từ .xlsx vào 1 tuyến. Resolve customer theo mã. */
ctrl.import_lines = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const routeId = parseInt(req.body.route, 10);
        if (!Number.isInteger(routeId)) throw new Error('Thiếu tuyến đích');
        if (!req.file) throw new Error('Chưa chọn file Excel');

        const Cell = require('aspose.cells.node');
        const wb = new Cell.Workbook(req.file.path);
        const cells = wb.getWorksheets().get(0).getCells();
        const maxRow = cells.getMaxRow();
        const order = ['customer_code', 'customer_name', 'freq', 'weekdays', 'sequence'];

        const Cust = req.db.getModel('wh.customer', { user: req.user });
        const Line = req.db.getModel('rt.route.line', { user: req.user });
        let imported = 0;
        const errors = [];
        for (let i = 1; i <= maxRow; i++) {
            const row = {};
            for (let c = 0; c < order.length; c++) {
                const cell = cells.checkCell(i, c);
                row[order[c]] = cell.isNull() ? '' : cell.getValue();
            }
            if (!row.customer_code) continue;
            try {
                const cust = await Cust.first([['code', '=', String(row.customer_code).trim()]]);
                if (!cust) throw new Error(`Không tìm thấy điểm bán mã ${row.customer_code}`);
                await Line.write(rowToRouteLine(row, cust.id, routeId));
                imported += 1;
            } catch (e) {
                errors.push({ row: i + 1, code: row.customer_code, message: e.message });
            }
        }
        res.json({ ok: true, message: `Đã nhập ${imported} dòng`, result: { imported, errors } });
    } catch (error) {
        res.json({ ok: false, message: error.message });
    }
};

/** E-BE-9 — Xuất 1 báo cáo (attendance|visits|sales|stock) ra Excel. */
ctrl.export_report = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const type = String(req.query.type || 'visits');
        if (!['attendance', 'visits', 'sales', 'stock'].includes(type)) throw new Error('Loại báo cáo không hợp lệ');
        const filter = { from: req.query.from, to: req.query.to, saleman: req.query.saleman, created_by: req.query.created_by };
        const Report = req.db.getModel('rt.report', { user: req.user });
        const rows = await Report[type](filter);
        const columns = rows.length ? Object.keys(rows[0]) : ['saleman'];
        const Print = req.db.getModel('res.printable', { user: req.user });
        Print.print_table_to_res(res, { columns }, rows, { format: 'xlsx', filename: `route-report-${type}` });
    } catch (error) {
        next(error);
    }
};

/** E-BE-6.2 — Dashboard giám sát real-time (Goong). Key bản đồ lấy từ Cấu hình Admin chung. */
ctrl.monitor = async function (req, res, next) {
    try {
        req.required(auth.MONITOR);
        const Setting = req.db.getModel('res.setting', { user: req.user });
        const goong_maptiles_key = (await Setting.readStr('goong.maptiles_key')) || '';
        const goong_enabled = (await Setting.readStr('goong.enabled')) === 'true';
        res.render('route:monitor', { goong_maptiles_key, goong_enabled });
    } catch (error) {
        next(error);
    }
};

/** E-BE-6.3 — Heatmap mật độ viếng thăm. */
ctrl.heatmap = async function (req, res, next) {
    try {
        req.required(auth.MONITOR);
        const Setting = req.db.getModel('res.setting', { user: req.user });
        const goong_maptiles_key = (await Setting.readStr('goong.maptiles_key')) || '';
        res.render('route:heatmap', { goong_maptiles_key });
    } catch (error) {
        next(error);
    }
};

/** T-BE-5.4 — Trang lịch sử thay đổi tuyến (sys_log category route.*). */
ctrl.audit = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const Log = req.db.getModel('sys.log', { user: req.user });
        const logs = await Log.search([['category', 'LIKE', 'route']], { orderBy: 'created_at DESC', limit: 200 });
        res.render('route:audit', { logs });
    } catch (error) {
        next(error);
    }
};

module.exports = ctrl;

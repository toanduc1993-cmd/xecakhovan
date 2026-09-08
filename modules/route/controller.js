/**
 * Controller web-admin module route (E-BE-5): export/import điểm bán Excel.
 * Mapping hàng ↔ record ở lib/excel (đã unit-test). aspose.cells.node lazy-require
 * trong handler import để module vẫn nạp được nơi chưa cài aspose (vd dev macOS).
 */
const moment = require('moment');
const auth = require('./auth');
const { routeLineToRow, rowToRouteLine } = require('./lib/excel');
const lineTemplate = require('./lib/line_template');
const { visitDetailColumns } = require('./lib/reports');
const importPoints = require('./lib/import_points');
const routeImport = require('./lib/route_import');
const routeTemplate = require('./lib/route_template');
const customerSalemanTemplate = require('./lib/customer_saleman_template');
const pointsTemplate = require('./lib/points_template');
const pointsConvertTemplate = require('./lib/points_convert_template');
const { isAdminUser } = require('./lib/admin_user');
const { buildRules, normalizeVisitSteps, requiredFromVisitSteps, LOCKED_STEPS, parseJson, APPLIES_TO, normalizeAppliesTo, normalizeDisplayPhotoTypes } = require('./lib/settings');

const ctrl = {};

/** T-BE-5.3 — Export điểm bán ra .xlsx có border + dòng hướng dẫn (lib/line_template). */
ctrl.export_lines = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const routeId = parseInt(req.query.route || (req.body && req.body.route), 10);
        const Line = req.db.getModel('rt.route.line', { user: req.user });
        const Cust = req.db.getModel('wh.customer', { user: req.user });
        const Route = req.db.getModel('rt.route', { user: req.user });
        const domains = Number.isInteger(routeId) ? [['route', '=', routeId]] : [];
        const lines = await Line.search(domains, { orderBy: 'sequence ASC' });
        const custIds = [...new Set(lines.map((l) => l.customer))];
        const routeIds = [...new Set(lines.map((l) => l.route))];
        const [custs, routes] = await Promise.all([
            custIds.length ? Cust.search([['id', 'IN', custIds]]) : [],
            routeIds.length ? Route.search([['id', 'IN', routeIds]], { fields: ['id', 'code'] }) : [],
        ]);
        const custById = {};
        for (const c of custs) custById[c.id] = c;
        const codeById = {};
        for (const r of routes) codeById[r.id] = r.code;
        const rows = lines.map((l) => routeLineToRow(l, custById[l.customer] || {}, codeById[l.route] || ''));
        const buffer = lineTemplate.build_buffer(rows);
        if (!buffer) {
            return res.status(501).json({ ok: false, message: 'Xuất Excel cần thư viện aspose.cells.node (chỉ chạy trên server Linux).' });
        }
        const filename = `diem-ban-tuyen-${Number.isInteger(routeId) ? routeId : 'all'}-${moment().unix()}.xlsx`;
        res.setHeader('Content-Type', 'application/vnd.ms-excel');
        res.setHeader('Content-disposition', 'attachment;filename=' + filename);
        res.end(buffer);
    } catch (error) {
        next(error);
    }
};

/**
 * T-BE-5.3 — Import điểm bán từ .xlsx. Cột "Mã tuyến" cho phép up vào NHIỀU tuyến 1 lần:
 * mỗi dòng resolve tuyến theo route_code; để trống → dùng tuyến đang chọn (req.body.route).
 * Dòng hướng dẫn ở cuối có customer_code rỗng nên tự bị bỏ qua.
 */
ctrl.import_lines = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        if (!req.file) throw new Error('Chưa chọn file Excel');
        const dryRun = String(req.body.dry_run || '') === '1' || req.body.dry_run === true;
        const dRoute = parseInt(req.body.route, 10);
        const defaultRouteId = Number.isInteger(dRoute) ? dRoute : null; // tuyến mặc định (tuỳ chọn)

        const Cell = require('aspose.cells.node');
        const wb = new Cell.Workbook(req.file.path);
        const cells = wb.getWorksheets().get(0).getCells();
        const maxRow = cells.getMaxRow();
        const order = ['route_code', 'customer_code', 'customer_name', 'freq', 'weekdays', 'sequence'];

        const Cust = req.db.getModel('wh.customer', { user: req.user });
        const Line = req.db.getModel('rt.route.line', { user: req.user });
        const Route = req.db.getModel('rt.route', { user: req.user });
        const routeCache = {}; // code → id (giảm query lặp)
        const resolveRoute = async (code) => {
            const rc = String(code || '').trim();
            if (!rc) return defaultRouteId;
            if (routeCache[rc] === undefined) {
                const r = await Route.first([['code', '=', rc]]);
                routeCache[rc] = r ? r.id : null;
            }
            return routeCache[rc];
        };

        // Bước 1: kiểm tra TỪNG DÒNG (không ghi) — resolve tuyến + tìm điểm bán.
        const items = [];
        for (let i = 1; i <= maxRow; i++) {
            const row = {};
            for (let c = 0; c < order.length; c++) {
                const cell = cells.checkCell(i, c);
                row[order[c]] = cell.isNull() ? '' : cell.getValue();
            }
            if (!row.customer_code) continue; // dòng trống / dòng hướng dẫn (customer_code rỗng) → bỏ qua
            const it = { row: i + 1, code: String(row.customer_code).trim(), name: row.customer_name || '', freq: row.freq || '', route_code: String(row.route_code || '').trim() };
            try {
                const rid = await resolveRoute(row.route_code);
                if (!rid) {
                    throw new Error(row.route_code
                        ? `Không tìm thấy tuyến mã ${row.route_code}`
                        : 'Dòng thiếu "Mã tuyến" và chưa chọn tuyến đích khi upload');
                }
                const cust = await Cust.first([['code', '=', it.code]]);
                if (!cust) throw new Error(`Không tìm thấy điểm bán mã ${row.customer_code}`);
                it.ok = true;
                it.write_args = rowToRouteLine(row, cust.id, rid);
                if (!it.name) it.name = cust.name || '';
            } catch (e) {
                it.ok = false;
                it.error = e.message;
            }
            items.push(it);
        }
        const valid = items.filter((it) => it.ok);
        const invalid = items.filter((it) => !it.ok);

        // Bước 2a: XEM TRƯỚC — trả trạng thái từng dòng, KHÔNG ghi.
        if (dryRun) {
            const preview = items.map((it) => ({ row: it.row, code: it.code, name: it.name, freq: it.freq, target: it.route_code || '(tuyến đang chọn)', status: it.ok ? 'ok' : 'error', message: it.error || '' }));
            return res.json({ ok: true, message: `Xem trước: ${valid.length} dòng hợp lệ · ${invalid.length} dòng lỗi`, result: { preview, summary: { total: items.length, valid: valid.length, invalid: invalid.length } } });
        }

        // Bước 2b: GHI các dòng hợp lệ.
        let imported = 0;
        const errors = invalid.map((it) => ({ row: it.row, code: it.code, message: it.error }));
        for (const it of valid) {
            try {
                await Line.write(it.write_args);
                imported += 1;
            } catch (e) {
                errors.push({ row: it.row, code: it.code, message: e.message });
            }
        }
        res.json({ ok: true, message: `Đã nhập ${imported} dòng`, result: { imported, errors } });
    } catch (error) {
        res.json({ ok: false, message: error.message });
    }
};

/** Import backup DMS (điểm bán) từ .xlsx — tạo điểm bán mới, trùng Mã KH thì bỏ qua. */
ctrl.import_points = async function (req, res) {
    try {
        req.required(auth.MANAGE);
        if (!req.file) throw new Error('Chưa chọn file Excel');

        const Cell = require('aspose.cells.node');
        const wb = new Cell.Workbook(req.file.path);
        const cells = wb.getWorksheets().get(0).getCells();
        const maxRow = cells.getMaxRow();
        const maxCol = cells.getMaxColumn();

        // Dòng 0 = header → map tên cột → chỉ số cột.
        const headerIdx = {};
        for (let c = 0; c <= maxCol; c++) {
            const cell = cells.checkCell(0, c);
            const h = cell.isNull() ? '' : String(cell.getValue()).trim();
            if (h) headerIdx[h] = c;
        }
        for (const h of importPoints.REQUIRED_HEADERS) {
            if (!(h in headerIdx)) throw new Error(`File không đúng định dạng backup DMS — thiếu cột "${h}"`);
        }

        const points = [];
        for (let i = 1; i <= maxRow; i++) {
            const rowObj = {};
            for (const [h, c] of Object.entries(headerIdx)) {
                const cell = cells.checkCell(i, c);
                rowObj[h] = cell.isNull() ? '' : cell.getValue();
            }
            const rec = importPoints.mapRecord(rowObj);
            if (rec) points.push(rec);
        }
        if (!points.length) throw new Error('Không có dòng điểm bán hợp lệ trong file');

        const dryRun = String(req.body.dry_run || '') === '1' || req.body.dry_run === true;
        // C2 — lối vào VNPOST gửi pos_type='vnpost' → mọi điểm import tự gán loại vnpost (+ bắt buộc Mã điểm VNPOST).
        const pos_type = req.body.pos_type === 'vnpost' ? 'vnpost' : 'btnet';
        if (pos_type === 'vnpost' && !('Mã điểm VNPOST' in headerIdx)) throw new Error('File import VNPOST thiếu cột "Mã điểm VNPOST" — bấm Tải mẫu');
        const Ext = req.db.getModel('rt.customer.ext', { user: req.user });
        const result = await Ext.import_points({ rows: points, dryRun, pos_type });
        if (dryRun) {
            const s = result.summary;
            const msg = `Xem trước: ${s.create} sẽ tạo · ${s.skip} trùng mã (bỏ qua)`
                + (s.skip_phone ? ` · ${s.skip_phone} trùng SĐT (bỏ qua)` : '')
                + (s.missing_coords ? ` · ${s.missing_coords} chưa có toạ độ trong file (sẽ thử geocode khi nhập)` : '')
                + (s.unresolved_address ? ` · ${s.unresolved_address} thiếu địa chỉ hành chính` : '')
                + (s.invalid || s.error ? ` · ${s.invalid + s.error} lỗi` : '');
            return res.json({ ok: true, message: msg, result });
        }
        const msg = `Đã nhập ${result.created} điểm bán mới · bỏ qua ${result.skipped} (trùng mã)`
            + (result.dup_phone ? ` · ${result.dup_phone} trùng SĐT (bỏ qua)` : '')
            + (result.missing_coords ? ` · ${result.missing_coords} KH chưa có toạ độ` : '')
            + (result.unresolved_address ? ` · ${result.unresolved_address} thiếu địa chỉ hành chính` : '')
            + (result.errors.length ? ` · ${result.errors.length} lỗi` : '');
        res.json({ ok: true, message: msg, result });
    } catch (error) {
        res.json({ ok: false, message: error.message });
    }
};

/**
 * Import TUYẾN từ .xlsx (bám khuôn import_points: header-mapped + dry-run xem trước).
 * Trùng mã tuyến → bỏ qua; NV không tìm thấy → tuyến vẫn tạo, không gán, cảnh báo.
 */
ctrl.import_routes = async function (req, res) {
    try {
        req.required(auth.MANAGE);
        if (!req.file) throw new Error('Chưa chọn file Excel');

        const Cell = require('aspose.cells.node');
        const wb = new Cell.Workbook(req.file.path);
        const cells = wb.getWorksheets().get(0).getCells();
        const maxRow = cells.getMaxRow();
        const maxCol = cells.getMaxColumn();

        // Dòng 0 = header → map tên cột → chỉ số cột.
        const headerIdx = {};
        for (let c = 0; c <= maxCol; c++) {
            const cell = cells.checkCell(0, c);
            const h = cell.isNull() ? '' : String(cell.getValue()).trim();
            if (h) headerIdx[h] = c;
        }
        for (const h of routeImport.ROUTE_REQUIRED_HEADERS) {
            if (!(h in headerIdx)) throw new Error(`File không đúng mẫu import tuyến — thiếu cột "${h}" (bấm "Tải mẫu" để lấy mẫu chuẩn)`);
        }

        const rows = [];
        for (let i = 1; i <= maxRow; i++) {
            const rowObj = {};
            for (const [h, c] of Object.entries(headerIdx)) {
                const cell = cells.checkCell(i, c);
                rowObj[h] = cell.isNull() ? '' : cell.getValue();
            }
            const rec = routeImport.mapRouteRecord(rowObj);
            if (rec) rows.push(Object.assign(rec, { row: i + 1 }));
        }
        if (!rows.length) throw new Error('Không có dòng tuyến hợp lệ trong file');

        const dryRun = String(req.body.dry_run || '') === '1' || req.body.dry_run === true;
        const Route = req.db.getModel('rt.route', { user: req.user });
        const result = await Route.import_routes({ rows, dryRun });
        if (dryRun) {
            const s = result.summary;
            const msg = `Xem trước: ${s.create} sẽ tạo · ${s.skip} trùng mã (bỏ qua)`
                + (s.no_saleman ? ` · ${s.no_saleman} không tìm thấy NV (vẫn tạo, không gán)` : '')
                + (s.error ? ` · ${s.error} lỗi` : '');
            return res.json({ ok: true, message: msg, result });
        }
        const msg = `Đã tạo ${result.created} tuyến · bỏ qua ${result.skipped} (trùng mã)`
            + (result.warnings.length ? ` · ${result.warnings.length} cảnh báo NV` : '')
            + (result.errors.length ? ` · ${result.errors.length} lỗi` : '');
        res.json({ ok: true, message: msg, result });
    } catch (error) {
        res.json({ ok: false, message: error.message });
    }
};

/** Tải mẫu Excel import tuyến (header + dòng hướng dẫn, khuôn lib/line_template). */
ctrl.route_template = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const buffer = routeTemplate.build_buffer([]);
        if (!buffer) {
            return res.status(501).json({ ok: false, message: 'Xuất Excel cần thư viện aspose.cells.node (chỉ chạy trên server Linux).' });
        }
        res.setHeader('Content-Type', 'application/vnd.ms-excel');
        res.setHeader('Content-disposition', 'attachment;filename=mau-import-tuyen.xlsx');
        res.end(buffer);
    } catch (error) {
        next(error);
    }
};

/** E-BE-9 — Xuất Báo cáo viếng thăm (check-in điểm bán) ra Excel. Nguồn: bt_saleman_checkin. */
ctrl.export_report = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const Checkin = req.db.getModel('bt.saleman.checkin', { user: req.user });
        const data = await Checkin.detail({
            from: req.query.from, to: req.query.to,
            checkin_type: req.query.checkin_type, saleman: req.query.saleman,
        });
        const rows = data.map((r) => ({
            'CVKD': r.saleman_id_name || r.saleman_id,
            'Mã KH': r.customer_id_code || '',
            'Khách hàng': r.customer_id_name || '',
            'Loại': r.checkin_type === 'vnpost_xa' ? 'GĐ bưu điện xã' : 'Điểm bán',
            'Thời điểm': r.checkin_at ? moment(r.checkin_at).format('DD/MM/YYYY HH:mm') : '',
            'Khoảng cách (m)': r.distance_m == null ? '' : Math.round(r.distance_m),
            'Vĩ độ': r.lat == null ? '' : r.lat,
            'Kinh độ': r.lng == null ? '' : r.lng,
            'Ghi chú': r.note || '',
        }));
        const columns = ['CVKD', 'Mã KH', 'Khách hàng', 'Loại', 'Thời điểm', 'Khoảng cách (m)', 'Vĩ độ', 'Kinh độ', 'Ghi chú'];
        const Print = req.db.getModel('res.printable', { user: req.user });
        Print.print_table_to_res(res, { columns }, rows, { format: 'xlsx', filename: `bao-cao-vieng-tham-${moment().unix()}` });
    } catch (error) {
        next(error);
    }
};

/**
 * E-BE-9 — Xuất Báo cáo CHI TIẾT viếng thăm ra Excel (theo form "Báo cáo đi tuyến").
 * Nguồn rt.visit (đủ check-in/out, thời lượng, ảnh trưng bày, nhóm KH). 19 cột; "Loại KH"
 * và "Liên hệ" chừa trống (hệ thống chưa thu thập). Tái dùng res.printable.
 */
ctrl.export_visit_detail = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const Report = req.db.getModel('rt.report', { user: req.user });
        const photo_base = `${req.protocol}://${req.get('host')}`;
        const rows = await Report.visit_detail({
            from: req.query.from, to: req.query.to,
            saleman: req.query.saleman, route_line: req.query.route_line,
            photo_base,
        });
        const Print = req.db.getModel('res.printable', { user: req.user });
        Print.print_table_to_res(
            res,
            { columns: visitDetailColumns(rows) },
            rows,
            { format: 'xlsx', filename: `bao-cao-vieng-tham-chi-tiet-${moment().unix()}` }
        );
    } catch (error) {
        next(error);
    }
};

/** C3 5B — Xuất Excel báo cáo Kiểm tồn VNPOST (bám khuôn export_visit_detail). */
ctrl.export_vnpost_stock_check = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const Report = req.db.getModel('rt.report', { user: req.user });
        const r = await Report.vnpost_stock_check({
            from: req.query.from, to: req.query.to, saleman: req.query.saleman, customer: req.query.customer,
            only_diff: req.query.only_diff === '1', only_uncounted: req.query.only_uncounted === '1', only_manual: req.query.only_manual === '1',
        });
        const Print = req.db.getModel('res.printable', { user: req.user });
        Print.print_table_to_res(res, { columns: r.columns }, r.rows, { format: 'xlsx', filename: `bao-cao-kiem-ton-vnpost-${moment().unix()}` });
    } catch (error) {
        next(error);
    }
};

/**
 * 64A.2B — Tải toàn bộ ảnh của MỘT điểm bán (.zip): ảnh check-in + trưng bày theo từng
 * lượt ghé. Tên file `{yyyy-mm-dd}_{ma_KH}_{loai}_{n}.jpg` (loai = checkin/trung_bay).
 * Nguồn ảnh hỗn hợp: URL MinIO (tải HTTP) + file ổ đĩa cũ (đọc trực tiếp) — ảnh lỗi
 * bỏ qua + log, KHÔNG vỡ cả zip. Quyền như báo cáo viếng thăm (VIEW).
 */
ctrl.export_point_photos = async function (req, res, next) {
    const path = require('path');
    const fs = require('fs');
    const archiver = require('archiver');
    try {
        req.required(auth.VIEW);
        const customer = parseInt(req.query.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        const Cust = req.db.getModel('wh.customer', { user: req.user });
        const c = await Cust.findById(customer);
        if (!c) throw new Error('Không tìm thấy điểm bán');
        const code = String(c.code || customer).replace(/[^\w.-]/g, '_');

        const Visit = req.db.getModel('rt.visit', { user: req.user });
        const visits = await Visit.search([['customer', '=', customer]], {
            fields: ['id', 'checkin_at', 'checkin_photo'], orderBy: 'checkin_at ASC', limit: 5000,
        });
        const Ext = req.db.getModel('rt.customer.ext', { user: req.user });
        const displayBy = await Ext._display_photos(visits.map((v) => v.id));

        const app = req.db.app;
        const publicDir = (app.config && app.config.public_dir) || path.join(app.app_dir, 'public');
        // Đọc 1 ảnh (URL MinIO hoặc file local) → Buffer | null (lỗi → null + log).
        async function readPhoto(fid) {
            try {
                if (/^https?:\/\//i.test(fid)) {
                    const r = await fetch(fid);
                    if (!r.ok) throw new Error(`HTTP ${r.status}`);
                    return Buffer.from(await r.arrayBuffer());
                }
                const full = path.join(publicDir, String(fid).replace(/^\/+/, ''));
                // Chống path traversal: file phải nằm trong publicDir.
                if (!full.startsWith(publicDir + path.sep)) throw new Error('đường dẫn không hợp lệ');
                return fs.readFileSync(full);
            } catch (e) {
                req.db.app.logger.warn({ err: e.message, fid }, 'export_point_photos: bỏ qua ảnh lỗi');
                return null;
            }
        }

        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="anh-diem-ban-${code}-${moment().unix()}.zip"`);
        const archive = archiver('zip', { zlib: { level: 6 } });
        archive.on('error', (e) => next(e));
        archive.pipe(res);

        const counters = {}; // {`${date}_${loai}`: n} — không đụng tên khi 2 lượt cùng ngày
        function entryName(at, loai) {
            const d = moment(at).format('YYYY-MM-DD');
            const key = `${d}_${loai}`;
            counters[key] = (counters[key] || 0) + 1;
            return `${d}_${code}_${loai}_${counters[key]}.jpg`;
        }
        for (const v of visits) {
            const jobs = [];
            if (v.checkin_photo) jobs.push({ fid: v.checkin_photo, loai: 'checkin' });
            for (const fid of displayBy[v.id] || []) jobs.push({ fid, loai: 'trung_bay' });
            for (const j of jobs) {
                const buf = await readPhoto(j.fid);
                if (buf) archive.append(buf, { name: entryName(v.checkin_at, j.loai) });
            }
        }
        await archive.finalize();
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

/**
 * Màn "Rà soát toạ độ điểm bán" (Cài đặt) — người dùng KHÔNG có quyền SQL trên production,
 * mọi rà soát + dọn dữ liệu toạ độ (dry-run → xác nhận) đi qua giao diện này.
 */
ctrl.coords_audit_page = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        res.render('route:coords-audit', {});
    } catch (error) {
        next(error);
    }
};

/** Xuất Excel báo cáo rà soát toạ độ (summary + nhóm dùng chung địa chỉ). */
ctrl.export_coords_audit = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const Ext = req.db.getModel('rt.customer.ext', { user: req.user });
        const audit = await Ext.coords_audit();
        const rows = [];
        const pushGroup = (scope, s) => {
            rows.push({
                'Phạm vi': scope, 'Tổng KH': s.tong_kh, 'Thiếu toạ độ': s.thieu_toa_do,
                'Toạ độ nghi sai (địa chỉ dùng chung)': s.toa_do_nghi_sai,
                'Toạ độ đáng tin': s.toa_do_dang_tin, 'Đã lấy bởi sale': s.da_lay_boi_sale,
                'Địa chỉ dùng chung': '', 'Số KH dùng chung': '', 'Danh sách KH': '',
            });
        };
        pushGroup('Toàn hệ thống', audit.summary);
        pushGroup('KH trong tuyến', audit.in_route);
        for (const g of audit.shared_groups) {
            rows.push({
                'Phạm vi': '', 'Tổng KH': '', 'Thiếu toạ độ': '', 'Toạ độ nghi sai (địa chỉ dùng chung)': '',
                'Toạ độ đáng tin': '', 'Đã lấy bởi sale': '',
                'Địa chỉ dùng chung': [g.line1, g.ward].filter(Boolean).join(', ') || `(address #${g.address_id})`,
                'Số KH dùng chung': g.so_kh,
                'Danh sách KH': (g.customers || []).map((c) => `${c.code || c.id} — ${c.name || ''}`).join('; '),
            });
        }
        const columns = ['Phạm vi', 'Tổng KH', 'Thiếu toạ độ', 'Toạ độ nghi sai (địa chỉ dùng chung)', 'Toạ độ đáng tin', 'Đã lấy bởi sale', 'Địa chỉ dùng chung', 'Số KH dùng chung', 'Danh sách KH'];
        const Print = req.db.getModel('res.printable', { user: req.user });
        Print.print_table_to_res(res, { columns }, rows, { format: 'xlsx', filename: `ra-soat-toa-do-${moment().unix()}` });
    } catch (error) {
        next(error);
    }
};

/** Xuất Excel danh sách KH cần lấy lại toạ độ (kèm tuyến + NV phụ trách) — giao việc cho sale. */
ctrl.export_coords_todo = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const Ext = req.db.getModel('rt.customer.ext', { user: req.user });
        const todo = await Ext.coords_todo({ limit: 5000 });
        const rows = todo.rows.map((r) => ({
            'Mã KH': r.code || '', 'Khách hàng': r.name || '', 'Lý do': r.ly_do || '',
            'Tuyến': r.tuyen || '', 'NV phụ trách': r.nhan_vien || '',
        }));
        const columns = ['Mã KH', 'Khách hàng', 'Lý do', 'Tuyến', 'NV phụ trách'];
        const Print = req.db.getModel('res.printable', { user: req.user });
        Print.print_table_to_res(res, { columns }, rows, { format: 'xlsx', filename: `kh-can-lay-lai-toa-do-${moment().unix()}` });
    } catch (error) {
        next(error);
    }
};

/** #19/#20 — Màn "Quản lý điểm bán" + panel chi tiết (cần key bản đồ cho tab Thông tin chung). */
ctrl.points = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const Setting = req.db.getModel('res.setting', { user: req.user });
        const goong_maptiles_key = (await Setting.readStr('goong.maptiles_key')) || '';
        // C2 — 2 lối vào cùng view: 'btnet' (mặc định) | 'vnpost' (route /points/vnpost hoặc ?pos_type=vnpost).
        const pos_type = (req.params && req.params.pos_type === 'vnpost') || req.query.pos_type === 'vnpost' ? 'vnpost' : 'btnet';
        // 08/09 — "Import chuyển loại" CHỈ Admin (cờ core admin HOẶC nhóm quyền Administrator), quản lý không thấy.
        const is_admin = await isAdminUser(req.db, req.user);
        res.render('route:points', { goong_maptiles_key, is_manager: req.allowTo(auth.MANAGE), is_admin, pos_type });
    } catch (error) {
        next(error);
    }
};

/** C2 — Lối vào "Quản lý điểm bán VNPOST" (cùng view/model points, mặc định lọc vnpost). */
ctrl.points_vnpost = async function (req, res, next) {
    req.params = Object.assign({}, req.params, { pos_type: 'vnpost' });
    return ctrl.points(req, res, next);
};

/** C2 — Tải file mẫu import điểm bán theo loại (VNPOST bắt buộc cột "Mã điểm VNPOST"). */
ctrl.points_template = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const posType = req.query.pos_type === 'vnpost' ? 'vnpost' : 'btnet';
        const buffer = pointsTemplate.build_buffer(posType);
        if (!buffer) {
            return res.status(501).json({ ok: false, message: 'Xuất Excel cần thư viện aspose.cells.node (chỉ chạy trên server Linux).' });
        }
        res.setHeader('Content-Type', 'application/vnd.ms-excel');
        res.setHeader('Content-disposition', `attachment;filename=mau-import-diem-ban-${posType}.xlsx`);
        res.end(buffer);
    } catch (error) {
        next(error);
    }
};

/** 08/09 — Tải file mẫu "Import chuyển loại" sang VNPOST (Mã KH · Mã điểm VNPOST). */
/** Chỉ Admin (cờ core admin HOẶC nhóm quyền Administrator) — không dùng quyền module: quản lý cũng không được chuyển loại. */
async function requireAdmin(req) {
    if (!(await isAdminUser(req.db, req.user))) throw new Error('Chức năng chuyển loại điểm bán chỉ dành cho Admin');
}

ctrl.points_convert_template = async function (req, res, next) {
    try {
        await requireAdmin(req);
        const buffer = pointsConvertTemplate.build_buffer([]);
        if (!buffer) {
            return res.status(501).json({ ok: false, message: 'Xuất Excel cần thư viện aspose.cells.node (chỉ chạy trên server Linux).' });
        }
        res.setHeader('Content-Type', 'application/vnd.ms-excel');
        res.setHeader('Content-disposition', 'attachment;filename=mau-chuyen-loai-vnpost.xlsx');
        res.end(buffer);
    } catch (error) {
        if (/chỉ dành cho Admin/.test(error.message)) return res.status(403).send(error.message);
        next(error);
    }
};

/**
 * 08/09 — Import CHUYỂN LOẠI điểm bán đã có sang VNPOST từ .xlsx (bám khuôn import gán C1:
 * header-mapped + dry-run xem trước → xác nhận; lỗi từng dòng; không tạo KH mới).
 */
ctrl.convert_points_vnpost = async function (req, res) {
    try {
        await requireAdmin(req);
        if (!req.file) throw new Error('Chưa chọn file Excel');
        const Cell = require('aspose.cells.node');
        const wb = new Cell.Workbook(req.file.path);
        const cells = wb.getWorksheets().get(0).getCells();
        const maxRow = cells.getMaxRow();
        const maxCol = cells.getMaxColumn();
        const headerIdx = {};
        for (let c = 0; c <= maxCol; c++) {
            const cell = cells.checkCell(0, c);
            const h = cell.isNull() ? '' : String(cell.getValue()).trim();
            if (h) headerIdx[h] = c;
        }
        const known = Object.keys(pointsConvertTemplate.CONVERT_HEADER_ALIASES);
        if (!known.some((h) => h in headerIdx)) throw new Error('File không đúng mẫu — cần cột "Mã KH" và "Mã điểm VNPOST" (bấm Mẫu chuyển loại)');
        const rows = [];
        for (let i = 1; i <= maxRow; i++) {
            const rowObj = {};
            for (const [h, c] of Object.entries(headerIdx)) {
                const cell = cells.checkCell(i, c);
                rowObj[h] = cell.isNull() ? '' : cell.getValue();
            }
            const rec = pointsConvertTemplate.mapConvertRow(rowObj);
            if (rec) rows.push(rec);
        }
        if (!rows.length) throw new Error('Không có dòng hợp lệ trong file');
        const dryRun = String(req.body.dry_run || '') === '1' || req.body.dry_run === true;
        const Ext = req.db.getModel('rt.customer.ext', { user: req.user });
        const result = await Ext.convert_to_vnpost({ rows, dryRun });
        if (dryRun) {
            const s = result.summary;
            const msg = `Xem trước: ${s.convert} sẽ chuyển sang VNPOST · ${s.update} đổi mã · ${s.skip} đã là VNPOST (bỏ qua)`
                + (s.invalid ? ` · ${s.invalid} lỗi` : '');
            return res.json({ ok: true, message: msg, result });
        }
        const msg = `Đã chuyển ${result.converted} điểm bán sang VNPOST · đổi mã ${result.updated} · bỏ qua ${result.skipped}`
            + (result.errors.length ? ` · ${result.errors.length} lỗi` : '');
        res.json({ ok: true, message: msg, result });
    } catch (error) {
        res.json({ ok: false, message: error.message });
    }
};

/** C1 — Màn "Quản lý điểm bán theo Sale" (hợp 3 nguồn: tuyến · gán tay · tự tạo). */
ctrl.points_by_sale = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        res.render('route:points-by-sale', { is_manager: req.allowTo(auth.MANAGE) });
    } catch (error) {
        next(error);
    }
};

/** C1 — Tải file mẫu import gán (Mã KH · Username sale). */
ctrl.customer_saleman_template = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const buffer = customerSalemanTemplate.build_buffer([]);
        if (!buffer) {
            return res.status(501).json({ ok: false, message: 'Xuất Excel cần thư viện aspose.cells.node (chỉ chạy trên server Linux).' });
        }
        res.setHeader('Content-Type', 'application/vnd.ms-excel');
        res.setHeader('Content-disposition', 'attachment;filename=mau-gan-diem-ban-theo-sale.xlsx');
        res.end(buffer);
    } catch (error) {
        next(error);
    }
};

/**
 * C1 — Import gán điểm bán theo sale từ .xlsx (bám khuôn import_points: header-mapped + dry-run
 * xem trước → xác nhận; lỗi từng dòng; cặp đã gán → bỏ qua).
 */
ctrl.import_customer_saleman = async function (req, res) {
    try {
        req.required(auth.MANAGE);
        if (!req.file) throw new Error('Chưa chọn file Excel');
        const Cell = require('aspose.cells.node');
        const wb = new Cell.Workbook(req.file.path);
        const cells = wb.getWorksheets().get(0).getCells();
        const maxRow = cells.getMaxRow();
        const maxCol = cells.getMaxColumn();
        const headerIdx = {};
        for (let c = 0; c <= maxCol; c++) {
            const cell = cells.checkCell(0, c);
            const h = cell.isNull() ? '' : String(cell.getValue()).trim();
            if (h) headerIdx[h] = c;
        }
        const known = Object.keys(customerSalemanTemplate.ASSIGN_HEADER_ALIASES);
        if (!known.some((h) => h in headerIdx)) throw new Error('File không đúng mẫu — cần cột "Mã KH" và "Username sale" (bấm Tải mẫu)');
        const rows = [];
        for (let i = 1; i <= maxRow; i++) {
            const rowObj = {};
            for (const [h, c] of Object.entries(headerIdx)) {
                const cell = cells.checkCell(i, c);
                rowObj[h] = cell.isNull() ? '' : cell.getValue();
            }
            const rec = customerSalemanTemplate.mapAssignRow(rowObj);
            if (rec) rows.push(rec);
        }
        if (!rows.length) throw new Error('Không có dòng gán hợp lệ trong file');
        const dryRun = String(req.body.dry_run || '') === '1' || req.body.dry_run === true;
        const M = req.db.getModel('rt.customer.saleman', { user: req.user });
        const result = await M.import_assign({ rows, dryRun });
        if (dryRun) {
            const s = result.summary;
            return res.json({ ok: true, message: `Xem trước: ${s.create} sẽ gán · ${s.skip} đã gán (bỏ qua)` + (s.invalid + s.error ? ` · ${s.invalid + s.error} lỗi` : ''), result });
        }
        res.json({ ok: true, message: `Đã gán ${result.created} · bỏ qua ${result.skipped} (đã gán)` + (result.errors.length ? ` · ${result.errors.length} lỗi` : ''), result });
    } catch (error) {
        res.json({ ok: false, message: error.message });
    }
};

/** Guide 22/23 — Màn "Quản lý tuyến" + panel chi tiết tuyến (cần goong key cho tab Bản đồ). */
ctrl.route_list = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const Setting = req.db.getModel('res.setting', { user: req.user });
        const goong_maptiles_key = (await Setting.readStr('goong.maptiles_key')) || '';
        res.render('route:route-list', { goong_maptiles_key, is_manager: req.allowTo(auth.MANAGE) });
    } catch (error) {
        next(error);
    }
};

/** Guide 23 — Xuất Excel lịch sử thêm/bớt KH của 1 tuyến (tab Lịch sử KH). */
ctrl.export_route_history = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const Route = req.db.getModel('rt.route', { user: req.user });
        const { rows } = await Route.route_point_history({
            route: req.query.route, from: req.query.from, to: req.query.to, q: req.query.q,
        });
        const columns = ['STT', 'Mã KH', 'Khách hàng', 'Ngày', 'Người', 'Hành động'];
        const exportRows = rows.map((r) => ({
            STT: r['#'], 'Mã KH': r.ma_kh, 'Khách hàng': r.ten_kh, Ngày: r.ngay, Người: r.nguoi, 'Hành động': r.hanh_dong,
        }));
        const Print = req.db.getModel('res.printable', { user: req.user });
        Print.print_table_to_res(
            res,
            { columns },
            exportRows,
            { format: 'xlsx', filename: `lich-su-kh-tuyen-${parseInt(req.query.route, 10) || 'all'}-${moment().unix()}` }
        );
    } catch (error) {
        next(error);
    }
};

/** T-BE-5.4 — Trang lịch sử thay đổi tuyến (sys_log category route.*). */
ctrl.audit = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const Log = req.db.getModel('sys.log', { user: req.user });
        // Giờ VN (UTC+7). VN không có DST nên utcOffset(7) là đủ — không cần moment-timezone.
        const logs = (await Log.search([['category', 'LIKE', 'route']], { orderBy: 'created_at DESC', limit: 200 }))
            .map((l) => Object.assign({}, l, { created_at_vi: moment(l.created_at).utcOffset(7).format('DD/MM/YYYY HH:mm:ss') }));
        res.render('route:audit', { logs });
    } catch (error) {
        next(error);
    }
};

/** E-BE-8B/T-8B.3 — Xuất Excel báo cáo chấm công (lưới NV × ngày). aspose lazy-require. */
ctrl.timesheet_export = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const Report = req.db.getModel('rt.timesheet', { user: req.user });
        const data = await Report.report({ from_date: req.query.from, to_date: req.query.to, today_only: req.query.today === '1' });

        const Cell = require('aspose.cells.node');
        const wb = new Cell.Workbook();
        const cells = wb.getWorksheets().get(0).getCells();
        const WD = ['', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']; // isoWeekday 1..7 → nhãn VN
        const nDays = data.days.length;
        const sumStart = 4 + nDays;                   // cột bắt đầu khối tổng
        const summary = ['Ngày đi làm', 'Trễ', 'Sớm', 'T.Giờ', 'Ngày công'];

        // Header 2 dòng — tách cột Thứ và Ngày riêng (theo form).
        cells.get(0, 0).putValue('STT');
        cells.get(0, 1).putValue('Mã nhân viên');
        cells.get(0, 2).putValue('Tên nhân viên');
        cells.get(0, 3).putValue('Ngày');
        cells.get(1, 3).putValue('Thứ');
        data.days.forEach((d, i) => {
            cells.get(0, 4 + i).putValue(d.date.slice(8, 10)); // số ngày (DD)
            cells.get(1, 4 + i).putValue(WD[d.weekday] || ''); // thứ (T2..CN)
        });
        summary.forEach((label, i) => cells.get(0, sumStart + i).putValue(label));

        const metrics = [['check_in_hm', 'Vào đầu'], ['check_out_hm', 'Ra cuối'], ['late_hm', 'Trễ'], ['early_hm', 'Sớm'], ['worked_hm', 'T.Giờ'], ['cong', 'Công']];
        let row = 2;                                  // dữ liệu sau 2 dòng header
        let stt = 0;
        for (const emp of data.employees) {
            stt += 1;
            metrics.forEach(([key, label], mi) => {
                cells.get(row, 0).putValue(mi === 0 ? String(stt) : '');
                cells.get(row, 1).putValue(mi === 0 ? (emp.code || '') : '');
                cells.get(row, 2).putValue(mi === 0 ? emp.name : '');
                cells.get(row, 3).putValue(label);
                data.days.forEach((d, i) => {
                    const c = emp.cells[d.date];
                    cells.get(row, 4 + i).putValue(c ? String(c[key] == null ? '' : c[key]) : '');
                });
                if (mi === 0) { // khối tổng theo NV — điền ở dòng đầu
                    const t = emp.total;
                    [t.days_present, t.late_hm, t.early_hm, t.worked_hm, t.cong].forEach((v, i) => {
                        cells.get(row, sumStart + i).putValue(String(v == null ? '' : v));
                    });
                }
                row += 1;
            });
        }

        const os = require('os');
        const path = require('path');
        const fs = require('fs');
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-'));
        const file = path.join(dir, `timesheet-${data.from_date}_${data.to_date}.xlsx`);
        wb.save(file, Cell.SaveFormat.XLSX);
        res.download(file);
    } catch (error) {
        next(error);
    }
};

/** E-BE-8A — Dashboard tổng hợp (Goong maptiles key từ Cấu hình Admin). */
ctrl.dashboard = async function (req, res, next) {
    try {
        req.required(auth.VIEW);
        const Setting = req.db.getModel('res.setting', { user: req.user });
        const goong_maptiles_key = (await Setting.readStr('goong.maptiles_key')) || '';
        const goong_enabled = (await Setting.readStr('goong.enabled')) === 'true';
        res.render('route:dashboard', { goong_maptiles_key, goong_enabled });
    } catch (error) {
        next(error);
    }
};

/**
 * B4 (13_DISPLAY_PHOTOS_GUIDE) — Màn admin quản lý "Loại ảnh viếng thăm".
 * Đọc/ghi cùng setting route.display_photo_types (B1) → App tự nhận qua sync.rules.
 */
ctrl.display_photos = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const Setting = req.db.getModel('res.setting', { user: req.user });
        let types = [];
        try { types = JSON.parse((await Setting.readStr('route.display_photo_types')) || '[]'); } catch (e) { types = []; }
        types = normalizeDisplayPhotoTypes(types); // 2D — applies_to mặc định 'both'
        res.render('route:display-photos', { types, applies_to_options: APPLIES_TO, saved: req.query.saved === '1', prefix: req.baseUrl });
    } catch (error) {
        next(error);
    }
};

/** Lưu danh sách loại ảnh: validate key (a-z0-9_, không trùng/rỗng) rồi ghi đè setting (KHÔNG write_only). */
ctrl.display_photos_save = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        let rows = [];
        try { rows = JSON.parse(req.body.types_json || '[]'); } catch (e) { throw new Error('Dữ liệu không hợp lệ'); }
        if (!Array.isArray(rows)) throw new Error('Dữ liệu không hợp lệ');
        const seen = new Set();
        const out = [];
        for (const r of rows) {
            const key = String((r && r.key) || '').trim().toLowerCase();
            const label = String((r && r.label) || '').trim();
            if (!key && !label) continue;            // bỏ dòng rỗng hoàn toàn
            if (!key || !label) throw new Error('Mỗi loại ảnh phải có cả mã (key) và nhãn');
            if (!/^[a-z0-9_]+$/.test(key)) throw new Error(`Key không hợp lệ (chỉ a-z, 0-9, _): ${key}`);
            if (seen.has(key)) throw new Error(`Key trùng: ${key}`);
            seen.add(key);
            // 2D — áp dụng theo loại điểm bán (both|btnet|vnpost); lạ → both.
            out.push({ key, label, required: !!(r && r.required), applies_to: normalizeAppliesTo(r && r.applies_to) });
        }
        const Setting = req.db.getModel('res.setting', { user: req.user });
        // Ghi đè giá trị sống (KHÔNG write_only) → base Model tự ghi sys_log (audit).
        await Setting.write({
            id: 'route.display_photo_types', _value: JSON.stringify(out),
            category: 'route', module: 'route', datatype: 'json', name: 'Loại ảnh trưng bày cần chụp',
        });
        res.redirect(req.baseUrl + '/settings/display-photos?saved=1');
    } catch (error) {
        next(error);
    }
};

/**
 * Màn admin "Phân khúc KH" — gom nhóm thực (sale_customer_group) vào 4 rổ N1–N4 cho App Đi tuyến.
 * Lưu res.setting 'bt.saleman.segments'; bt.saleman.customer_groups/customers đọc. "Khác" tự suy.
 */
ctrl.customer_segments = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const { BUCKET_KEYS, parseSegmentsFull } = require('../btnet/lib/segments');
        const Setting = req.db.getModel('res.setting', { user: req.user });
        const full = parseSegmentsFull(await Setting.readStr('bt.saleman.segments'));
        const Group = req.db.getModel('sale.customer.group', { user: req.user });
        const groups = await Group.search([], { fields: ['id', 'code', 'name'], orderBy: 'code ASC', limit: 100000 });
        // map mã nhóm → rổ đã gán + nhóm mặc định (ref cấu hình có thể là mã HOẶC id).
        const codeBucket = {};
        const codeDefault = {};
        const warnBuckets = []; // rổ >1 nhóm mà chưa có mặc định hợp lệ → tạo KH theo rổ đó sẽ báo lỗi
        for (const k of BUCKET_KEYS) {
            const b = full[k];
            const refset = new Set(b.groups.map(String));
            for (const g of groups) {
                if (refset.has(String(g.code)) || refset.has(String(g.id))) {
                    codeBucket[g.code] = k;
                    if (b.default != null && (String(b.default) === String(g.code) || String(b.default) === String(g.id))) {
                        codeDefault[g.code] = true;
                    }
                }
            }
            if (b.groups.length > 1 && !(b.default && b.groups.includes(b.default))) warnBuckets.push(k);
        }
        res.render('route:customer-segments', {
            buckets: BUCKET_KEYS, groups, codeBucket, codeDefault, warnBuckets,
            saved: req.query.saved === '1', prefix: req.baseUrl,
        });
    } catch (error) {
        next(error);
    }
};

ctrl.customer_segments_save = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const { BUCKET_KEYS } = require('../btnet/lib/segments');
        let data = {};
        try { data = JSON.parse(req.body.segments_json || '{}'); } catch (e) { throw new Error('Dữ liệu không hợp lệ'); }
        // Nhận cả 2 dạng từ view: mảng cũ hoặc {groups, default}. Lưu dạng mới CHỈ khi có default
        // (giữ tương thích ngược tối đa cho consumer khác đọc config).
        const out = {};
        for (const k of BUCKET_KEYS) {
            const v = data[k];
            const rawArr = Array.isArray(v) ? v : (v && Array.isArray(v.groups) ? v.groups : []);
            const arr = [...new Set(rawArr.map((s) => String(s).trim()).filter(Boolean))];
            const def = v && !Array.isArray(v) && v.default != null && String(v.default).trim() ? String(v.default).trim() : null;
            out[k] = def && arr.includes(def) ? { groups: arr, default: def } : arr;
        }
        const Setting = req.db.getModel('res.setting', { user: req.user });
        await Setting.write({
            id: 'bt.saleman.segments', _value: JSON.stringify(out),
            category: 'btnet', module: 'btnet', datatype: 'json', name: 'Phân khúc KH (N1–N4) cho App Đi tuyến',
        });
        res.redirect(req.baseUrl + '/settings/customer-segments?saved=1');
    } catch (error) {
        next(error);
    }
};

/**
 * #12A (15_FIX_8_12_GUIDE) — Màn admin "Thời gian viếng thăm": tối thiểu/tối đa (phút) + chế độ
 * khi chưa đủ tối thiểu lúc check-out (warn/block). Ghi vào res.setting → rt.visit.close áp dụng.
 */
ctrl.visit_time = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const S = req.db.getModel('res.setting', { user: req.user });
        res.render('route:visit-time', {
            min: parseInt(await S.readStr('route.min_minutes_at_point'), 10) || 0,
            max: parseInt(await S.readStr('route.max_minutes_at_point'), 10) || 0,
            enforce: (await S.readStr('route.min_visit_enforce')) || 'warn',
            saved: req.query.saved === '1',
            prefix: req.baseUrl,
        });
    } catch (error) {
        next(error);
    }
};

/** 65A — nhãn tiếng Việt cho catalog bước (khớp App VisitStep). */
const VISIT_STEP_LABELS = {
    checkin: 'Check-in (chụp ảnh đến điểm)',
    order: 'Lên đơn hàng',
    display_photo: 'Chụp ảnh trưng bày',
    stock_check: 'Kiểm tồn kho',
    note: 'Ghi chú',
    checkout: 'Check-out',
};

/**
 * 65A — Màn admin "Các bước viếng thăm": hiện/ẩn · bắt buộc · thứ tự cho MỌI khách hàng
 * (chưa phân theo loại KH). Đọc qua buildRules → luôn có visit_steps (chưa cấu hình thì dựng
 * từ required_steps hiện hành → hiển thị đúng trải nghiệm đang chạy). checkin/checkout khoá.
 */
ctrl.visit_steps = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const S = req.db.getModel('res.setting', { user: req.user });
        const raw = {};
        for (const id of ['route.visit_steps', 'route.required_steps']) {
            const v = await S.readStr(id);
            if (v !== null && v !== undefined) raw[id] = v;
        }
        const steps = buildRules(raw).visit_steps.map((x) => ({
            ...x, label: VISIT_STEP_LABELS[x.step] || x.step, locked: LOCKED_STEPS.includes(x.step),
        }));
        res.render('route:visit-steps', {
            steps, applies_to_options: APPLIES_TO, saved: req.query.saved === '1', err: req.query.err ? String(req.query.err) : '', prefix: req.baseUrl,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Lưu cấu hình bước: KHÔNG tin client — chuẩn hoá qua normalizeVisitSteps (ép checkin/checkout,
 * required ⇒ present, loại step lạ, checkout cuối). Ghi route.visit_steps + route.required_steps
 * DẪN XUẤT (App cũ + rt.visit.close vẫn đọc required_steps). Input hỏng → redirect kèm err,
 * KHÔNG ghi (tránh báo thành công giả).
 */
ctrl.visit_steps_save = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const steps = normalizeVisitSteps(parseJson(req.body.steps_json, null));
        if (!steps) {
            res.redirect(req.baseUrl + '/settings/visit-steps?err=' + encodeURIComponent('Dữ liệu bước không hợp lệ, chưa lưu'));
            return;
        }
        const S = req.db.getModel('res.setting', { user: req.user });
        // Ghi đè giá trị sống (KHÔNG write_only) → base Model tự ghi sys_log (audit).
        await S.write({
            id: 'route.visit_steps', _value: JSON.stringify(steps),
            category: 'route', module: 'route', datatype: 'json', name: 'Các bước viếng thăm (hiện/ẩn · bắt buộc · thứ tự)',
        });
        await S.write({
            id: 'route.required_steps', _value: JSON.stringify(requiredFromVisitSteps(steps)),
            category: 'route', module: 'route', datatype: 'json', name: 'Các bước viếng thăm bắt buộc',
        });
        res.redirect(req.baseUrl + '/settings/visit-steps?saved=1');
    } catch (error) {
        next(error);
    }
};

/** Lưu thời gian viếng thăm: validate số≥0 + min≤max, enforce∈{warn,block}, ghi đè 3 setting. */
ctrl.visit_time_save = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const min = Math.max(0, parseInt(req.body.min, 10) || 0);
        const max = Math.max(0, parseInt(req.body.max, 10) || 0);
        if (max && min > max) throw new Error('Thời gian tối thiểu không được lớn hơn tối đa');
        const enforce = req.body.enforce === 'block' ? 'block' : 'warn';
        const S = req.db.getModel('res.setting', { user: req.user });
        await S.write({ id: 'route.min_minutes_at_point', _value: String(min), category: 'route', module: 'route', datatype: 'number', name: 'Thời gian tối thiểu tại điểm (phút)' });
        await S.write({ id: 'route.max_minutes_at_point', _value: String(max), category: 'route', module: 'route', datatype: 'number', name: 'Thời gian tối đa tại điểm (phút)' });
        await S.write({ id: 'route.min_visit_enforce', _value: enforce, category: 'route', module: 'route', datatype: 'string', name: 'Khi chưa đủ thời gian tối thiểu lúc check-out' });
        res.redirect(req.baseUrl + '/settings/visit-time?saved=1');
    } catch (error) {
        next(error);
    }
};

/**
 * Màn cài đặt BÁN KÍNH CHECK-IN (1 giá trị chung toàn hệ thống). Để TRỐNG hoặc 0 = KHÔNG GIỚI HẠN.
 * Chưa cấu hình (chưa có row) → hiển thị mặc định 100m (đồng bộ buildRules).
 */
ctrl.checkin_radius = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const S = req.db.getModel('res.setting', { user: req.user });
        const raw = await S.readStr('route.checkin_radius_m');
        // raw null/undefined = chưa cấu hình → hiệu lực mặc định 100m (KHÔNG phải không giới hạn).
        const n = parseInt(raw, 10);
        const unlimited = raw === '' || (Number.isFinite(n) && n <= 0);
        res.render('route:checkin-radius', {
            radius: raw == null ? 100 : (unlimited ? '' : n),
            unlimited,
            saved: req.query.saved === '1',
            prefix: req.baseUrl,
        });
    } catch (error) {
        next(error);
    }
};

/** Lưu bán kính check-in: rỗng/0/âm → lưu '0' (không giới hạn); số > 0 → lưu đúng số. */
ctrl.checkin_radius_save = async function (req, res, next) {
    try {
        req.required(auth.MANAGE);
        const raw = String(req.body.radius == null ? '' : req.body.radius).trim();
        const n = parseInt(raw, 10);
        // Rỗng hoặc ≤ 0 → không giới hạn (lưu '0' để buildRules/normRadius hiểu là unlimited).
        const value = (raw === '' || Number.isNaN(n) || n <= 0) ? '0' : String(n);
        const S = req.db.getModel('res.setting', { user: req.user });
        await S.write({ id: 'route.checkin_radius_m', _value: value, category: 'route', module: 'route', datatype: 'number', name: 'Bán kính check-in cho phép (m)' });
        res.redirect(req.baseUrl + '/settings/checkin-radius?saved=1');
    } catch (error) {
        next(error);
    }
};

module.exports = ctrl;

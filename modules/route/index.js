// redeploy marker: 2026-06-15 — buộc rebuild để nạp fix save_step JSONB (toJsonObject/toJsonArray)
const core = require('template-core'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;
const multer = require('multer');
const passport = require('passport');

const p = require('./auth');
const { DEFAULT_SETTINGS } = require('./lib/settings');
const { MAX_BYTES } = require('./lib/upload');

/**
 * Module "Quản lý đi tuyến" (DMS — đi tuyến).
 *
 * - id: route · prefix web: /admin/route · namespace model: rt.*
 * - Khuôn mẫu: modules/btnet/ (index.js, auth.js, models/, views/).
 * - models[] được nạp bởi core/module.js (require modules/route/models/<name>).
 *   rt.tombstone (nhật ký xoá) + rt.mobile (service không bảng) phục vụ sync (E-BE-3).
 */
const root = {
    id: 'route',
    prefix: '/admin/route',
    name: 'Quản lý đi tuyến',
    permissions: p,
    startpage: 'rt-route',
    router: core.Router(),
    models: [
        'rt.route',
        'rt.route.line',
        'rt.route.assignment',
        'rt.visit',
        'rt.visit.step',
        'rt.attendance',
        'rt.track',
        'rt.offroute',
        'rt.customer.draft',
        'rt.customer.ext',
        'rt.customer.saleman',
        'rt.vnpost.stock',
        'rt.vnpost.stock.sync.log',
        'rt.survey',
        'rt.survey.answer',
        'rt.alert',
        'rt.tombstone',
        'rt.mobile',
        'rt.report',
        'rt.shift',
        'rt.timesheet',
        'rt.dashboard',
    ],
};

const VNPOST_STOCK_JOBS = [
    { name: 'Đồng bộ tồn kho VNPOST (incremental)', task: 'route/tasks/vnpost-stock-sync.js incremental', cron: '30 6 * * *' },
    { name: 'Đồng bộ tồn kho VNPOST (full)', task: 'route/tasks/vnpost-stock-sync.js full', cron: '0 5 * * 0' },
];
root.VNPOST_STOCK_JOBS = VNPOST_STOCK_JOBS;

/**
 * Quy tắc đi tuyến (T-BE-2.6) — đăng ký vào res.setting (category 'route').
 * Default định nghĩa ở lib/settings.js; đọc qua read_to_object('route') / readInt / readBool.
 */
root.install = async function (db) {
    const Setting = db.getModel('res.setting');
    for (const s of DEFAULT_SETTINGS) {
        await Setting.write(
            { id: s.id, name: s.name, description: '', category: 'route', module: 'route', datatype: s.datatype, _value: s._value },
            { write_only: true }
        );
    }
    // C3 — 2 job đồng bộ tồn kho VNPOST (btcom26) vào sys.schedule (runner modules/system/schedule.js).
    // Idempotent theo tên; cron theo giờ máy chủ (Asia/Ho_Chi_Minh): incremental 06:30 hằng ngày, full CN 05:00.
    try {
        const Schedule = db.getModel('sys.schedule');
        for (const j of VNPOST_STOCK_JOBS) {
            const existing = await Schedule.first([['name', '=', j.name]]);
            if (!existing) {
                await Schedule.write({ name: j.name, task: j.task, repeat: true, cron_string: j.cron, start_date: new Date(), status: Schedule.status.READY.id });
            }
        }
    } catch (e) {
        db.app.logger.warn({ err: e.message, module: 'route' }, 'seed sys.schedule tồn kho VNPOST thất bại');
    }
};

root.init = function (app) {
    root.install(app.db);
    // E-BE-6.1 — worker Bull phân tích track nền → sinh rt.alert. Bỏ qua nếu chưa có Redis/queue.
    try {
        const q = typeof app.db.queue === 'function' ? app.db.queue('route:track') : null;
        if (q && typeof q.process === 'function') {
            q.process(async (job) => {
                const Track = app.db.getModel('rt.track');
                return Track.analyze({ saleman: job.data && job.data.saleman });
            });
        }
    } catch (e) {
        app.logger.warn({ err: e.message, module: 'route' }, 'route:track worker not started');
    }
};

const nav = new NavigationBuilder();
const rt = new RouteBuilder(root.prefix);

root.build_menu = function (req) {
    return nav.build_pages(nav.pages, req);
};

/**
 * §7 — Upload ảnh hiện trường (multipart). Đăng ký TRƯỚC middleware auth-session vì App
 * dùng JWT Bearer (không phải session web). Path đầy đủ: POST /admin/route/mobile/upload
 * (lệch path contract gốc — đã cập nhật 01_API_CONTRACT §7). Yêu cầu module `api` (đăng ký
 * JwtStrategy) đã được nạp. Logic nén/lưu ảnh nằm ở rt.mobile.upload.
 */
const uploadMw = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES } });
root.router.post(
    '/mobile/upload',
    passport.authenticate('jwt', { session: false }),
    function (req, res, next) {
        uploadMw.single('file')(req, res, function (err) {
            if (err) {
                const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Ảnh vượt quá 5MB' : err.message;
                return res.json({ ok: false, message: msg });
            }
            next();
        });
    },
    async function (req, res) {
        try {
            const Mobile = req.db.getModel('rt.mobile', { user: req.user });
            const r = await Mobile.upload(req.file, { context: req.body.context, ref: req.body.ref });
            const url = `${req.protocol}://${req.get('host')}/${r.file_id}`;
            res.json({ ok: true, message: 'Thành công!', result: Object.assign({ url }, r) });
        } catch (e) {
            res.json({ ok: false, message: e.message });
        }
    }
);

root.router.use(core.auth.authenticated);
root.router.use(function (req, res, next) {
    res.locals.moduleNavigations = root.build_menu(req);
    res.locals.moduleName = root.name;
    next();
});

function get(opts) {
    return function (req, res, next) {
        try {
            req.required(...opts.auth);
            const view = opts.folder === '.' ? opts.file : `${opts.folder}/${opts.file}`;
            res.render(`route:${view}`, Object.assign({}, req.params, {
                is_manager: req.allowTo(p.MANAGE),
            }));
        } catch (error) {
            next(error);
        }
    };
}

const controller = require('./controller');
const xlsxUpload = multer({ dest: '/tmp/route-xlsx' });

rt.get('rt-dashboard', '/dashboard', controller.dashboard);
rt.get('rt-route', '/', controller.route_list);
rt.get('rt-points', '/points', controller.points);
rt.get('rt-points-vnpost', '/points/vnpost', controller.points_vnpost);     // C2 — lối vào VNPOST (cùng view)
rt.get('rt-points-template', '/points/template', controller.points_template); // C2 — tải mẫu import theo loại
rt.get('rt-line', '/lines', get({ folder: '.', file: 'route-line', auth: [p.VIEW] }));
rt.get('rt-assignment', '/assignments', get({ folder: '.', file: 'assignment', auth: [p.VIEW] }));
rt.get('rt-attendance', '/attendance', get({ folder: '.', file: 'attendance', auth: [p.VIEW] }));
rt.get('rt-checkin', '/checkins', get({ folder: '.', file: 'checkin-list', auth: [p.VIEW] }));
rt.get('rt-timesheet', '/timesheet', get({ folder: '.', file: 'timesheet', auth: [p.VIEW] }));
rt.get('rt-timesheet-export', '/timesheet/export', controller.timesheet_export);
rt.get('rt-audit', '/audit', controller.audit);
rt.get('rt-approvals', '/approvals', get({ folder: '.', file: 'approvals', auth: [p.APPROVE] }));
rt.get('rt-monitor', '/monitor', controller.monitor);
rt.get('rt-heatmap', '/heatmap', controller.heatmap);
rt.get('rt-reports', '/reports', get({ folder: '.', file: 'reports', auth: [p.VIEW] }));
rt.get('rt-report-export', '/reports/export', controller.export_report);
rt.get('rt-report-visit-detail-export', '/reports/visit-detail/export', controller.export_visit_detail);
rt.get('rt-report-vnpost-stock', '/reports/vnpost-stock-check', get({ folder: '.', file: 'report-vnpost-stock', auth: [p.VIEW] })); // C3 5B
rt.get('rt-report-vnpost-stock-export', '/reports/vnpost-stock-check/export', controller.export_vnpost_stock_check);
rt.get('rt-line-export', '/lines/export', controller.export_lines);
// Guide 23 — Xuất Excel lịch sử thêm/bớt KH của tuyến (tab Lịch sử KH panel tuyến).
rt.get('rt-route-history-export', '/routes/history/export', controller.export_route_history);
rt.post('rt-line-import', '/lines/import', [xlsxUpload.single('file'), controller.import_lines]);
// Import backup DMS (điểm bán) từ .xlsx — tạo điểm bán mới, trùng Mã KH thì bỏ qua.
rt.post('rt-points-import', '/points/import', [xlsxUpload.single('file'), controller.import_points]);
// C1 — Quản lý điểm bán theo Sale (hợp 3 nguồn) + import gán + tải mẫu
rt.get('rt-points-by-sale', '/points/by-sale', controller.points_by_sale);
rt.get('rt-points-by-sale-template', '/points/by-sale/template', controller.customer_saleman_template);
rt.post('rt-points-by-sale-import', '/points/by-sale/import', [xlsxUpload.single('file'), controller.import_customer_saleman]);
rt.get('rt-point-photos-export', '/points/photos/export', controller.export_point_photos);
// Import TUYẾN từ .xlsx (dry-run xem trước → xác nhận) + tải mẫu — màn Quản lý tuyến.
rt.post('rt-route-import', '/routes/import', [xlsxUpload.single('file'), controller.import_routes]);
rt.get('rt-route-template', '/routes/template', controller.route_template);
// B4 (13_DISPLAY_PHOTOS_GUIDE) — màn admin cấu hình "Loại ảnh viếng thăm" (route.display_photo_types).
rt.get('rt-display-photos', '/settings/display-photos', controller.display_photos);
rt.post('rt-display-photos-save', '/settings/display-photos', controller.display_photos_save);
// #12A (15_FIX_8_12_GUIDE) — màn admin "Thời gian viếng thăm" (min/max phút + chế độ ép check-out).
rt.get('rt-visit-time', '/settings/visit-time', controller.visit_time);
rt.post('rt-visit-time-save', '/settings/visit-time', controller.visit_time_save);
// 65A — cấu hình bước viếng thăm chung (hiện/ẩn · bắt buộc · thứ tự)
rt.get('rt-vnpost-stock', '/settings/vnpost-stock', controller.vnpost_stock_page); // C3 4A
rt.get('rt-visit-steps', '/settings/visit-steps', controller.visit_steps);
rt.post('rt-visit-steps-save', '/settings/visit-steps', controller.visit_steps_save);
// Màn admin "Bán kính check-in" — 1 giá trị chung; để trống/0 = không giới hạn (route.checkin_radius_m).
rt.get('rt-checkin-radius', '/settings/checkin-radius', controller.checkin_radius);
rt.post('rt-checkin-radius-save', '/settings/checkin-radius', controller.checkin_radius_save);
// Màn admin "Phân khúc KH" — gom nhóm thực vào 4 rổ N1–N4 (App hiện 5 chip N1–N4 + Khác).
rt.get('rt-customer-segments', '/settings/customer-segments', controller.customer_segments);
rt.post('rt-customer-segments-save', '/settings/customer-segments', controller.customer_segments_save);
// Màn "Rà soát toạ độ điểm bán" — rà + dọn toạ độ dùng chung qua web (user không có quyền SQL prod).
rt.get('rt-coords-audit', '/settings/coords-audit', controller.coords_audit_page);
rt.get('rt-coords-audit-export', '/settings/coords-audit/export', controller.export_coords_audit);
rt.get('rt-coords-todo-export', '/settings/coords-audit/todo-export', controller.export_coords_todo);
rt.build(root.router);

nav.register([
    { parent: 'root', id: 'rt-dashboard', url: 'rt-dashboard', text: 'Dashboard', p: p.VIEW },
    // "Cài đặt" = nhóm dropdown gom Tuyến/Điểm bán/Phân công (cha đăng ký TRƯỚC con).
    { parent: 'root', id: 'rt-settings-group', url: '#', text: 'Cài đặt', p: p.VIEW },
    { parent: 'rt-settings-group', id: 'rt-route', url: 'rt-route', text: 'Tuyến viếng thăm', p: p.VIEW },
    { parent: 'rt-settings-group', id: 'rt-points', url: 'rt-points', text: 'Quản lý điểm bán', p: p.VIEW },
    { parent: 'rt-settings-group', id: 'rt-points-vnpost', url: 'rt-points-vnpost', text: 'Quản lý điểm bán VNPOST', p: p.VIEW },
    { parent: 'rt-settings-group', id: 'rt-points-by-sale', url: 'rt-points-by-sale', text: 'Quản lý điểm bán theo Sale', p: p.VIEW },
    { parent: 'rt-settings-group', id: 'rt-vnpost-stock', url: 'rt-vnpost-stock', text: 'Đồng bộ tồn kho VNPOST', p: p.MANAGE },
    { parent: 'rt-settings-group', id: 'rt-line', url: 'rt-line', text: 'Điểm bán trong tuyến', p: p.VIEW },
    { parent: 'rt-settings-group', id: 'rt-assignment', url: 'rt-assignment', text: 'Phân công nhân sự', p: p.VIEW },
    { parent: 'rt-settings-group', id: 'rt-display-photos', url: 'rt-display-photos', text: 'Loại ảnh viếng thăm', p: p.MANAGE },
    { parent: 'rt-settings-group', id: 'rt-visit-time', url: 'rt-visit-time', text: 'Thời gian viếng thăm', p: p.MANAGE },
    { parent: 'rt-settings-group', id: 'rt-visit-steps', url: 'rt-visit-steps', text: 'Các bước viếng thăm', p: p.MANAGE },
    { parent: 'rt-settings-group', id: 'rt-checkin-radius', url: 'rt-checkin-radius', text: 'Bán kính check-in', p: p.MANAGE },
    { parent: 'rt-settings-group', id: 'rt-customer-segments', url: 'rt-customer-segments', text: 'Phân khúc khách hàng', p: p.MANAGE },
    { parent: 'rt-settings-group', id: 'rt-coords-audit', url: 'rt-coords-audit', text: 'Rà soát toạ độ điểm bán', p: p.MANAGE },
    // "Theo dõi" = nhóm dropdown gom vận hành/giám sát (cha đăng ký TRƯỚC con).
    { parent: 'root', id: 'rt-watch-group', url: '#', text: 'Theo dõi', p: p.VIEW },
    { parent: 'rt-watch-group', id: 'rt-attendance', url: 'rt-attendance', text: 'Chấm công', p: p.VIEW },
    { parent: 'rt-watch-group', id: 'rt-checkin', url: 'rt-checkin', text: 'Check-in điểm bán', p: p.VIEW },
    { parent: 'rt-watch-group', id: 'rt-audit', url: 'rt-audit', text: 'Lịch sử thay đổi', p: p.VIEW },
    { parent: 'rt-watch-group', id: 'rt-approvals', url: 'rt-approvals', text: 'Phê duyệt', p: p.APPROVE },
    { parent: 'rt-watch-group', id: 'rt-monitor', url: 'rt-monitor', text: 'Giám sát real-time', p: p.MONITOR },
    { parent: 'rt-watch-group', id: 'rt-heatmap', url: 'rt-heatmap', text: 'Heatmap viếng thăm', p: p.MONITOR },
    // "Báo cáo" = nhóm dropdown (url '#' → chỉ mở submenu, không điều hướng).
    // Cha PHẢI đăng ký trước con để build_pages (nav.js) gắn được addAsChild.
    { parent: 'root', id: 'rt-report-group', url: '#', text: 'Báo cáo', p: p.VIEW },
    { parent: 'rt-report-group', id: 'rt-reports', url: 'rt-reports', text: 'Báo cáo viếng thăm', p: p.VIEW },
    { parent: 'rt-report-group', id: 'rt-timesheet', url: 'rt-timesheet', text: 'Báo cáo chấm công', p: p.VIEW },
    { parent: 'rt-report-group', id: 'rt-report-vnpost-stock', url: 'rt-report-vnpost-stock', text: 'Báo cáo kiểm tồn VNPOST', p: p.VIEW },
]);

module.exports = root;

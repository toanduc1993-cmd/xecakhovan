const core = require('template-core'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
const { DEFAULT_SETTINGS } = require('./lib/settings');

/**
 * Seed danh mục loại KPI mẫu (§7 thiết kế) — kind SALESMAN, nguồn manual,
 * grade_scale để NULL (thang chuẩn nằm ở setting kpi.overall_grade_scale,
 * không gắn cứng vào definition). Idempotent theo `code`.
 */
const SEED_DEFINITIONS = [
    { code: 'REVENUE_TOTAL', name: 'Doanh thu', kind: 'SALESMAN', kpi_group: 'Doanh thu', object: 'revenue', agg: 'sum', unit: 'VNĐ', source: 'manual', eval_method: 'BOTH' },
    { code: 'CUST_REPEAT', name: 'Số khách hàng mua lại', kind: 'SALESMAN', kpi_group: 'Khách hàng', object: 'member', agg: 'count', unit: 'thành viên', source: 'manual', eval_method: 'BOTH' },
    { code: 'COMBO_KEY', name: 'Số combo trọng điểm', kind: 'SALESMAN', kpi_group: 'Sản phẩm', object: 'combo', agg: 'count', unit: 'combo', source: 'manual', eval_method: 'BOTH' },
];

/**
 * Module "Chỉ tiêu & KPI" (docs/kpi-module-design.md).
 *
 * - id: kpi · prefix web: /admin/kpi · namespace model: kpi.*
 * - Hoàn toàn độc lập với modules/btnet, modules/route (ràng buộc §0 thiết kế).
 * - Khuôn mẫu: modules/route/ (index.js, auth.js, models/, views/).
 * - startpage 'kpi-catalog' (màn ① Danh mục loại KPI) đăng ký ở bước 7 —
 *   trước đó url() trả về '#' nên menu cấp app vẫn hiện mà không vỡ điều hướng.
 * - models[] được nạp bởi core/module.js. Thứ tự QUAN TRỌNG: definition trước
 *   assignment, assignment trước condition/actual — db.register khởi tạo tức
 *   thời, relationship chỉ resolve được khi model tham chiếu đã đăng ký.
 */
const root = {
    id: 'kpi',
    prefix: '/admin/kpi',
    name: 'Chỉ tiêu & KPI',
    permissions: p,
    startpage: 'kpi-catalog',
    router: core.Router(),
    models: [
        'kpi.definition',
        'kpi.assignment',
        'kpi.condition',
        'kpi.actual',
        // Chỉ tiêu các kênh (chủ hàng) — target trước detail (relationship resolve theo thứ tự đăng ký).
        'kpi.channel.target',
        'kpi.channel.target.detail',
    ],
};

/**
 * §7 + §8 — seed settings (write_only: đã có thì giữ nguyên) + danh mục KPI mẫu
 * (idempotent theo code). Chạy mỗi lần boot (init) và qua `node scripts/setup.js install`.
 */
root.install = async function (db) {
    const Setting = db.getModel('res.setting');
    for (const s of DEFAULT_SETTINGS) {
        await Setting.write(
            { id: s.id, name: s.name, description: '', category: 'kpi', module: 'kpi', datatype: s.datatype, _value: s._value },
            { write_only: true }
        );
    }
    const Definition = db.getModel('kpi.definition');
    for (const d of SEED_DEFINITIONS) {
        const existing = await Definition.first([['code', '=', d.code]], { fields: ['id'] });
        if (!existing) {
            try {
                await Definition.write(Object.assign({}, d));
            } catch (e) {
                // 23505 = unique_violation: tien trinh khac (init boot song song)
                // vua seed xong code nay -> idempotent, bo qua.
                if (e.code !== '23505') {
                    throw e;
                }
            }
        }
    }
};

root.init = function (app) {
    root.install(app.db).catch((e) => {
        // Không chặn app boot khi DB chưa migrate bảng kpi_* (chạy lại qua setup install).
        app.logger.warn({ err: e.message, module: 'kpi' }, 'kpi install failed');
    });
};

const nav = new NavigationBuilder();
const rt = new RouteBuilder(root.prefix);

root.build_menu = function (req) {
    return nav.build_pages(nav.pages, req);
};

root.router.use(core.auth.authenticated);
root.router.use(function (req, res, next) {
    res.locals.moduleNavigations = root.build_menu(req);
    res.locals.moduleName = root.name;
    next();
});

/** Render màn tĩnh — view `kpi:<file>`, truyền is_manager cho UI ẩn nút sửa (theo khuôn route). */
function get(opts) {
    return function (req, res, next) {
        try {
            req.required(...opts.auth);
            res.render(`kpi:${opts.file}`, Object.assign({}, req.params, {
                is_manager: req.allowTo(p.MANAGE),
            }));
        } catch (error) {
            next(error);
        }
    };
}

const controller = require('./controller');

// 5 màn §6 (①–⑤) + endpoint dữ liệu. kpi_view xem; thao tác sửa chặn ở
// model permissions (kpi_manage) + controller (MANAGE cho khoá kỳ).
rt.get('kpi-catalog', '/catalog', get({ file: 'catalog', auth: [p.VIEW] }));
rt.get('kpi-assign', '/assign', get({ file: 'assign', auth: [p.VIEW] }));
rt.get('kpi-overview', '/overview', get({ file: 'overview', auth: [p.VIEW] }));
rt.get('kpi-actual', '/actual', get({ file: 'actual', auth: [p.VIEW] }));
rt.get('kpi-results', '/results', get({ file: 'results', auth: [p.VIEW] }));
// Chỉ tiêu các kênh (chủ hàng) — màn quản lý cấu hình chỉ tiêu theo kênh.
rt.get('kpi-channel-target', '/channel-target', get({ file: 'channel-target', auth: [p.VIEW] }));
// Tiến độ thực đạt 1 chỉ tiêu kênh (drill-down theo ?id=) — nguồn mv_sale_gt_report scope owner.
rt.get('kpi-channel-target-progress', '/channel-target/progress', get({ file: 'channel-target-progress', auth: [p.VIEW] }));
rt.post('kpi-formula-test', '/formula/test', controller.formula_test);
rt.post('kpi-actual-data', '/actual/data', controller.actual_data);
rt.post('kpi-actual-preview', '/actual/preview', controller.actual_preview);
rt.post('kpi-actual-lock', '/actual/lock', controller.actual_lock);
rt.post('kpi-results-data', '/results/data', controller.results_data);
rt.post('kpi-results-scorecard', '/results/scorecard', controller.results_scorecard);
rt.get('kpi-results-export', '/results/export', controller.results_export);
rt.get('kpi-overview-export', '/overview/export', controller.overview_export);
rt.build(root.router);

nav.register([
    // Nhóm "KPI Nhân viên kinh doanh" — cha PHẢI đăng ký trước con (addAsChild).
    { parent: 'root', id: 'kpi-salesman-group', url: '#', text: 'KPI Nhân viên kinh doanh', p: p.VIEW },
    { parent: 'kpi-salesman-group', id: 'kpi-catalog', url: 'kpi-catalog', text: 'Danh mục loại KPI', p: p.VIEW },
    { parent: 'kpi-salesman-group', id: 'kpi-assign', url: 'kpi-assign', text: 'Gán KPI cho NVKD', p: p.VIEW },
    { parent: 'kpi-salesman-group', id: 'kpi-overview', url: 'kpi-overview', text: 'Tổng hợp KPI đã gán', p: p.VIEW },
    { parent: 'kpi-salesman-group', id: 'kpi-actual', url: 'kpi-actual', text: 'Nhập thực đạt', p: p.VIEW },
    { parent: 'kpi-salesman-group', id: 'kpi-results', url: 'kpi-results', text: 'Kết quả KPI', p: p.VIEW },
    // Nhóm "Chỉ tiêu các kênh" — cha trước con (addAsChild).
    { parent: 'root', id: 'kpi-channel-group', url: '#', text: 'Chỉ tiêu các kênh', p: p.VIEW },
    { parent: 'kpi-channel-group', id: 'kpi-channel-target', url: 'kpi-channel-target', text: 'Cài chỉ tiêu theo kênh', p: p.VIEW },
]);

module.exports = root;

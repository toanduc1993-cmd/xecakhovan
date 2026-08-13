const core = require('template-core'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
const { DEFAULT_SETTINGS } = require('./lib/settings');

/**
 * Seed danh mục loại KPI mẫu (§7 thiết kế) — kind SALESMAN, nguồn mặc định manual.
 * Sau khi rút gọn KPI NVKD: đánh giá chỉ còn % đạt (không thang xếp loại).
 * Idempotent theo `code`.
 */
const SEED_DEFINITIONS = [
    { code: 'CUST_REPEAT', name: 'Số lượng khách hàng mua lại', kind: 'SALESMAN', kpi_group: 'Khách hàng', object: 'member', agg: 'distinct', unit: 'khách hàng', source: 'auto' },
    { code: 'COMBO_KEY', name: 'Số lượng Combo trọng điểm', kind: 'SALESMAN', kpi_group: 'Sản phẩm', object: 'combo', agg: 'sum', unit: 'combo', source: 'auto' },
    // Bốn rổ trong MỘT bảng, nhưng Combo/Bậc thang và G20/Phân phối là HAI chiều phân loại khác
    // nhau của "Báo cáo đối soát KPI BTNet". Dùng key trong CÙNG một chiều thì đúng (đa số bản
    // gán thực tế chỉ đặt Combo + Bậc thang); TRỘN hai chiều mới cộng trùng tiền — màn Gán cảnh
    // báo đúng lúc đó. Không đổi tên loại KPI vì tên này hiện trên báo cáo, mẫu in và App.
    { code: 'REVENUE_COLLECTED', name: 'Doanh số', kind: 'SALESMAN', kpi_group: 'Doanh thu', object: 'revenue_collected', agg: 'sum', unit: 'VNĐ', source: 'auto' },
    // Hai cặp nhóm LOẠI TRỪ của báo cáo đối soát. Mỗi cặp chia trọn số tiền thu nên tổng hai cặp
    // bằng nhau — gán riêng từng cặp, KHÔNG cộng chéo. Thực thu đã trừ phiếu trả hàng.
    { code: 'REVENUE_PAIR1', name: 'Doanh số Combo / Bậc thang', kind: 'SALESMAN', kpi_group: 'Doanh thu', object: 'revenue_pair1', agg: 'sum', filter_scope: 'Thực thu theo cặp Combo / Bậc thang', unit: 'VNĐ', source: 'auto' },
    { code: 'REVENUE_PAIR2', name: 'Doanh số G20 / Phân phối', kind: 'SALESMAN', kpi_group: 'Doanh thu', object: 'revenue_pair2', agg: 'sum', filter_scope: 'Thực thu theo cặp G20 / Phân phối', unit: 'VNĐ', source: 'auto' },
    { code: 'CUST_NEW_QUALIFIED', name: 'Khách hàng mới', kind: 'SALESMAN', kpi_group: 'Khách hàng', object: 'member', agg: 'count', unit: 'khách hàng', source: 'manual' },
    { code: 'CHANNEL_REVENUE', name: 'Doanh số kênh (giám đốc)', kind: 'SALESMAN', kpi_group: 'Doanh thu', object: 'channel_revenue', agg: 'sum', unit: 'VNĐ', source: 'auto' },
    // ── KPI theo kênh/nhóm (đợt 2026-07). Doanh số VNPOST nhập tay là THIẾT KẾ (chốt user);
    //    các loại còn lại nguồn auto — hàm tính trong lib/auto_metrics.js (tra theo code).
    { code: 'VNPOST_REVENUE', name: 'Doanh số VNPOST', kind: 'SALESMAN', kpi_group: 'Kênh VNPOST', object: 'revenue', agg: 'sum', unit: 'VNĐ', source: 'manual' },
    { code: 'VNPOST_MEMBER_NEW', name: 'Phát triển thành viên BTNET (VNPOST)', kind: 'SALESMAN', kpi_group: 'Kênh VNPOST', object: 'member', agg: 'distinct', filter_scope: 'KH mã VNP · lần đầu có đơn xuất kho + thu đủ (chốt +5 ngày sau kỳ, mọi mặt hàng)', unit: 'khách hàng', source: 'auto' },
    { code: 'RUOU_NUOC_REVENUE', name: 'Doanh số Rượu - Nước', kind: 'SALESMAN', kpi_group: 'Kênh Rượu - Nước', object: 'revenue_category', agg: 'sum', filter_scope: 'Thực thu theo danh mục SP chọn', unit: 'VNĐ', source: 'auto' },
    { code: 'RUOU_COVERAGE', name: 'Độ phủ điểm bán Rượu', kind: 'SALESMAN', kpi_group: 'Kênh Rượu - Nước', object: 'coverage', agg: 'distinct', filter_scope: 'Thành viên cũ · đơn xuất kho + thu đủ (chốt +5 ngày sau kỳ) · đủ SL tối thiểu TRONG 1 ĐƠN ở ≥1 mã SP', unit: 'điểm bán', source: 'auto' },
    { code: 'NHOM3_REVENUE', name: 'Doanh số Nhóm 3', kind: 'SALESMAN', kpi_group: 'Nhóm 3', object: 'revenue_exclude', agg: 'sum', filter_scope: 'Thực thu phần còn lại (loại trừ danh mục SP)', unit: 'VNĐ', source: 'auto' },
    { code: 'NHOM3_CUST_REPEAT', name: 'Thành viên mua lại (Nhóm 3)', kind: 'SALESMAN', kpi_group: 'Nhóm 3', object: 'member', agg: 'distinct', filter_scope: 'Thành viên cũ · đơn ĐẦU TIÊN của kỳ đã xuất kho + thu đủ (chốt +5 ngày sau kỳ)', unit: 'khách hàng', source: 'auto' },
    // ── Chỉ tiêu TOÀN KÊNH cho giám đốc (đợt 2026-07): MỘT loại KPI gồm 3 thành phần
    //    (theo danh mục SP / phần còn lại / VNPOST nhập tay), % TÁCH RIÊNG từng dòng.
    //    Không lọc NVKD — phạm vi theo Chủ hàng trên bản gán (trống = toàn hệ thống).
    //    % tính trên THỰC THU, kèm cột Doanh số sau CK tham khảo. Set chức vụ GĐKD khi gán.
    { code: 'GD_CHANNEL_REVENUE', name: 'Chỉ tiêu toàn kênh (GĐ)', kind: 'SALESMAN', kpi_group: 'Chỉ tiêu toàn kênh (GĐ)', object: 'gd_channel', agg: 'sum', filter_scope: 'Toàn kênh · danh mục SP / còn lại / VNPOST', unit: 'VNĐ', source: 'auto' },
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
 *   assignment, assignment trước actual — db.register khởi tạo tức thời,
 *   relationship chỉ resolve được khi model tham chiếu đã đăng ký.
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
        'kpi.actual',
        // Chỉ tiêu các kênh (chủ hàng) — target trước detail (relationship resolve theo thứ tự đăng ký).
        'kpi.channel.target',
        'kpi.channel.target.detail',
        // Chức vụ (role) theo người: GĐKD/GSBH/NVKD.
        'kpi.saleman.role',
    ],
};

/**
 * §7 + §8 — seed settings (write_only: đã có thì giữ nguyên) + danh mục KPI mẫu
 * (idempotent theo code). Chạy mỗi lần boot (init) và qua `node scripts/setup.js install`.
 */
async function seed_settings(db) {
    const Setting = db.getModel('res.setting');
    for (const s of DEFAULT_SETTINGS) {
        await Setting.write(
            { id: s.id, name: s.name, description: '', category: 'kpi', module: 'kpi', datatype: s.datatype, _value: s._value },
            { write_only: true }
        );
    }
}

async function seed_definitions(db) {
    const Definition = db.getModel('kpi.definition');
    for (const d of SEED_DEFINITIONS) {
        const existing = await Definition.first([['code', '=', d.code]], { fields: ['id', 'active'] });
        if (existing) {
            // Trùng code → cập nhật loại KPI hệ thống về đúng cấu hình seed (vd source='auto').
            const patch = Object.assign({ id: existing.id }, d);
            // Backfill active=NULL (seed cũ quên set → màn Gán lọc active=true bỏ sót, bug prod
            // 2026-07-27). CHỈ backfill NULL — active=false do admin chủ động tắt thì giữ nguyên.
            if (existing.active == null) {
                patch.active = true;
            }
            await Definition.write(patch);
        } else {
            try {
                // active=true tường minh — field không có default, thiếu là thành NULL.
                await Definition.write(Object.assign({ active: true }, d));
            } catch (e) {
                // 23505 = unique_violation: tien trinh khac (init boot song song)
                // vua seed xong code nay -> idempotent, bo qua.
                if (e.code !== '23505') {
                    throw e;
                }
            }
        }
    }
}

/**
 * Đăng ký NHÓM MẪU IN của module vào res_enum (category = PRINTABLE) — đúng nếp các module khác
 * (xem modules/sale/index.js). Nhóm này là dropdown "Nhóm" ở System Settings → Mẫu In: có nó thì
 * nghiệp vụ mới tự tạo/sửa mẫu in cho KPI được.
 *
 * Module KHÔNG seed sẵn bản ghi mẫu in: file .xlsx và bảng ánh xạ ô do người dùng upload/cấu hình
 * trên giao diện, mỗi môi trường một lần (file lưu ở assets/print-templates/, ngoài git).
 * File mẫu gợi ý + bảng ánh xạ JSON dán sẵn: xem docs/kpi-mau-in.md.
 */
async function seed_enums(db) {
    const Enum = db.getModel('res.enum');
    const enums = [
        { id: 'kpi.print.overview', name: 'Chỉ tiêu KPI', module: 'kpi', category: Enum.categories.PRINTABLE, evalue: 'kpi.overview', description: 'Mẫu in bảng chỉ tiêu KPI theo kỳ' },
        { id: 'kpi.print.results', name: 'Kết quả KPI', module: 'kpi', category: Enum.categories.PRINTABLE, evalue: 'kpi.results', description: 'Mẫu in kết quả KPI: chỉ tiêu + thực đạt + % hoàn thành' },
    ];
    for (const e of enums) {
        await Enum.write(e, { write_only: true });
    }
}

root.install = async function (db) {
    await seed_settings(db);
    await seed_definitions(db);
    await seed_enums(db);
};

root.init = function (app) {
    // QUAN TRỌNG: core/module.js gọi init() TRƯỚC khi register các model kpi.* của module
    // → ở init chỉ seed được settings (res.setting là core model, đã có). Danh mục KPI seed
    // ở hook loaded() (chạy sau khi mọi model đã register).
    seed_settings(app.db).catch((e) => {
        app.logger.warn({ err: e.message, module: 'kpi' }, 'kpi settings seed failed');
    });
};

const scheduler = require('./scheduler');

root.loaded = function (app) {
    // loaded() chạy SAU khi tất cả model (gồm kpi.definition) đã register → seed danh mục an toàn.
    seed_definitions(app.db).catch((e) => {
        app.logger.warn({ err: e.message, module: 'kpi' }, 'kpi definitions seed failed');
    });
    seed_enums(app.db).catch((e) => {
        app.logger.warn({ err: e.message, module: 'kpi' }, 'kpi printable enums seed failed');
    });
    // Job hằng đêm tính sẵn kết quả KPI + khoá kỳ qua mốc chốt (xem scheduler.js).
    try {
        scheduler.start(app.db);
    } catch (e) {
        app.logger.warn({ err: e.message, module: 'kpi' }, 'kpi scheduler start failed');
    }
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
rt.post('kpi-actual-data', '/actual/data', controller.actual_data);
rt.post('kpi-actual-preview', '/actual/preview', controller.actual_preview);
rt.post('kpi-actual-compute', '/actual/compute', controller.actual_compute);
rt.post('kpi-actual-manual', '/actual/manual-line', controller.actual_manual_line);
rt.post('kpi-actual-lock', '/actual/lock', controller.actual_lock);
rt.post('kpi-results-data', '/results/data', controller.results_data);
rt.post('kpi-results-members', '/results/members', controller.results_members);
rt.post('kpi-results-scorecard', '/results/scorecard', controller.results_scorecard);
rt.get('kpi-results-export', '/results/export', controller.results_export);
rt.get('kpi-results-members-export', '/results/members-export', controller.results_members_export);
rt.get('kpi-results-combined-export', '/results/combined-export', controller.results_combined_export);
rt.get('kpi-overview-export', '/overview/export', controller.overview_export);
rt.get('kpi-combined-export', '/overview/combined-export', controller.combined_export);
rt.post('kpi-exclude-codes-get', '/settings/exclude-codes/get', controller.exclude_codes_get);
rt.post('kpi-exclude-codes-set', '/settings/exclude-codes/set', controller.exclude_codes_set);
rt.post('kpi-channel-report-data', '/channel-report/data', controller.channel_report_data);
rt.get('kpi-channel-report-export', '/channel-report/export', controller.channel_report_export);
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

const core = require('template-core');
const NavigationBuilder = core.NavigationBuilder;
const RouteBuilder = core.RouteBuilder;

const p = require('./auth');
const providers = require('./providers');

const root = {
    id: 'loyalty',
    icon: 'fa fa-award',
    prefix: '/admin/loyalty',
    name: 'Loyalty',
    permissions: p,
    startpage: 'loyalty-startpage',
    router: core.Router(),
    nav: new NavigationBuilder(),
    models: [
        'loyalty.point.type',
        'loyalty.tier',
        'loyalty.program',
        'loyalty.program.condition',
        'loyalty.program.reward',
        'loyalty.member',
        'loyalty.member.tier',
        'loyalty.point.transaction',
        'loyalty.tier.history',
        'loyalty.kpi',
        'loyalty.point.monthly',
        'loyalty.tier.snapshot',
        'loyalty.tier.history.monthly',
        'loyalty.point.balance.monthly',
        'loyalty.member.points',
        'loyalty.point.adjustment',
        'loyalty.reward.item',
        'loyalty.reward.item.product',
        'loyalty.spend.policy',
        'loyalty.spend.policy.condition',
        'loyalty.spend.policy.limit',
        'loyalty.spend.policy.reward',
        'loyalty.redemption',
    ],
    providers,
};

root.install = async function (db) {
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    await Enum.write({
        id: 'loyalty.receivables.redeem',
        name: 'Đổi quà loyalty',
        module: 'loyalty',
        category: 'sale.receivables',
        evalue: 'LYTDQ001',
        description: 'Dòng chi khác bù trừ giá trị quà đổi điểm để tổng đơn = 0',
    }, { write_only: true });
    await Enum.write({
        id: 'loyalty.receivables.order_payment',
        name: 'Trừ điểm thanh toán',
        module: 'loyalty',
        category: 'sale.receivables',
        evalue: 'LYTTT001',
        description: 'Dòng chi khác (âm) giảm tổng đơn tương ứng số điểm khách trừ vào đơn',
    }, { write_only: true });
    const settings = [
        {
            id: 'loyalty.order_payment.statuses',
            name: 'Trạng thái đơn cho phép trừ điểm vào đơn',
            description: 'Danh sách sale.order.status (phân tách dấu phẩy) cho phép trừ điểm giảm thanh toán. Mặc định 20 (Đã xác nhận), 30 (Đã duyệt).',
            category: 'loyalty.order_payment',
            module: 'loyalty',
            datatype: 'string',
            _value: '20,30',
        },
        {
            id: 'loyalty.redemption.sale_price',
            name: 'Bảng giá dùng cho đơn đổi quà',
            description: 'ID sale.price dùng khi tạo đơn đổi quà. Bảng giá phải cho phép "SP ngoài bảng giá" và "Sửa giá". Trống = tự chọn bảng giá phù hợp của chủ hàng.',
            category: 'loyalty.redemption',
            module: 'loyalty',
            datatype: 'number',
            _value: '',
        },
        {
            id: 'loyalty.order_trigger.default_status',
            name: 'Trạng thái đơn hàng mặc định kích hoạt trigger order_created',
            description: 'Giá trị số của sale.order.status khi award điểm. 4=APPROVED, 5=ISSUED, 7=COMPLETED.',
            category: 'loyalty.order_trigger',
            module: 'loyalty',
            datatype: 'number',
            _value: '7',
        },
        {
            id: 'loyalty.maturity_days',
            name: 'Số ngày chờ điểm có hiệu lực (maturity)',
            description: 'Sau khi cộng điểm, điểm sẽ chờ N ngày mới khả dụng. 0 = có hiệu lực ngay. Có thể override per-program qua trigger_config.maturity_days.',
            category: 'loyalty.points',
            module: 'loyalty',
            datatype: 'number',
            _value: '0',
        },
        {
            id: 'loyalty.expires_days',
            name: 'Số ngày hết hạn điểm (mặc định)',
            description: 'Điểm sẽ hết hạn sau N ngày kể từ ngày cộng. 0 = không hết hạn. Có thể override per-program qua trigger_config.expires_days.',
            category: 'loyalty.points',
            module: 'loyalty',
            datatype: 'number',
            _value: '0',
        },
        {
            id: 'loyalty.scheduler.cron',
            name: 'Cron daily trigger (birthday, established_date)',
            description: 'Cron expression cho job quét sinh nhật / ngày thành lập hàng ngày.',
            category: 'loyalty.scheduler',
            module: 'loyalty',
            datatype: 'string',
            _value: '0 1 * * *',
        },
        {
            id: 'loyalty.inactive_clear_months',
            name: 'Số tháng không tích điểm sẽ clear điểm khả dụng',
            description: 'Nếu thành viên không phát sinh giao dịch tích điểm trong N tháng, toàn bộ điểm khả dụng sẽ bị xóa. 0 = tắt.',
            category: 'loyalty.points',
            module: 'loyalty',
            datatype: 'number',
            _value: '12',
        },
    ];
    for (const s of settings) {
        await Setting.write(s, { write_only: true });
    }
};

const worker = require('./worker');
const scheduler = require('./scheduler');

root.init = function (app) {
    worker.listen(app.db);
    scheduler.start(app.db);
};

const rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(async function (req, res, next) {
    res.locals.moduleNavigations = root.nav.build_pages(root.nav.pages, req);
    res.locals.moduleName = root.name;
    next();
});

const controller = require('./controller');
rt.get('loyalty-startpage', '/', controller.startpage);
rt.get('loyalty-import', '/members/import', controller.importView);
rt.post('loyalty-members-export', '/members/export', controller.exportMembers);
rt.post('loyalty-members-report-data', '/members/report/data', controller.membersReportData);
rt.post('loyalty-members-report-export', '/members/report/export', controller.membersReportExport);
rt.get('loyalty-get', '/:folder/:file', controller.generic);
rt.build(root.router);

root.nav.register([
    { parent: 'root', id: 'loyalty-programs', url: 'loyalty-get',
      params: { folder: 'programs', file: 'list' }, text: 'Chương trình', p: p.PROGRAM_MANAGE },
    { parent: 'root', id: 'loyalty-redeem',   url: 'loyalty-get',
      params: { folder: 'redeem', file: 'form' }, text: 'Đổi quà', p: p.REDEEM },
    { parent: 'root', id: 'loyalty-members',  url: 'loyalty-get',
      params: { folder: 'members',  file: 'list' }, text: 'Thành viên',  p: p.MEMBER_VIEW },
    { parent: 'root', id: 'loyalty-members-report', url: 'loyalty-get',
      params: { folder: 'members', file: 'report' }, text: 'BC điểm tích lũy', p: p.MEMBER_VIEW },
    { parent: 'root', id: 'loyalty-setting',  url: '#', text: 'Cài đặt', children: [
        { text: 'Loại điểm',       id: 'loyalty-point-types', url: 'loyalty-get',
          params: { folder: 'point_types', file: 'list' }, p: p.POINT_TYPE },
        { text: 'Hạng thành viên', id: 'loyalty-tiers',       url: 'loyalty-get',
          params: { folder: 'tiers',       file: 'list' }, p: p.TIER_MANAGE },
        { text: 'Bảng quy đổi quà', id: 'loyalty-rewards',    url: 'loyalty-get',
          params: { folder: 'rewards',     file: 'list' }, p: p.REWARD_MANAGE },
        { text: 'Chính sách tiêu điểm', id: 'loyalty-spend-policies', url: 'loyalty-get',
          params: { folder: 'spend_policies', file: 'list' }, p: p.SPEND_POLICY },
    ] },
    { parent: 'root', id: 'loyalty-helps', url: 'common-docs',
      params: { folder: 'loyalty', file: 'readme' }, text: 'Help', p: p.VIEW },
]);

module.exports = root;

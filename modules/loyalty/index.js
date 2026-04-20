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
    ],
    providers,
};

root.install = async function (db) {
    const Setting = db.getModel('res.setting');
    const settings = [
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
rt.get('loyalty-get', '/:folder/:file', controller.generic);
rt.build(root.router);

root.nav.register([
    { parent: 'root', id: 'loyalty-programs', url: 'loyalty-get',
      params: { folder: 'programs', file: 'list' }, text: 'Chương trình', p: p.PROGRAM_MANAGE },
    { parent: 'root', id: 'loyalty-members',  url: 'loyalty-get',
      params: { folder: 'members',  file: 'list' }, text: 'Thành viên',  p: p.MEMBER_VIEW },
    { parent: 'root', id: 'loyalty-setting',  url: '#', text: 'Cài đặt', children: [
        { text: 'Loại điểm',       id: 'loyalty-point-types', url: 'loyalty-get',
          params: { folder: 'point_types', file: 'list' }, p: p.POINT_TYPE },
        { text: 'Hạng thành viên', id: 'loyalty-tiers',       url: 'loyalty-get',
          params: { folder: 'tiers',       file: 'list' }, p: p.TIER_MANAGE },
    ] },
    { parent: 'root', id: 'loyalty-helps', url: 'common-docs',
      params: { folder: 'loyalty', file: 'readme' }, text: 'Help', p: p.VIEW },
]);

module.exports = root;

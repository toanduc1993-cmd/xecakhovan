const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const { addFilter } = require('template-core/lib/hooks');
const p = require('./auth');
const { product_check_avaiability } = require('./filters');
var root = {
    id: 'btnet',
    //icon: 'fa fa-shopping-cart',
    prefix: "/admin/btnet",
    name: 'BTNET',
    permissions: p,
    startpage: 'bt-product',
    router: core.Router(),
    models: [
        'bt.category',
        'bt.product.category',
        'bt.target',
        'bt.target.detail',
        'bt.product',
        'bt.saleman',
        'bt.saleman.checkin',
        'bt.saleman.route',
        'bt.saleman.address',
        'bt.report.001',
        'bt.report.002',
        'bt.report.003',
        'bt.report.004',
        // === App BTNET Member (đặt hàng cho thành viên) ===
        'bt.region',
        'bt.region.product',
        'bt.region.group.price',
        'bt.region.price',
        'bt.member.region',
        'bt.member.account',
        'bt.member.address',
        'bt.member.app',
        'bt.member.post',
        'bt.member.banner',
        'bt.member.report',
        'bt.member.device',
        'bt.member.admin',
        'bt.member',
        'bt.member.catalog',
        'bt.member.cart',
        'bt.member.order',
        'bt.member.promotion',
        'bt.member.loyalty',
        'bt.member.finance',
        'bt.member.support',
        'bt.member.notification',
    ]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        //{id: 'pu.order.seq',name: 'Đơn mua',module: 'pu',category: Enum.categories.SEQUENCE,evalue: 'pu.order',description: ""},
    ]
    const settings = [
        {id: 'bt.saleman.sale_price', name: 'Bảng giá mặc định BTNET Saleman', description: '', category: 'bt.saleman', module: 'btnet',datatype:'number', _value: '0'},
        {id: 'bt.saleman.shipping_carrier', name: 'Đơn vị vận chuyển mặc định BTNET Saleman', description: '', category: 'bt.saleman', module: 'btnet',datatype:'number', _value: '0'},
        {id: 'bt.saleman.customer_group', name: 'Nhóm khách hàng BTNET Saleman', description: '', category: 'bt.saleman', module: 'btnet',datatype:'number', _value: '155'},
        // Pilot DMS realign — tier KH (doanh số TB tháng trong cửa sổ ngày) + target KPI K1/K4
        {id: 'bt.saleman.tier_window_days', name: 'Cửa sổ tính tier (ngày)', description: 'Số ngày gần nhất để tính doanh số → tier', category: 'bt.saleman', module: 'btnet', datatype: 'number', _value: '90'},
        {id: 'bt.saleman.tier_a_monthly', name: 'Ngưỡng tier A (VND/tháng)', description: 'Doanh số TB tháng ≥ giá trị này → tier A', category: 'bt.saleman', module: 'btnet', datatype: 'number', _value: '5000000'},
        {id: 'bt.saleman.tier_b_monthly', name: 'Ngưỡng tier B (VND/tháng)', description: 'Doanh số TB tháng ≥ giá trị này → tier B (còn lại C)', category: 'bt.saleman', module: 'btnet', datatype: 'number', _value: '1000000'},
        // === App BTNET Member ===
        // Ánh xạ 4 nhóm N1–N4 → sale.customer.group (JSON). Cấu hình group_id thực trên lilog (Q3).
        // Dạng: [{"code":"N1","label":"KA","group_id":0}, ...]. group_id=0 = chưa cấu hình.
        {id: 'bt.member.groups', name: 'Nhóm thành viên BTNET (N1–N4 → sale.customer.group)', description: 'Ánh xạ 4 nhóm thành viên sang nhóm khách hàng thực. JSON.', category: 'bt.member', module: 'btnet', datatype: 'string', _value: JSON.stringify([
            {code: 'N1', label: 'KA', group_id: 0},
            {code: 'N2', label: 'Sỉ buôn', group_id: 0},
            {code: 'N3', label: 'Sỉ cá nhân', group_id: 0},
            {code: 'N4', label: 'Shop', group_id: 0},
        ])},
        {id: 'bt.member.point_type', name: 'Loại điểm mặc định App Member', description: 'loyalty.point.type dùng cho ví điểm member. 0 = lấy loại đầu tiên.', category: 'bt.member', module: 'btnet', datatype: 'number', _value: '0'},
        // Công tắc đặt đơn không kiểm tồn (màn Cài đặt chung): true = App Member đặt được đơn
        // kể cả SP/combo hết tồn (đơn vẫn tự xác nhận); false = kiểm tồn như bình thường.
        // CHỈ ảnh hưởng kênh bt.member — App Saleman luôn kiểm tồn.
        {id: 'bt.member.skip_stock_check', name: 'Cho App Member đặt đơn không kiểm tồn', description: 'Bật: member đặt được đơn kể cả sản phẩm/combo hết tồn. Tắt: chặn đơn thiếu tồn như bình thường.', category: 'bt.member', module: 'btnet', datatype: 'string', _value: 'false'},
        {id: 'bt.member.faq', name: 'Nội dung FAQ App Member (JSON)', description: 'Danh sách FAQ đã xuất bản. JSON.', category: 'bt.member', module: 'btnet', datatype: 'string', _value: '[]'},
        // Bắt buộc cập nhật App Member: app có build < min_build sẽ bị CHẶN dùng (chặn bản pilot cũ).
        // 0 = không chặn ai. Tăng giá trị này mỗi khi phát hành bản bắt buộc nâng cấp.
        {id: 'bt.member.app.min_build', name: 'Build tối thiểu App Member', description: 'App có build number nhỏ hơn giá trị này bị chặn, buộc cập nhật. 0 = không chặn.', category: 'bt.member', module: 'btnet', datatype: 'number', _value: '0'},
        {id: 'bt.member.app.update_message', name: 'Thông điệp bắt buộc cập nhật', description: 'Hiển thị trên màn chặn của App Member.', category: 'bt.member', module: 'btnet', datatype: 'string', _value: 'Phiên bản bạn đang dùng đã ngừng hỗ trợ. Vui lòng cập nhật để tiếp tục sử dụng.'},
        // bt.member.app.latest_version / bt.member.app.update_url: admin tạo khi có giá trị thật
        // (res.setting cấm _value rỗng). version() đọc readStr → '' nếu chưa có, App vẫn chạy được.
        // Lưu ý: KHÔNG khai bt.member.hotline / bt.member.zalo_oa ở đây — res.setting CẤM _value rỗng.
        // Admin tạo khi cần; bt.member.support/contacts đọc readStr → null nếu chưa có (App xử lý được).
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}
//const worker = require('./worker');
root.init = function(app){
    //worker.listen(app.db);
    addFilter('sale.order_check_avaiability', 'btnet', product_check_avaiability, 10, 5);
    root.install(app.db);
}
root.loaded = function(){
    // Bề mặt API của App BTNET Member: POLICY do btnet sở hữu, CƠ CHẾ thực thi ở module api.
    // Đăng ký tại `loaded` (mọi module đã nạp, trước request đầu tiên) — module api không cần
    // biết gì về app di động.
    const { registerScope } = require('../api/api_scope');
    const { MEMBER_API_SCOPE, MEMBER_ACCOUNT_TYPE } = require('./lib/member_api_scope');
    registerScope(MEMBER_ACCOUNT_TYPE, MEMBER_API_SCOPE);

    const loyalty = require('../loyalty/providers');
    loyalty.register(
        'condition',
        'btnet_saleman_only',
        require('./loyalty/btnet_saleman_only'),
        { label: 'Đơn do BTNET Saleman tạo', view: 'cond_generic_toggle' }
    );
}

var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
root.build_menu = async function(req){
    //load dynamic menu
    try {
        const Report = req.db.getModel('rp.basic');
        let reports = await Report.search([['group_label', '=', 'BTNET']], {orderBy: 'display_index DESC'});
        let pages = nav.pages.concat(reports.map(r => {
            return {
                parent: 'bt-report', text: r.name, id: 'bt-report-' + r.id, url: 'rp-get', params: {
                    folder: 'basic', 
                    file: 'form', 
                    id: r.id,
                    module: root.id,
                }, p: p.VIEW
            }
        }));
        return nav.build_pages(pages, req);
    } catch (error) {
        req.core.logger.warn({err: error.message, module: 'btnet'}, 'nav report pages load failed');
    }
}
root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    res.locals.moduleNavigations = await root.build_menu(req);
    res.locals.moduleName = root.name;
    next();    
})
// Upload ảnh cho bài viết/banner App Member → MinIO (dùng lại provider ADR-0003 của module product).
const multer = require('multer');
const contentImgUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
}).array('files', 1);

async function uploadContentImage(req, res) {
    try {
        req.required(p.MANAGE);
        const kind = String(req.body.kind || 'post') === 'banner' ? 'banners' : 'posts';
        const { getProvider } = require('../product/lib/image_storage');
        const minio = await getProvider(req.db, { user: req.user });
        if (!minio || !minio.isConfigured()) throw new Error('MinIO chưa cấu hình — vào System → Settings → Providers → minio');
        const f = (req.files || [])[0];
        if (!f) throw new Error('Chưa chọn ảnh');
        const Jimp = require('jimp');
        const img = await Jimp.read(f.buffer);
        const MAX_PX = 1200; // đủ cho banner/ảnh bài viết full-width trên mobile
        if (img.getWidth() > MAX_PX || img.getHeight() > MAX_PX) img.scaleToFit(MAX_PX, MAX_PX);
        const buf = await img.quality(80).getBufferAsync(Jimp.MIME_JPEG);
        // id=0: ảnh nội dung không gắn theo bản ghi nào (chưa có id lúc tạo mới).
        const { key, url } = await minio.putObject(0, buf, { ext: 'jpg', contentType: 'image/jpeg', prefix: kind });
        res.json({ ok: true, message: 'Đã tải ảnh', result: { key, url } });
    } catch (e) {
        if (req.core && req.core.logger) req.core.logger.error({ err: e.message }, 'btnet content image upload failed');
        res.status(400).json({ ok: false, message: e.message });
    }
}

function get(opts) {
    return function (req, res, next) {
        try {
            req.required(...opts.auth);
            let view;
            if (opts.folder == '.'){
                view = opts.file;
            }else{
                view = `${opts.folder}/${opts.file}`;
            }
            res.render(`btnet:${view}`, Object.assign({}, req.params, {
                is_manager: req.allowTo(p.MANAGE)
            }));
        } catch (error) {
            next(error);
        }
    }
}
rt.get('bt-product', '/products', get({folder: '.', file: 'list', auth: [p.VIEW]}));
rt.get('bt-category', '/categories', get({folder: '.', file: 'category', auth: [p.VIEW]}));
rt.get('bt-target', '/targets', get({folder: '.', file: 'target', auth: [p.VIEW]}));
rt.get('bt-target-progress', '/target/progress', get({folder: '.', file: 'target-progress', auth: [p.VIEW]}));
rt.get('bt-member-admin', '/members', get({folder: 'member', file: 'list', auth: [p.MANAGE]}));
rt.get('bt-region', '/regions', get({folder: 'region', file: 'list', auth: [p.MANAGE]}));
rt.get('bt-member-post', '/posts', get({folder: 'content', file: 'post', auth: [p.MANAGE]}));
rt.get('bt-member-banner', '/banners', get({folder: 'content', file: 'banner', auth: [p.MANAGE]}));
rt.post('bt-content-image-upload', '/content/image/upload', [contentImgUpload, uploadContentImage]);
rt.get('bt-region-price', '/region-prices', get({folder: 'region', file: 'price', auth: [p.MANAGE]}));
rt.build(root.router);
nav.register([
    {parent: 'root', id: 'bt-products', url: "bt-product", text: 'Sản phẩm', p: p.VIEW},
    {parent: 'root', id: 'bt-category', url: "bt-category", text: 'Danh mục', p: p.VIEW},
    {parent: 'root', id: 'bt-target', url: "bt-target", text: 'Chỉ tiêu', p: p.VIEW},
    {parent: 'root', id: 'bt-members', url: "bt-member-admin", text: 'Thành viên', p: p.MANAGE},
    {parent: 'root', id: 'bt-region', url: "bt-region", text: 'Khu vực', p: p.MANAGE},
    {parent: 'root', id: 'bt-region-price', url: "bt-region-price", text: 'Bảng giá KV×Nhóm', p: p.MANAGE},
    {parent: 'root', id: 'bt-member-post', url: "bt-member-post", text: 'Bài viết app', p: p.MANAGE},
    {parent: 'root', id: 'bt-member-banner', url: "bt-member-banner", text: 'Banner app', p: p.MANAGE},
    {parent: 'root', id: 'bt-report', url: "#", text: 'Báo cáo', p: p.VIEW},
    {parent: 'root', id: 'rp-helps', url: "common-docs", params: {folder: 'btnet', file: 'readme'}, text: 'Help', p: p.VIEW},
])

module.exports = root;
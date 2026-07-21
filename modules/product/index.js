const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'product',
    prefix: "/admin/product",
    name: 'Sản phẩm',
    permissions: p,
    startpage: 'product-list',
    router: core.Router(),
    nav: new NavigationBuilder(),
    models: [
        'product.attribute',
        'product.category', 
        'product.category.attribute',
        'product.manufacturer', 'product', 'product.supplier', 'product.price.history',
        'supplier.product',
        'product.units',
        'product.attribute.values',
        'product.instock',
        'product.category.tree',
        'product.crawlmap',
        'product.mro',
        'product.combo',
        'supplier.user',
        'product.image',
]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        {id: 'product.supplier.seq',name: 'Nhà cung cấp',module: 'product',category: Enum.categories.SEQUENCE,evalue: 'product.supplier.seq',description: "ID sequence NCC"},
    ]
    const settings = [
        {id: 'product.code.prefix', name: 'Tiền tố mã SP', description: '', category: 'product.code', module: 'product',datatype:'string', _value: '1A'},
        {id: 'product.code.suffix-length', name: 'Độ dài hậu tố mã SP', description: '', category: 'product.code', module: 'product',datatype:'number', _value: '4'},
        {id: 'product.api.mro.url', name: 'URL tích hợp MRO', description: '', category: 'product.api', module: 'product',datatype:'string', _value: 'http://supper-mro.chanh.de'},
        {id: 'product.api.mro.access_token', name: 'Token tích hợp MRO', description: '', category: 'product.api', module: 'product',datatype:'string', _value: '-'},
        {id: 'product.api.mro.default_category', name: 'Danh mục mặc định', description: '', category: 'product.api', module: 'product',datatype:'number', _value: '1'},
        {id: 'product.api.mro.default_manufacturer', name: 'NSX mặc định', description: '', category: 'product.api', module: 'product',datatype:'number', _value: '1'},
        {id: 'product.api.mro.default_sale_price', name: 'Bảng giá mặc định', description: '', category: 'product.api', module: 'product',datatype:'number', _value: '1'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}
/**
 * TODO: navigation are currently shared among all instances
 */
var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(function(req, res, next){
    res.locals.moduleNavigations = root.nav.build(req);
    res.locals.moduleName = 'Sản phẩm';
    next();    
})

const controller = require('./controller');
rt.get('product-list', '/list', controller.list);
rt.get('product-view', '/view', controller.view);
rt.get('resource-unit', '/units', controller.unit);
rt.get('resource-unit-category', '/units/categories', controller.unit_category);
rt.get('product-manufacturer', '/manufacturers', controller.manufacturer);
rt.get('product-category', '/categories', controller.category);
rt.get('product-attribute', '/attributes', controller.attributes);
rt.get('product-supplier', '/suppliers', controller.suppliers);
rt.get('product-supplier-user', '/suppliers/users', controller.supplier_users);
rt.get('product-supplier-product', '/supplier/:supplier/products', controller.supplier_products);
rt.get('product-price-history', '/price/history', controller.price_history);
rt.get('product-units', '/product/units', controller.product_units);
rt.get('product-import', '/import', controller.import);
//rt.get('product-integration', '/integration', controller.mro);
function get(opts) {
    return async function (req, res, next) {
        try {
            req.required(...opts.auth);
            let view;
            if (opts.folder == '.'){
                view = opts.file;
            }else{
                view = `${opts.folder}/${opts.file}`;
            }
            let data = {
            };
            res.render(`${root.id}:${view}`, Object.assign({}, req.params, data));
        } catch (error) {
            next(error);
        }
    }
}
rt.get('product-combo', '/combo', get({folder: '.', file: 'product-combo', auth: [p.VIEW]}));

// === Ảnh sản phẩm (ADR-0003) — upload nhiều ảnh lên MinIO ===
const multer = require('multer');
const imgUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 10 },
}).array('files', 10);

async function uploadProductImage(req, res) {
    try {
        req.required(p.MANAGE);
        const productId = parseInt(req.body.product_id, 10);
        if (!productId) throw new Error('Thiếu product_id');
        const { getProvider } = require('./lib/image_storage');
        const minio = await getProvider(req.db, { user: req.user });
        if (!minio || !minio.isConfigured()) throw new Error('MinIO chưa cấu hình — vào System → Settings → Providers → minio');
        const Jimp = require('jimp');
        const ProductImage = req.db.getModel('product.image', { user: req.user });
        const results = [];
        for (const f of (req.files || [])) {
            const img = await Jimp.read(f.buffer);
            // 1200px phủ đủ chỗ hiển thị lớn nhất (gallery chi tiết SP ~1080px @3x). 1920 là thừa:
            // gấp ~2.5 lần dữ liệu mà mắt thường không thấy khác. MinIO KHÔNG resize on-the-fly nên
            // ảnh gốc chính là ảnh app tải về ⇒ giữ nhỏ giúp màn danh mục nhẹ hơn hẳn.
            const MAX_PX = 1200;
            if (img.getWidth() > MAX_PX || img.getHeight() > MAX_PX) img.scaleToFit(MAX_PX, MAX_PX);
            const buf = await img.quality(80).getBufferAsync(Jimp.MIME_JPEG);
            const { key, url } = await minio.putObject(productId, buf, { ext: 'jpg', contentType: 'image/jpeg' });
            // Thumbnail 400px cho danh sách: ô ảnh lớn nhất ở danh mục là 134pt (~400px @3x).
            // clone() vì scaleToFit sửa tại chỗ — không được đụng vào ảnh gốc đã ghi ở trên.
            const THUMB_PX = 400;
            const thumbBuf = await img.clone().scaleToFit(THUMB_PX, THUMB_PX).quality(75).getBufferAsync(Jimp.MIME_JPEG);
            const thumb = await minio.putObject(productId, thumbBuf, { ext: 'jpg', contentType: 'image/jpeg' });
            const rec = await ProductImage.add(productId, {
                url, object_key: key, source_type: 'upload',
                thumb_url: thumb.url, thumb_key: thumb.key,
            });
            results.push({ id: rec.id, url, is_default: rec.is_default });
        }
        res.json({ ok: true, message: `Đã tải ${results.length} ảnh`, result: results });
    } catch (e) {
        if (req.core && req.core.logger) req.core.logger.error({ err: e.message }, 'product image upload failed');
        res.status(400).json({ ok: false, message: e.message });
    }
}
rt.post('product-image-upload', '/image/upload', [imgUpload, uploadProductImage]);
rt.get('product-image-manager', '/images', get({folder: '.', file: 'image', auth: [p.MANAGE]}));

rt.build(root.router);
root.nav.register([
    { 
        parent: 'root', 
        id: 'product-list',
        url: 'product-list', 
        text: 'Sản phẩm', 
        p: p.VIEW
    },
    {parent: 'root', id: 'product-supplier', url: 'product-supplier', text: 'Nhà cung cấp', p: p.MANAGE},
    {parent: 'root', id: 'product-combo', url: 'product-combo', text: 'Combo', p: p.VIEW},
    {parent: 'root', id: 'product-image-manager', url: 'product-image-manager', text: 'Ảnh sản phẩm', p: p.MANAGE},
    {parent: 'root', id: 'product-integ', url: "#", text: 'Tích hợp', p: p.VIEW, children: []},
    {parent: 'root',id: 'product-other',url: '#', text: 'Khác', p: p.VIEW},
    {parent: 'product-other', id: 'product-price-history', url: 'product-price-history', text: 'Lịch sử giá', p: p.VIEW_PRICE_HISTORY},
    {parent: 'root',id: 'product-setting',url: '#', text: 'Cài đặt', p: p.VIEW},
    {parent: 'product-setting', id: 'product-unit', url: 'resource-unit', text: 'Đơn vị tính', p: p.VIEW_UNIT},
    {parent: 'product-setting', id: 'product-units', url: 'product-units', text: 'Đơn vị tính của sản phẩm', p: p.VIEW},
    {parent: 'product-setting', id: 'product-unit-category', url: 'resource-unit-category', text: 'Danh mục đơn vị tính', p: p.VIEW_UNIT},
    {parent: 'product-setting', id: 'product-manufacturer', url: 'product-manufacturer', text: 'Hãng sản xuất', p: p.VIEW_MANUFACTURER},
    {parent: 'product-setting', id: 'product-category', url: 'product-category', text: 'Danh mục sản phẩm', p: p.VIEW_CATEGORY},
    {parent: 'product-setting', id: 'product-attribute', url: 'product-attribute', text: 'Thuộc tính sản phẩm', p: p.VIEW_ATTRIBUTE},
    {parent: 'product-setting', id: 'supplier-user', url: 'product-supplier-user', text: 'Phân quyền nhà cung cấp', p: p.MANAGE},

])

module.exports = root;
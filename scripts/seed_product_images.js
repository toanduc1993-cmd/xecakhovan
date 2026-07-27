/**
 * Seed ảnh minh hoạ cho các SP trong bảng giá App Member (cho catalog đẹp hơn).
 *
 * Ảnh lấy theo TỪ KHOÁ ngành hàng từ loremflickr (ảnh CC free, chỉ dùng demo/test), upload lên
 * MinIO qua đúng provider ADR-0003 rồi gắn vào product_image (is_default) — đồng bộ cột product.image.
 *
 * AN TOÀN / idempotent: SP đã có ảnh (product_image) thì BỎ QUA (không tạo trùng, không tốn MinIO).
 * Chạy lại chỉ bổ sung SP còn thiếu ảnh.
 *
 * Chạy trên LAB (có DB + MinIO provider đã cấu hình):
 *   node scripts/seed_product_images.js            # gắn ảnh cho SP còn thiếu
 *   node scripts/seed_product_images.js --force     # thay ảnh mới kể cả SP đã có ảnh
 */
const config = require('../config');
const core = require('template-core');
const DB = require('template-core/db');
const Auth = require('template-core/auth');
const Navigation = require('template-core/lib/nav');
const modules = require('template-core/module');
const logger = require('template-core/services/logger');
const { getProvider } = require('../modules/product/lib/image_storage');

const SYS = { user: { username: 'system', admin: true } };

// SP trong bảng giá member (sale_price 1 + 61) → từ khoá ảnh theo ngành hàng.
const MAP = [
    { code: '2K003', keyword: 'stationery' },
    { code: '7H013', keyword: 'printer,paper' },
    { code: '7H026', keyword: 'printer,paper' },
    { code: 'DAUAN1012', keyword: 'sunflower,oil' },
    { code: 'DAUAN1028', keyword: 'olive,oil' },
    { code: 'khanuot', keyword: 'wet,wipes' },
    { code: 'Sanpham7', keyword: 'grocery' },
    { code: 'spnamdp1', keyword: 'grocery' },
    { code: 'SRM170', keyword: 'facial,cleanser' },
    { code: 'STB3', keyword: 'shower,gel' },
    { code: 'BTCB01MX0078', keyword: 'party,buffet' },
    { code: 'BTMTOM0021', keyword: 'instant,noodles' },
    { code: 'COMBO ĐVT', keyword: 'grocery,basket' },
    { code: 'Sữa Ba Vì', keyword: 'milk,bottle' },
];

async function fetchImage(keyword, seed) {
    const url = `https://loremflickr.com/600/600/${encodeURIComponent(keyword)}?lock=${seed}`;
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1000) throw new Error(`ảnh quá nhỏ (${buf.length}b)`);
    return buf;
}

async function main() {
    const force = process.argv.includes('--force');
    // Boot tối thiểu: giống SagaApp.start nhưng KHÔNG mở HTTP server (chỉ cần model + provider).
    const app = { config };
    app.getContext = () => undefined;       // stub: base model dùng app.getContext() || this.context
    app.attachContext = (_ctx, next) => next();
    process.env.NODE_ENV = config.env;
    core.current_app = app;
    app.log = logger;
    app.config.log.path = 'console';
    app.log.init(app.config.log);
    app.logger = app.log.getLogger('seed-img');
    app.auth = new Auth(app, app.config.security);
    app.navigation = new Navigation();
    app.portalnav = new Navigation();
    const db = new DB(app);
    await db.connect(app.config.database);
    app.db = db;
    await modules.load(app, app.config.modules); // đăng ký model của các module (không tạo DDL, không server)

    const Product = db.getModel('product', SYS);
    const Image = db.getModel('product.image', SYS);
    const minio = await getProvider(db, SYS);
    if (!minio) {
        console.error('MinIO provider chưa cấu hình (System → Settings → Providers → minio). Dừng.');
        process.exit(1);
    }

    let done = 0, skip = 0, fail = 0;
    for (let i = 0; i < MAP.length; i++) {
        const { code, keyword } = MAP[i];
        const p = await Product.first([['code', '=', code]]);
        if (!p) { console.log(`- SKIP ${code}: không tìm thấy SP`); skip++; continue; }
        const existing = await Image.count([['product_id', '=', p.id]]);
        if (existing > 0 && !force) { console.log(`- SKIP ${code}: đã có ${existing} ảnh`); skip++; continue; }
        try {
            const buf = await fetchImage(keyword, 100 + i);
            const { key, url } = await minio.putObject(p.id, buf, { ext: 'jpg', contentType: 'image/jpeg' });
            await Image.add(p.id, { url, object_key: key, is_default: true, source_type: 'seed' });
            console.log(`✓ ${code} (id ${p.id}) ← ${keyword}  ${url}`);
            done++;
        } catch (e) {
            console.log(`✗ ${code}: ${e.message}`);
            fail++;
        }
    }
    console.log(`\nDone: ${done} gắn ảnh, ${skip} bỏ qua, ${fail} lỗi.`);
    process.exit(0);
}

main().catch((e) => { console.error('Fatal:', e.message, e.stack); process.exit(1); });

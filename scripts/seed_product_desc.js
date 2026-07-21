/**
 * Seed MÔ TẢ cho các SP trong bảng giá App Member (hiển thị ở màn chi tiết SP - phần "Mô tả").
 *
 * Ghi vào cột product.description qua model layer (Product.write). Idempotent: SP đã có mô tả thì
 * BỎ QUA (trừ khi --force). Boot tối thiểu giống seed_product_images (không mở HTTP server).
 *
 * Chạy trên LAB:
 *   node scripts/seed_product_desc.js           # điền mô tả cho SP còn trống
 *   node scripts/seed_product_desc.js --force    # ghi đè mô tả mới
 */
const config = require('../config');
const core = require('template-core');
const DB = require('template-core/db');
const Auth = require('template-core/auth');
const Navigation = require('template-core/lib/nav');
const modules = require('template-core/module');
const logger = require('template-core/services/logger');

const SYS = { user: { username: 'system', admin: true } };

const DESC = {
    '2K003': 'Ghim cài C82 dùng kẹp, ghim tài liệu văn phòng. Chất liệu thép mạ chống gỉ, độ đàn hồi tốt, giữ giấy chắc chắn. Phù hợp văn phòng, trường học.',
    '7H013': 'Giấy in A4 Paper One định lượng 70gsm, bề mặt mịn, độ trắng cao, hạn chế kẹt giấy. Thích hợp in ấn và photocopy văn phòng. Ream 500 tờ.',
    '7H026': 'Giấy in A5 Double A 70gsm, sợi giấy mịn, in sắc nét hai mặt, tương thích máy in laser và phun. Tiết kiệm, phù hợp in tài liệu khổ nhỏ.',
    'BTCB01MX0078': 'Combo khai tiệc gồm nhiều món ăn kèm, tiện lợi cho tiệc, liên hoan gia đình. Định lượng lớn, phục vụ nhiều người trong một lần đặt.',
    'BTMTOM0021': 'Mì dinh dưỡng khoai tây Omachi sợi dai mềm, nước sốt đậm đà, bổ sung tinh bột khoai tây. Chế biến nhanh, tiện lợi cho bữa ăn.',
    'COMBO ĐVT': 'Combo sản phẩm đóng gói theo bộ, tiện lợi khi mua sỉ. Phù hợp nhu cầu kinh doanh và phân phối, dễ bảo quản.',
    'DAUAN1012': 'Dầu hướng dương hữu cơ nguyên chất, giàu vitamin E và omega, ép lạnh giữ dưỡng chất. Thích hợp chiên xào, trộn salad, tốt cho tim mạch.',
    'DAUAN1028': 'Dầu hướng dương ôliu organic, hương vị thanh nhẹ, giàu chất béo không bão hòa. Dùng cho món trộn, ướp và chế biến ở nhiệt độ vừa.',
    'khanuot': 'Khăn giấy ướt mềm mại, thấm hút tốt, làm sạch dịu nhẹ cho da tay và bé. Hương thơm nhẹ, tiện dụng khi di chuyển.',
    'Sanpham7': 'Sản phẩm đồng bộ chất lượng ổn định, phù hợp nhiều nhu cầu sử dụng. Đóng gói tiêu chuẩn, dễ bảo quản và vận chuyển.',
    'spnamdp1': 'Sản phẩm chất lượng ổn định, nguồn gốc rõ ràng, phù hợp bán lẻ và phân phối. Quy cách đóng gói tiêu chuẩn.',
    'SRM170': 'Sữa rửa mặt Hatomugi chiết xuất hạt ý dĩ, làm sạch sâu, cấp ẩm cho da mềm mịn. Dịu nhẹ, phù hợp mọi loại da.',
    'STB3': 'Sữa tắm Olay bổ sung Vitamin B3, dưỡng ẩm, giúp da sáng mịn sau khi tắm. Hương thơm dễ chịu, tạo bọt mềm mại.',
    'Sữa Ba Vì': 'Sữa tươi Ba Vì thơm ngon, giàu canxi và đạm từ nguồn sữa bò Ba Vì. Thích hợp cho cả gia đình, uống lạnh ngon hơn.',
};

async function main() {
    const force = process.argv.includes('--force');
    const app = { config };
    app.getContext = () => undefined;
    app.attachContext = (_ctx, next) => next();
    process.env.NODE_ENV = config.env;
    core.current_app = app;
    app.log = logger;
    app.config.log.path = 'console';
    app.log.init(app.config.log);
    app.logger = app.log.getLogger('seed-desc');
    app.auth = new Auth(app, app.config.security);
    app.navigation = new Navigation();
    app.portalnav = new Navigation();
    const db = new DB(app);
    await db.connect(app.config.database);
    app.db = db;
    await modules.load(app, app.config.modules);

    const Product = db.getModel('product', SYS);
    let done = 0, skip = 0, fail = 0;
    for (const [code, description] of Object.entries(DESC)) {
        const p = await Product.first([['code', '=', code]]);
        if (!p) { console.log(`- SKIP ${code}: không tìm thấy SP`); skip++; continue; }
        if ((p.description || '').trim() && !force) { console.log(`- SKIP ${code}: đã có mô tả`); skip++; continue; }
        try {
            await Product.write({ id: p.id, description });
            console.log(`✓ ${code} (id ${p.id}): ${description.slice(0, 48)}...`);
            done++;
        } catch (e) {
            console.log(`✗ ${code}: ${e.message}`);
            fail++;
        }
    }
    console.log(`\nDone: ${done} cập nhật mô tả, ${skip} bỏ qua, ${fail} lỗi.`);
    process.exit(0);
}

main().catch((e) => { console.error('Fatal:', e.message, e.stack); process.exit(1); });

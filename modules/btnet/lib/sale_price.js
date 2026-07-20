/**
 * Bảng giá theo CHỦ HÀNG — một nguồn duy nhất quyết định bảng giá.
 *
 * Bối cảnh: docs/dms-plan/58_BAO_CAO_LOI_BANG_GIA.md — bảng giá từng bị suy từ
 * storers[0] (chủ hàng ĐẦU TIÊN trong danh sách, một thứ tự tình cờ) thay vì
 * chủ hàng CVKD ĐANG CHỌN → CVKD chọn Phú Thọ (73) nhưng nhận bảng giá 84 của
 * Đà Nẵng (81), và ĐƠN HÀNG THẬT cũng được ghi bằng bảng giá sai.
 *
 * ⚠️ CẢNH BÁO CHO TƯƠNG LAI: bảng giá CHUNG (bt.saleman.sale_price) hiện là
 * 65 = bảng giá Phú Thọ. Mở chủ hàng MỚI mà quên tạo setting riêng
 * (bt.saleman.sale_price.<id>) → lặng lẽ bán bằng giá Phú Thọ. Log cảnh báo
 * trong salePriceForOwner chính là để bắt tình huống đó — đừng tắt nó.
 */

/**
 * Bảng giá của một chủ hàng.
 *   1) Setting riêng của chủ hàng: bt.saleman.sale_price.{owner}
 *   2) Không có → bảng giá CHUNG: bt.saleman.sale_price   (+ LOG CẢNH BÁO)
 *   3) Cả hai đều không có → NÉM LỖI (không đoán)
 *
 * Mọi chỗ cần bảng giá đều PHẢI gọi hàm này — không chỗ nào tự đọc setting nữa.
 *
 * @param {object} db - db instance (có getModel)
 * @param {number|string} owner - id chủ hàng ĐANG CHỌN (wh.storer)
 * @param {object} [log] - logger (warn) — truyền vào để fallback KÊU TO
 * @returns {Promise<number>} id bảng giá (sale.price)
 */
async function salePriceForOwner(db, owner, log) {
    if (!owner) throw new Error('Thiếu chủ hàng (owner)');
    const Setting = db.getModel('res.setting');

    const own = await Setting.readInt('bt.saleman.sale_price.' + owner, 0);
    if (own > 0) return own;

    // Tên chủ hàng cho thông báo — người vận hành đọc là biết phải gán gì.
    let owner_name = '#' + owner;
    try {
        const storer = await db.getModel('wh.storer').findById(owner);
        if (storer && storer.name) owner_name = storer.name;
    } catch (e) {
        // Không tra được tên thì vẫn báo bằng id — tên chỉ để đọc cho dễ.
    }

    const fallback = await Setting.readInt('bt.saleman.sale_price', 0);
    if (!fallback) {
        throw new Error(`Chủ hàng "${owner_name}" chưa có bảng giá, và hệ thống chưa có bảng giá mặc định — liên hệ quản trị viên`);
    }
    // 🔊 KHÔNG IM LẶNG: fallback im lặng chính là cái bẫy đã đốt cả ngày điều tra (báo cáo 58).
    if (log && log.warn) {
        log.warn({ owner, fallback },
            `Chủ hàng "${owner_name}" (${owner}) CHƯA có bảng giá riêng — đang dùng BẢNG GIÁ MẶC ĐỊNH (${fallback})`);
    }
    return fallback;
}

module.exports = { salePriceForOwner };

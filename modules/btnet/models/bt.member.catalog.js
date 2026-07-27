const core = require('template-core');
const { Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');
const { htmlToText } = require('../lib/html_text');

/**
 * bt.member.catalog — Facade danh mục theo (khu vực đang chọn × nhóm) cho App Member.
 * KHÔNG tự tính giá — delegate sale.price.products với (sale_price, owner) phân giải từ ngữ cảnh
 * member (lib/member_context). Client không truyền sale_price/owner (isolation + đúng chính sách giá).
 * No own table.
 */
class BtMemberCatalog extends Model {
    constructor(db) { super('product', {}, db); }
    async init() {}
    async sync() {}

    /**
     * Ngữ cảnh admin để đọc sale.price. sale.price.search lọc theo storer: user KHÔNG có ALL_STORER
     * chỉ thấy bảng giá không gán chủ hàng. Member KHÔNG phải storer-user (my_storers rỗng) → bảng giá
     * có gán chủ hàng bị ẩn → findById throw → products() nuốt lỗi → DANH MỤC TRỐNG.
     * ISOLATION vẫn giữ: sale_price/owner do SERVER phân giải từ member_context (khu vực × nhóm),
     * client không truyền — nên đọc bằng admin không mở rộng phạm vi dữ liệu của member.
     */
    _salePrice() {
        return this.db.getModel('sale.price', { ...(this.context || {}), user: { ...this.user, admin: true } });
    }

    permissions() {
        return {
            products: auth.MEMBER.id,
            search: auth.MEMBER.id,
            product_detail: auth.MEMBER.id,
            product_images: auth.MEMBER.id,
            categories: auth.MEMBER.id,
        };
    }

    /**
     * PDP-02 — Toàn bộ ảnh của 1 SKU (gallery: ảnh mặc định + ảnh phụ). body [product_id].
     * → [{ id, url, is_default, sort_order }]. Ảnh mặc định đã có sẵn ở catalog (product.image).
     */
    async product_images(productId) {
        const id = Number(productId);
        if (!id) throw new Error('Thiếu product_id');
        await mctx.loadAccount(this.db, this.user.id, this.context); // chỉ thành viên hợp lệ
        const Img = this.db.getModel('product.image', this.context);
        return Img.for_product(id);
    }

    /**
     * CAT-01/02/03 — Danh mục sản phẩm bán trong khu vực đang chọn, giá theo nhóm.
     * body { q?, category_id?, limit?, offset? } → [product...] (kèm units/giá theo bảng giá).
     */
    async products(opts) {
        opts = opts || {};
        const ctx = await mctx.fullContext(this.db, this.user, this.context);
        const SalePrice = this._salePrice();
        const q = (opts.q || '').trim();
        // Tìm kiếm khớp MỘT PHẦN theo mã HOẶC tên (thay ILIKE khớp-chính-xác + tsv mặc định).
        // sale.price.products tự prefix `code`/`name` → `product.code`/`product.name`.
        const domains = q
            ? ['|', ['code', 'ILIKE', `%${q}%`], ['name', 'ILIKE', `%${q}%`]]
            : [];
        return SalePrice.products(domains, {
            check_availability: true,
            only_priced: true, // CHỈ hiện SP có dòng giá cho member (không đổ toàn bộ SP salable chưa cấu hình giá)
            category_id: opts.category_id,
            sale_price: ctx.sale_price_id,
            owner: ctx.owner_id,
            limit: Math.min(opts.limit || 20, 200), // phân trang: app truyền limit/offset (infinite scroll)
            offset: opts.offset || 0,
        });
    }

    /** CAT-04 — Tìm kiếm (alias products với q bắt buộc). */
    async search(opts) {
        return this.products(opts || {});
    }

    /**
     * PDP-01..04 — Chi tiết 1 SKU + giá/đơn vị theo ngữ cảnh member. body { product_id } → {...}.
     * Chặn xem SKU ngoài danh mục/giá của member (isolation): chỉ trả nếu có dòng giá.
     */
    async product_detail(arg) {
        arg = arg || {};
        const product_id = Number(arg.product_id || arg.id);
        if (!product_id) throw new Error('Thiếu product_id');
        const ctx = await mctx.fullContext(this.db, this.user, this.context);
        const SalePrice = this._salePrice();
        const rows = await SalePrice.products([['product.id', '=', product_id]], {
            check_availability: true,
            only_priced: true, // chỉ SP có giá mới thuộc danh mục member (chặn xem SP ngoài bảng giá)
            sale_price: ctx.sale_price_id,
            owner: ctx.owner_id,
            limit: 1,
        });
        if (!rows || !rows.length) throw new Error('Sản phẩm không có trong danh mục của bạn');
        const row = rows[0];
        // PDP-01 — bổ sung thông số/mô tả từ bảng product (sale.price.products chỉ trả cột giá/tồn).
        const Product = this.db.getModel('product', this.context);
        const detail = await Product.first([['id', '=', product_id]]);
        if (detail) {
            // Mô tả có thể nhập bằng WYSIWYG (lưu HTML + entity) → chuyển sang text thuần cho App.
            row.description = htmlToText(detail.description);
            row.weight = detail.weight != null ? detail.weight : null;
            row.origin = detail.origin || '';
            row.manufacturer_code = detail.manufacturer_code || '';
            row.barcode = detail.barcode || '';
        }
        // Combo → kèm danh sách thành phần để App hiển thị "trong combo có gì".
        // (Bậc thang `row.tiers` đã được sale.price.products trả sẵn.)
        if (detail && detail.is_combo) {
            const rs = await this.pool.query({
                text: `SELECT c.item AS product_id, p.code, p.name,
                              c.quantity, c.qty_unit, u.display_name AS unit_name
                       FROM product_combo c
                       JOIN product p ON p.id = c.item
                       LEFT JOIN res_unit u ON u.id = c.unit
                       WHERE c.product = $1
                       ORDER BY p.code`,
                values: [product_id],
            });
            row.combo_items = rs.rows.map((r) => ({
                product_id: r.product_id,
                code: r.code,
                name: r.name,
                quantity: r.quantity == null ? 0 : parseFloat(r.quantity),   // ĐVCB
                qty_unit: r.qty_unit == null ? null : parseFloat(r.qty_unit), // theo ĐVT hiển thị
                unit_name: r.unit_name || '',
            }));
        }
        return row;
    }

    /** CAT-01 — Danh mục ngành hàng. body {} → [category...]. */
    async categories() {
        const Category = this.db.getModel('bt.category', this.context);
        // bt_category KHÔNG có cột `name` — danh mục là 3 cấp level1/level2/level3, tên hiển thị
        // do JS ghép SAU khi query. orderBy 'name ASC' đi thẳng vào SQL → 'column "name" does
        // not exist'. Sắp theo đúng 3 cấp; orderBy dạng chuỗi chỉ nhận 1 cột nên dùng mảng.
        const rows = await Category.search([], {
            orderBy: ['level1', 'ASC', 'level2', 'ASC', 'level3', 'ASC'],
        });
        // App đọc `name`, nhưng Category.search chỉ đặt `display_name` (chỉ dropdown() đặt `name`)
        // → shape ở facade, không bắt App biết cấu trúc 3 cấp của bảng.
        return rows.map((r) => ({
            id: r.id,
            name: r.display_name || [r.level1, r.level2, r.level3].filter((l) => l).join(' > '),
            level1: r.level1,
            level2: r.level2,
            level3: r.level3,
        }));
    }
}

module.exports = BtMemberCatalog;

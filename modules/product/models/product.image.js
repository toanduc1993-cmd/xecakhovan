const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { getProvider } = require('../lib/image_storage');
const required = true;

/**
 * product.image — Ảnh sản phẩm (gallery), lưu MinIO (ADR-0003).
 * Đồng bộ ảnh mặc định (is_default) xuống cột product.image để catalog/saleman cũ vẫn đọc được.
 */
class ProductImage extends Model {
    constructor(db) {
        super('product_image', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            product_id: { datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: { model: 'product' } },
            url: { datatype: DATATYPES.STRING, required, label: 'URL' },
            object_key: { datatype: DATATYPES.STRING, label: 'MinIO key' },
            is_default: { datatype: DATATYPES.BOOLEAN, label: 'Ảnh mặc định' },
            sort_order: { datatype: DATATYPES.INTEGER, label: 'Thứ tự' },
            source_type: { datatype: DATATYPES.SHORT_STRING, label: 'Nguồn' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            search: auth.VIEW.id,
            for_product: auth.VIEW.id,
            products_with_images: auth.VIEW.id,
            write: auth.MANAGE.id,
            set_default: auth.MANAGE.id,
            remove: auth.MANAGE.id,
        };
    }

    /** Danh sách ảnh của 1 SKU (mặc định trước, rồi theo thứ tự). body [product_id]. */
    async for_product(productId) {
        return this.search([['product_id', '=', productId]], { orderBy: 'is_default DESC, sort_order ASC, id ASC' });
    }

    /**
     * Danh sách SẢN PHẨM ĐÃ CÓ ẢNH (cho trang quản lý ảnh — để biết SKU nào đã làm ảnh).
     * body { q?, limit?, offset? } → { rows: [{product_id, code, name, image_count, default_url}], total }
     * q: lọc theo mã hoặc tên sản phẩm.
     */
    async products_with_images(arg) {
        arg = arg || {};
        const q = (arg.q || '').trim();
        const limit = Math.min(Number(arg.limit) || 24, 100);
        const offset = Number(arg.offset) || 0;
        const params = [];
        let where = '';
        if (q) {
            params.push(`%${q}%`);
            where = `WHERE (p.code ILIKE $${params.length} OR p.name ILIKE $${params.length})`;
        }
        const totalRs = await this.pool.query({
            text: `SELECT COUNT(DISTINCT i.product_id)::int AS total
                   FROM product_image i JOIN product p ON p.id = i.product_id ${where}`,
            values: params,
        });
        params.push(limit, offset);
        const rs = await this.pool.query({
            text: `SELECT i.product_id, p.code, p.name,
                          COUNT(*)::int AS image_count,
                          MAX(CASE WHEN i.is_default THEN i.url END) AS default_url,
                          MIN(i.url) AS any_url
                   FROM product_image i JOIN product p ON p.id = i.product_id
                   ${where}
                   GROUP BY i.product_id, p.code, p.name
                   ORDER BY p.code
                   LIMIT $${params.length - 1} OFFSET $${params.length}`,
            values: params,
        });
        return {
            total: totalRs.rows[0] ? totalRs.rows[0].total : 0,
            rows: rs.rows.map((r) => ({
                product_id: r.product_id,
                code: r.code,
                name: r.name,
                image_count: r.image_count,
                default_url: r.default_url || r.any_url, // chưa đặt mặc định → lấy tạm 1 ảnh để hiển thị
            })),
        };
    }

    /** Tạo 1 ảnh (dùng bởi upload endpoint sau khi đã putObject lên MinIO). */
    async add(productId, { url, object_key = null, is_default = false, sort_order = 0, source_type = 'upload' }) {
        if (!url) throw new Error('Thiếu URL ảnh');
        // Ảnh đầu tiên của SKU tự động là mặc định.
        const count = await this.count([['product_id', '=', productId]]);
        const makeDefault = is_default || count === 0;
        if (makeDefault) await this._unset_defaults(productId);
        const rec = await this.write({
            product_id: productId, url, object_key,
            is_default: makeDefault, sort_order, source_type,
        });
        if (makeDefault) await this._sync_default(productId);
        return rec;
    }

    /** Đặt 1 ảnh làm mặc định + đồng bộ product.image. body [id]. */
    async set_default(id) {
        const row = await this.findById(id);
        if (!row) throw new Error('Không tìm thấy ảnh');
        await this._unset_defaults(row.product_id);       // gỡ default cũ TRƯỚC (partial unique index)
        await this.write({ id, is_default: true });
        await this._sync_default(row.product_id);
        return { ok: true };
    }

    /** Xoá ảnh: xoá object MinIO + row; nếu là default → chọn ảnh khác làm default. */
    async remove(domains, options = {}) {
        const rows = await this.search(domains, {});
        const productIds = new Set();
        const minio = await getProvider(this.db, this.context);
        for (const r of rows) {
            productIds.add(r.product_id);
            if (minio && r.object_key) {
                try {
                    await minio.removeObject(r.object_key);
                } catch (e) {
                    this.log.warn({ err: e.message, id: r.id }, 'product.image removeObject failed');
                }
            }
        }
        const res = await super.remove(domains, options);
        for (const pid of productIds) await this._sync_default(pid);
        return res;
    }

    async _unset_defaults(productId) {
        await this.pool.query('UPDATE product_image SET is_default = false, updated_at = now() WHERE product_id = $1 AND is_default = true', [productId]);
    }

    /** Đồng bộ cột product.image = URL ảnh mặc định (hoặc null nếu hết ảnh). */
    async _sync_default(productId) {
        const def = await this.first([['product_id', '=', productId], ['is_default', '=', true]]);
        const Product = this.db.getModel('product', this.context);
        await Product.write({ id: productId, image: def ? def.url : null });
    }
}

module.exports = ProductImage;

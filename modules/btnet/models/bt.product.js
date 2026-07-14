const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class BtnetProduct extends Model {
    constructor(db){
        super("product", {
        }, db);
    }
    //this one does not have a table.
    async init(){}
    async sync(){}

    permissions(){
        return {
            read: auth.VIEW.id,
            search_by_sale_price: auth.VIEW.id,
            write: auth.MANAGE,
        }
    }
    async _import(data, orgs){
    }

    async search_by_sale_price(opts){
        const SalePrice = this.db.getModel('sale.price');
        
        const Setting = this.db.getModel('res.setting');
        const sale_price_by_storer = await Setting.readInt('bt.saleman.sale_price.' + opts.owner, 0);
        if (sale_price_by_storer > 0 && opts.sale_price != sale_price_by_storer){
            //chặn ở đây để tránh sử dụng sai bảng giá.
            throw new Error(`Bảng giá của chủ hàng này là ${sale_price_by_storer}, không thể dùng bảng giá khác`);
        }

        const products = await SalePrice.products([], {
            check_availability: false,
            q: opts.q,
            sale_price: opts.sale_price,
            owner: opts.owner,
            offset: opts.offset,
            limit: opts.limit
        });
        const ProductUnit = this.db.getModel('product.units');
        const units = await ProductUnit.search([
            ['product', 'in', products.map(p => p.id)]
        ], {
            includes: ['unit'],
            fields: ['*', 'unit.id', 'unit.name', 'unit.display_name', 'unit.factor', 'unit.rate', 'unit.precision']
        });
        for(let product of products){
            product.units = units.filter(u => u.product == product.id).map(u => {
                return {
                    id: u.unit_id,
                    name: u.unit_name,
                    display_name: u.unit_display_name,
                    factor: u.unit_factor,
                    rate: u.unit_rate,
                    precision: u.unit_precision,
                    price: u.unit_factor * (product.price || product.list_price || 0 ),
                }
            });
        }
        return products;
    }

    /**
     * Danh sách SP BTNET cho App (màn Tồn kho + màn chọn SP khi tạo đơn).
     * opts.sort: 'instock_desc' (màn Tồn kho) · 'name' · mặc định = thứ tự cũ (KHÔNG đổi —
     * màn tạo đơn dùng chung endpoint này).
     */
    async search(domains, opts={}){
        const Product = this.db.getModel('product');
        const StorerUser = this.db.getModel('wh.storer.user', this.context);

        try {
            const custom_fields = ['owner', 'warehouse'];
            domains = [
                ['bt_category.id', '>', 0],
                "|",
                ['is_combo', '=', false],
                ['is_combo', '=', null],
            ].concat(domains || []);
            const owner = domains.find(d => d[0] == 'owner');
            const warehouse = domains.find(d => d[0] == 'warehouse');
            domains = domains.filter(d => !custom_fields.includes(d[0]));

            const DETAIL_OPTS = {
                fields: [
                    "product.id", "product.name",
                    "product.code",
                    "list_price", "default_uom",
                    "uom.display_name", 'uom.factor', 'uom.rate', 'uom.precision'],
                joins: [
                    {to: 'bt.product.category', by: 'id', as: 'bt_category' },
                    {to: "res.unit", by: 'default_uom', as: 'uom'},
                ]
            };

            // Quyền xem tồn (giữ NGUYÊN điều kiện cũ): get_instock + owner + user có quyền chủ hàng.
            let stockCtx = null;
            if (opts.get_instock && owner && (await StorerUser.has_access(owner[2]))){
                const WarehouseUser = this.db.getModel('wh.warehouse.user', this.context);
                let warehouses = await WarehouseUser.mine();
                if (warehouse){
                    warehouses = warehouses.filter(w => w.id == warehouse[2]);
                }
                stockCtx = { owner: owner[2], warehouseIds: warehouses.map(w => w.id) };
            }

            let products;
            if (opts.sort === 'instock_desc' && stockCtx){
                // NGUYÊN TẮC (chống tái diễn): sắp xếp / tổng hợp PHẢI làm trên TOÀN TẬP,
                // TRƯỚC phân trang. Bản cũ tính tồn SAU khi đã cắt trang → DB không thể
                // ORDER BY theo tồn → SP có tồn nằm trang 3/trang 10 không bao giờ nổi lên —
                // sai một cách trông rất hợp lý (cùng lớp bug với "129 đơn · 0đ").
                const all = await Product.search(domains, {
                    q: opts.q,
                    limit: 1000000,
                    fields: ["product.id", "product.name"],
                    joins: [{to: 'bt.product.category', by: 'id', as: 'bt_category' }],
                });
                const stockBy = await this._instock_map(all.map(p => p.id), stockCtx);
                for (const p of all) p._qty = Number(stockBy[p.id] || 0);
                // Tồn giảm dần; bằng nhau → tên (ổn định giữa các trang), rồi id (tie-break tuyệt đối).
                all.sort((a, b) => (b._qty - a._qty)
                    || String(a.name || '').localeCompare(String(b.name || ''), 'vi')
                    || (a.id - b.id));
                const limit = parseInt(opts.limit, 10) > 0 ? parseInt(opts.limit, 10) : 20;
                const offset = parseInt(opts.offset, 10) > 0 ? parseInt(opts.offset, 10) : 0;
                const page = all.slice(offset, offset + limit);
                if (!page.length) return [];
                const detail = await Product.search([['product.id', 'IN', page.map(p => p.id)]], DETAIL_OPTS);
                const byId = {};
                for (const d of detail) byId[d.id] = d;
                // Giữ thứ tự đã sắp; instock giữ NGUYÊN dạng giá trị như count_instock (chuỗi SUM, thiếu → 0).
                products = page.map(p => Object.assign(byId[p.id] || { id: p.id, name: p.name }, {
                    instock: stockBy[p.id] != null ? stockBy[p.id] : 0,
                }));
            } else {
                // Đường MẶC ĐỊNH — thứ tự giữ nguyên như cũ (màn tạo đơn dùng chung endpoint).
                products = await Product.search(domains, Object.assign({
                    q: opts.q,
                    limit: opts.limit,
                    offset: opts.offset,
                }, DETAIL_OPTS, opts.sort === 'name' ? { orderBy: 'product.name ASC' } : {}));
                if (stockCtx){
                    // 1 truy vấn tồn cho CẢ trang (trước đây mỗi SP một lượt — N+1).
                    const stockBy = await this._instock_map(products.map(p => p.id), stockCtx);
                    for (const product of products){
                        product.instock = stockBy[product.id] != null ? stockBy[product.id] : 0;
                    }
                }
            }

            if (stockCtx){
                for (let product of products){
                    if (product.uom_rate != 1){
                        //cần tìm đơn vị cơ bản của nó.
                        const unit = await Product.get_base_unit(product.id);
                        product.uom_display_name = unit.name;
                        product.uom_rate = unit.rate;
                        product.uom_factor = unit.factor;
                        product.uom_precision = unit.precision;
                        product.default_uom = unit.id;
                    }
                }
            }
            return products;
        } catch (error) {
            this.log.error(error.message);
        }
        return [];
    }

    /**
     * {productId: quantity} — CÙNG CÔNG THỨC wh.inventory.count_instock (qty_instock > 0,
     * lọc owner + các kho user được xem), chỉ gom GROUP BY để 1 truy vấn phục vụ cả danh sách.
     * quantity là chuỗi SUM của Postgres (giữ nguyên kiểu như count_instock trả).
     */
    async _instock_map(productIds, { owner, warehouseIds }){
        const out = {};
        const ids = [...new Set((productIds || []).filter((x) => x != null))];
        if (!ids.length) return out;
        const rs = await this.pool.query({
            text: `SELECT i.product, SUM(i.qty_instock) AS quantity
                FROM wh_inventory_line i JOIN wh_location l ON i.location = l.id
                WHERE i.qty_instock > 0 AND i.product = ANY($1) AND i.owner = $2 AND l.warehouse = ANY($3)
                GROUP BY i.product`,
            values: [ids, owner, warehouseIds],
        });
        for (const row of rs.rows) out[row.product] = row.quantity;
        return out;
    }
}

module.exports = BtnetProduct;
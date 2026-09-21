const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class PUSource extends Model {
    constructor(db){
        super("", {
        }, db);
    }
    init(){}
    sync(){}
    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            from_sale: true,
            from_limit: true,
        }
    }

    async count_instock(owner, products, warehouse){
        let sql =  `SELECT i.product, i.owner, SUM(i.qty_instock) as quantity FROM wh_inventory_line i JOIN wh_location l ON i.location = l.id
        WHERE i.qty_instock > 0`;
        let params = [];
        if (owner){
            params.push(owner);
            sql += ` AND i.owner=$${params.length}`;
        }
        if (products){
            params.push(products);
            sql += ` AND i.product = ANY($${params.length})`;
        }
        if (warehouse){
            params.push(warehouse);
            sql += ` AND l.warehouse=$${params.length}`;
        }
        sql += ' GROUP BY i.product, i.owner';
        let rs = await this.pool.query({
            text: sql, values: params
        });
        return rs.rows;
    }
    /**
     * Hàng đang về = SL trên các đơn mua có pu_status.purchasing = true (20/30/40).
     *
     * @param {number} [owner] chủ hàng
     * @param {number[]} [products]
     * @param {number} [exclude_order] bỏ qua một đơn. Dùng khi đang xem chính đơn đó: nếu không
     *   loại ra, SL của nó vừa nằm trong "hàng đang về" vừa nằm trong "SL đề xuất" → tính trùng.
     *   Bỏ trống = giữ nguyên hành vi cũ cho các caller sẵn có.
     */
    async count_purchasing(owner, products, exclude_order){
        let sql =  `SELECT l.product, l.qty_base, o.code as po_code, l.order_id , o.owner as owner
        FROM pu_order_line AS l
        JOIN pu_order AS o ON o.id = l.order_id
        JOIN pu_status AS s ON o.status = s.id`;
        let domains = [['s.purchasing', '=', true]];
        if (products){
            domains.push(['l.product', 'IN', products])
        }
        if (owner){
            domains.push(['o.owner', '=', owner]);
        }
        if (exclude_order){
            domains.push(['o.id', '<>', exclude_order]);
        }
        let where = this.db.utils.evalPrefix(domains);
        sql += ' WHERE ' + where.text;
        let rs = await this.pool.query({
            text: sql,
            values: where.values
        })

        let map = {};
        for(let row of rs.rows){
            if (!map[row.product]){
                map[row.product] = {
                    qty_base: 0, orders: []
                }
            }
            let item = map[row.product];
            item.qty_base += row.qty_base;
            item.orders.push({code: row.po_code, quantity: row.qty_base, owner: row.owner});
        }
        map.raw = rs.rows;
        return map;
    }
    async from_limit(domains){
        const {owner, supplier, warehouse} = domains;
        let params = [];
        let sql = `WITH instock AS (
            SELECT i.product, SUM(i.qty_instock) as quantity, l.warehouse 
            FROM wh_inventory_line i JOIN wh_location l ON i.location = l.id
            WHERE i.qty_instock > 0 ${owner && params.push(owner) ? 'AND i.owner=$' + params.length : ''}
            GROUP BY i.product, l.warehouse)
        SELECT 
            lim.product,
            lim.warehouse,
            u.id as unit,
            product.code as code, product.name as name, u.display_name as unit_name, lim.lower_limit,
            COALESCE(instock.quantity, 0) as instock
        FROM pu_inventory_limit lim
        JOIN product ON product.id = lim.product
        ${ supplier ? 'JOIN product_supplier_product AS ps ON product.id = ps.product' : ''}
        LEFT JOIN res_unit u ON product.default_uom = u.id AND u.rate = 1
        LEFT JOIN instock ON lim.product = instock.product AND lim.warehouse = instock.warehouse
        WHERE lim.lower_limit > COALESCE(instock.quantity, 0) 
        ${warehouse && params.push(warehouse) ? 'AND lim.warehouse=$' + params.length : ''}
        ${supplier && params.push(supplier) ? 'AND ps.supplier=$' + params.length : ''}`;
        let rs = await this.pool.query({
            text: sql, values: params
        });
        let items = rs.rows;
        let purchasing = {};
        if (items.length > 50){
            purchasing = await this.count_purchasing(owner);
        }else{
            purchasing = await this.count_purchasing(owner, items.map(l => l.product));
        }
        for(let l of items){
            l.qty_base = l.lower_limit;
            l.purchasing = purchasing[l.product] || {qty_base: 0, orders: []};
        }
        return {
            items,
            meta: {
                total: items.length,
            }
        }
    }

    async from_sale(domains){
        const {owner, supplier} = domains;
        let _where = [['s.purchase', '=', true]];

        //load all product
        let sql = `SELECT 
            l.product, l.quantity, l.unit, l.qty_base, l.order_id, o.code, product.code as product_code, product.name as product_name,
            u.display_name as unit_name, u.id as unit,
            st.name as owner_name 
        FROM sale_order_line AS l 
        JOIN sale_order AS o ON l.order_id = o.id
        JOIN pu_so_status AS s on o.status = s.id
        JOIN product ON l.product = product.id
        LEFT JOIN wh_storer st ON o.owner = st.id
        LEFT JOIN res_unit u ON product.default_uom = u.id AND u.rate = 1`;
        if (supplier){
            sql += ` JOIN product_supplier_product AS ps ON product.id = ps.product`;
            _where.push(['ps.supplier', '=', supplier]);
        }
        if (owner){
            _where.push(['o.owner', '=', owner]);
        }
        let where = this.db.utils.evalPrefix(_where);
        sql += ' WHERE ' + where.text;
        
        let rs = await this.pool.query({
            text: sql,
            values: where.values
        })
        let products = {};
        for(let r of rs.rows){
            if (!products[r.product]){
                products[r.product] = {
                    product: r.product,
                    code: r.product_code,
                    name: r.product_name,
                    unit: r.unit,
                    unit_name: r.unit_name,
                    qty_base: 0,
                    orders: []
                }
            }
            let item = products[r.product];
            item.qty_base += r.qty_base;
            item.orders.push({id: r.order_id, code: r.code, quantity: r.qty_base, owner_name: r.owner_name});
        }
        let items = Object.values(products);
        let instocks = [];
        let purchasing = {};
        if (items.length > 50){
            instocks = await this.count_instock(owner);
            purchasing = await this.count_purchasing(owner);
        }else{
            instocks = await this.count_instock(owner, items.map(l => l.product));
            purchasing = await this.count_purchasing(owner, items.map(l => l.product));
        }

        for(let l of items){
            let ins = instocks.find(i => i.product == l.product);
            l.instock = ins ? ins.quantity : 0;
            l.purchasing = purchasing[l.product] || {qty_base: 0, orders: []};
        }
        items = items.filter(l => l.qty_base > l.instock);
        return {
            items,
            meta: {
                total: items.length,
            }
        }
    }

    async from_sale_detail(domains){
        const {owner, supplier} = domains;
        let _where = [['s.purchase', '=', true]];

        //load all product
        let sql = `SELECT 
            l.product, l.quantity, l.unit, l.qty_base, l.order_id, o.code, product.code as product_code, product.name as product_name,
            u.display_name as unit_name, u.id as unit,
            st.name as owner_name,
            o.owner as owner_id,
            o.expected_delivery as expected_delivery
        FROM sale_order_line AS l 
        JOIN sale_order AS o ON l.order_id = o.id
        JOIN pu_so_status AS s on o.status = s.id
        JOIN product ON l.product = product.id
        LEFT JOIN wh_storer st ON o.owner = st.id
        LEFT JOIN res_unit u ON product.default_uom = u.id AND u.rate = 1`;
        if (supplier){
            sql += ` JOIN product_supplier_product AS ps ON product.id = ps.product`;
            _where.push(['ps.supplier', '=', supplier]);
        }
        if (owner){
            _where.push(['o.owner', '=', owner]);
        }
        let where = this.db.utils.evalPrefix(_where);
        sql += ' WHERE ' + where.text;
        
        let rs = await this.pool.query({
            text: sql,
            values: where.values
        })
        let products = {};
        let items = [];
        for(let r of rs.rows){
            if (!products[r.product]){
                products[r.product] = {
                    total: r.qty_base
                }
            }else{
                products[r.product].total += r.qty_base;
            }
            items.push({
                product: r.product,
                code: r.product_code,
                name: r.product_name,
                unit: r.unit,
                unit_name: r.unit_name,
                qty_base: r.qty_base,
                order_id: r.order_id,
                order_code: r.code,
                order_quantity: r.qty_base,
                owner_name: r.owner_name,
                owner_id: r.owner_id,
                expected_delivery: r.expected_delivery,
            });
        };
        let keys = Object.keys(products);
        let instocks = [];
        let purchasing = {};
        if (keys.length > 50){
            instocks = await this.count_instock(owner);
            purchasing = await this.count_purchasing(owner);
        }else{
            instocks = await this.count_instock(owner, keys);
            purchasing = await this.count_purchasing(owner, keys);
        }
        for(let l of items){
            let ins = instocks.find(i => i.product == l.product && i.owner == l.owner_id);
            l.instock = ins ? ins.quantity : 0;
            let pur_orders = purchasing.raw.filter(p => p.owner == l.owner_id && p.product == l.product)
                                           .map(o => {
                                                return {code: o.po_code, quantity: o.qty_base}
                                            });
            l.purchasing = {
                qty_base: pur_orders.reduce((prev, item) => { return prev + item.quantity}, 0),
                orders: pur_orders
            }
            l.total = items.reduce((s, item) => {
                return s + ((item.product == l.product && item.owner_id == l.owner_id) ? l.qty_base : 0)
            }, 0)
        }
        items = items.filter(l => {
            return l.total > l.instock;
        });
        return {
            items,
            meta: {
                total: items.length,
            }
        }
    }
}

module.exports = PUSource;
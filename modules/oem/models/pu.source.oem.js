const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');

class PUSourceOEM extends Model {
    constructor(db){
        super("vw_pu_source_oem", {
            owner: {relationship: {model: 'wh.storer'}, label: "Chủ hàng"},
            supplier: {relationship: {model: 'product.supplier'}, label: "Nhà cung cấp"},
            product: {relationship: {model: 'product'}, label: "Sản phẩm"},
            code: {datatype: DATATYPES.STRING, label: "Mã đơn hàng"},
            reference: {datatype: DATATYPES.STRING, label: "Mã tham chiếu"},
            expected_delivery: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày dự kiến"},
        }, db);
    }
    _view_sql(){
        return `${this.tableName} AS
        SELECT 
            m.material as product, 
            l.qty_base * m.quantity / m.finished_qty as quantity, 
            l.qty_base * m.quantity / m.finished_qty as qty_base, 
            l.qty_base * m.quantity * m.attrition / (100 * m.finished_qty) as attrition, 
            l.order_id, 
            o.code, 
            product.code as product_code, 
            product.name as product_name,
            u.display_name as unit_name, 
            u.id as unit,
            st.name as owner_name,
            o.owner as owner,
            o.expected_delivery as expected_delivery,
            product.cogs as cogs,
            fp.code as ordered_product_code,
            fp.name as ordered_product_name,
            m.attrition as attrition_rate,
            o.reference as reference,
            u.precision as unit_precision
        FROM pu_order_line AS l
        JOIN pu_order AS o ON l.order_id = o.id
        LEFT JOIN oem_bill_of_materials AS m ON l.product = m.product
        JOIN product ON m.material = product.id
        JOIN product fp ON l.product = fp.id
        LEFT JOIN wh_storer st ON o.owner = st.id
        LEFT JOIN res_unit u ON product.default_uom = u.id AND u.rate = 1
        JOIN pu_status s ON o.status = s.id
        WHERE o.type = 'OEM' AND s.can_buy_material = True`;
    }
    async init(){
        return this.pool.query('CREATE VIEW ' + this._view_sql());
    }
    async _drop(){
        return this.pool.query('DROP VIEW IF EXISTS '+this.tableName+' CASCADE');
    }
    async sync(){
        return this.pool.query('CREATE OR REPLACE VIEW ' + this._view_sql());
    }
    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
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
    async count_purchasing(owner, products){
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

    async search(domains, opts){
        const owner = false;
        let options = {
            joins: [],
            order_by: ['product', 'desc']
        };
        let domain_sup = domains.find(d => d[0] == 'vw_pu_source_oem.supplier' || d[0] == 'supplier')
        if (domain_sup){
            options.joins.push({
                to: 'supplier.product', as: 'sp', by: 'product', column: 'product'
            })
            domain_sup[0] = 'sp.supplier';
        }
        let rs = await super.search(domains, options);
        let products = {};
        let items = [];
        for(let r of rs){
            if (!products[r.product]){
                products[r.product] = {
                    total: r.qty_base,
                    attrition: r.attrition,
                    info: r,
                    orders: []
                }
            }else{
                products[r.product].total += r.qty_base;
                products[r.product].attrition += r.attrition;
            }

            let product_order = products[r.product].orders.find(o => o.order_reference == r.reference);
            if (product_order){
                product_order.order_quantity += r.qty_base;
                product_order.select_quantity = core.utils.round(product_order.order_quantity, r.unit_precision || 2)
            }else{
                products[r.product].orders.push({
                    order_quantity: r.qty_base,
                    ordered_product_code: r.ordered_product_code,
                    ordered_product_name: r.ordered_product_name,
                    order_reference: r.reference,
                    expected_delivery: r.expected_delivery,
                    select_quantity: core.utils.round(r.qty_base, r.unit_precision || 2),
                })
            }
            items.push({
                product: r.product,
                code: r.product_code,
                name: r.product_name,
                cogs: r.cogs,
                unit: r.unit,
                unit_name: r.unit_name,
                qty_base: r.qty_base,
                attrition: r.attrition,
                attrition_rate: r.attrition_rate,
                owner_name: r.owner_name,
                owner: r.owner,
                //expected_delivery: r.expected_delivery,
                orders: [{
                    order_id: r.order_id,
                    order_code: r.code,
                    order_quantity: r.qty_base,
                    ordered_product_code: r.ordered_product_code,
                    ordered_product_name: r.ordered_product_name,
                    order_reference: r.reference,
                    expected_delivery: r.expected_delivery,
                    select_quantity: core.utils.round(r.qty_base, r.unit_precision || 2),
                }]
            });
        };
        let keys = Object.keys(products);
        let instocks = [];
        let purchasing = {};
        if (keys.length > 50){
            //instocks = await this.count_instock(owner);
            purchasing = await this.count_purchasing(owner);
        }else{
            //instocks = await this.count_instock(owner, keys);
            purchasing = await this.count_purchasing(owner, keys);
        }
        if (opts.group_product){
            items = [];
            for(let key of keys){
                let r = products[key].info;
                items.push({
                    product: r.product,
                    code: r.product_code,
                    name: r.product_name,
                    cogs: r.cogs,
                    unit: r.unit,
                    unit_name: r.unit_name,
                    qty_base: products[key].total,
                    attrition: products[key].attrition,
                    orders: products[key].orders,
                    owner_name: r.owner_name,
                    owner: r.owner,
                    //expected_delivery: r.expected_delivery,
                    attrition_rate: r.attrition_rate,
                })
            }
        }

        for(let l of items){
            l.qty_original = l.qty_base;
            //let ins = instocks.find(i => i.product == l.product && i.owner == l.owner);
            //l.instock = ins ? ins.quantity : 0;
            let pur_orders = purchasing.raw.filter(p => p.owner == l.owner && p.product == l.product)
                                           .map(o => {
                                                return {code: o.po_code, quantity: o.qty_base}
                                            });
            l.purchasing = {
                qty_base: pur_orders.reduce((prev, item) => { return prev + item.quantity}, 0),
                orders: pur_orders
            }
            l.total = items.reduce((s, item) => {
                return s + ((item.product == l.product && item.owner == l.owner) ? l.qty_base : 0)
            }, 0)
        }
        return items;
    }
}

module.exports = PUSourceOEM;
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
            l.product,
            l.quantity,
            l.quantity as qty_base,
            l.quantity * l.attrition / 100 as attrition, 
            product.code as product_code, 
            product.name as product_name,
            u.display_name as unit_name, 
            u.id as unit,
            st.name as owner_name,
            l.owner as owner,
            product.cogs as cogs,
            l.attrition as attrition_rate,
            l.plan_code as reference,
            u.precision as unit_precision,
            l.qty_ordered,
            l.id,
            product.purchasable as product_purchasable
        FROM oem_order AS l
        JOIN product ON l.product = product.id
        LEFT JOIN wh_storer st ON l.owner = st.id
        LEFT JOIN res_unit u ON l.unit = u.id`;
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

    async count_purchase(ids){
        let sql =  `SELECT 
            SUM(l.qty_base) as quantity,
            m.oem_order_id as id
        FROM pu_order_line AS l
        JOIN oem_order_map AS m ON l.id = m.po_line
        JOIN pu_order AS o ON o.id = l.order_id
        `;
        let domains = [['o.status', '<>', 90]];
        if (ids){
            domains.push(['m.oem_order_id', 'IN', ids])
        }
        let where = this.db.utils.evalPrefix(domains);
        sql += ' WHERE ' + where.text + ' GROUP BY m.oem_order_id';
        let rs = await this.pool.query({
            text: sql,
            values: where.values
        })
        let map = {};
        for(let row of rs.rows){
            if (!map[row.id]){
                map[row.id] = {
                    quantity: 0
                }
            }
            let item = map[row.id];
            item.quantity += row.quantity;
        }
        return map;
    }

    async search(domains, opts){
        const owner = false;
        let options = {
            joins: [],
            order_by: ['product', 'desc']
        };
        let domain_sup = domains.find(d => d[0] == 'vw_pu_source_oem.supplier' || d[0] == 'supplier');
        let domain_owner = domains.find(d => d[0] == 'vw_pu_source_oem.owner' || d[0] == 'owner');
        if (domain_sup){
            options.joins.push({
                to: 'supplier.product', as: 'sp', by: 'product', column: 'product'
            })
            domain_sup[0] = 'sp.supplier';
            if (domain_owner && domain_owner[2]){
                domains.push(['sp.owner', '=', domain_owner[2]]);    
            }else{
                domains.push(['sp.owner', '=', 'NULL']);
            }
        }
        const Storer = this.db.getModel('wh.storer');
        if (!Storer.can_user_view_all(this.user)){
            options.joins.push({to: 'wh.storer.user', as: 'owneruser', by: 'owner', column: 'storer'});
            domains.push(['owneruser.party', '=', this.user.party_id]);
        }
        
        let rs = await super.search(domains, options);
        let purchased = await this.count_purchase(rs.map(item => item.id));

        let items = [];
        let products = {};
        items = rs.map(r => {
            let qty_ordered = purchased[r.id] ? purchased[r.id].quantity : 0;
            let item = {
                product: r.product,
                code: r.product_code,
                name: r.product_name,
                cogs: r.cogs,
                unit: r.unit,
                unit_name: r.unit_name,
                qty_base: r.qty_base - qty_ordered,
                attrition: r.attrition,
                attrition_rate: r.attrition_rate,
                owner_name: r.owner_name,
                owner: r.owner,
                total: r.quantity,
                qty_original: r.quantity,
                qty_ordered,
                reference: r.reference,
                id: r.id,
                product_purchasable: r.product_purchasable,
            }

            //issue #7112
            if (qty_ordered >= r.qty_base){
                //hide this item from display list.
                return false;
            }

            let key = [item.owner, item.product, item.attrition_rate].join("-");
            let product = products[key];
            if (product){
                product.orders.push(item);
                product.total += item.total;
                product.qty_base += item.qty_base;
                product.attrition += item.attrition;
                product.qty_original += item.qty_original;
                product.qty_ordered += item.qty_ordered;
            }else{
                products[key] = Object.assign({}, item);
                products[key].orders = [item];
            }
            return item;
        });
        return Object.values(products);
    }
}

module.exports = PUSourceOEM;
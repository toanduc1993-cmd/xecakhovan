const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../../purchase/auth');

/**
 * Bao cao nhap hang cho don mua hang thanh pham
 */

class OEMReport01 extends Model {
    constructor(db){
        super("vw_oem_report01", {
            order_id: {relationship: {model: 'pu.order'}, label: "Đơn mua"},
            product: {relationship: {model: 'product'}, label: "Sản phẩm"},
            unit: {relationship: {model: 'res.unit'}, label: "Đơn vị"},
            quantity: {datatype: DATATYPES.INTEGER, label: "Số lượng"},
            qty_remain: {datatype: DATATYPES.INTEGER, label: "Số lượng còn lại (DVCB)"},
            qty_received_base: {datatype: DATATYPES.INTEGER, label: "Số lượng nhập"},
        }, db);
    }
    _view_sql(){
        return `${this.tableName} AS
        SELECT 
            l.order_id as order_id,
            l.product as product,
            l.unit as unit,
            SUM(l.quantity) as quantity, 
            COALESCE(SUM(invl.qty_approved), 0) AS qty_received_base,
            SUM(l.qty_base - COALESCE(invl.qty_approved, 0)) as qty_remain
        FROM pu_order_line AS l
        LEFT JOIN 
            (SELECT pl.purchase_order, il.order_line_id, SUM(il.qty_approved) as qty_approved FROM wh_inventory_line il
            JOIN pu_liability pl ON pl.inventory = il.inventory
            WHERE il.status=3 GROUP BY pl.purchase_order, il.order_line_id)
            AS invl ON invl.order_line_id = l.id
        GROUP BY l.order_id, l.product, l.unit`;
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
    async search(domains, opts){
        let options = Object.assign({
            includes: [],
            fields: ['*'],
            joins: [],
        }, opts);
        
        const Unit = this.db.getModel('res.unit');

        //make sure there is unit information
        let unit_as = null;
        if (options.includes.includes('unit')){
            unit_as = 'unit';
        }else{
            let join = options.joins.find(j => j.to == 'res.unit');
            if (join){
                unit_as = join.as
            }
        }
        if (unit_as == null){
            options.includes.push('unit');
            unit_as = 'unit';
        }
        if (!options.fields.includes[unit_as+'.factor']){
            options.fields.push(unit_as+'.factor');
        }
        if (!options.fields.includes[unit_as+'.rate']){
            options.fields.push(unit_as+'.rate');
        }
        let rs = await super.search(domains, options);
        for(let r of rs){
            //convert qty_received to quantity in unit
            r.qty_received = await Unit.to_unit_quantity({
                rate: r[unit_as+'_rate'],
                factor: r[unit_as+'_factor'],
            }, r.qty_received_base);
            r.qty_remain = r.quantity - r.qty_received;
        };
        return rs;
    }
}

module.exports = OEMReport01;
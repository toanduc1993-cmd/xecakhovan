const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../../purchase/auth');
const utils = require('template-core/db/utils');
const moment = require('moment');
const { escapeIdentifier } = require('pg-format');

/**
 * Bao cao nhap hang cho don mua hang thanh pham
 */
class OEMReport02 extends Model {
    constructor(db){
        super("vw_oem_report02", {
            order_id: {relationship: {model: 'pu.order'}, label: "Đơn mua"},
            product: {relationship: {model: 'product'}, label: "Sản phẩm"},
            unit: {relationship: {model: 'res.unit'}, label: "Đơn vị"},
            quantity: {datatype: DATATYPES.INTEGER, label: "Số lượng"},
            qty_remain: {datatype: DATATYPES.INTEGER, label: "Số lượng còn lại (DVCB)"},
            qty_received_base: {datatype: DATATYPES.INTEGER, label: "Số lượng nhập"},
            receive_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày nhập"},
        }, db);
    }
    _view_sql(){
        //neu khong join voi pu_liability thi co the se join nham voi phieu nhap khong phai
        //cua don mua.
        return `vw_inv_received_with_date AS
        SELECT 
            invl.id,
            invl.order_line_id,
            pl.purchase_order,
            invl.qty_approved AS qty_received_base,
            date_trunc('day', invl.receive_date at time zone 'Asia/Ho_Chi_Minh') as receive_date
        FROM wh_inventory_line invl
        INNER JOIN pu_liability pl ON pl.inventory = invl.inventory
        WHERE invl.status = 3`;
    }

    async init(){
        return this.sync();
    }
    async _drop(){
        return this.pool.query('DROP VIEW IF EXISTS vw_inv_received_with_date CASCADE');
    }
    async sync(){
        return this.pool.query('CREATE OR REPLACE VIEW ' + this._view_sql());

    }
    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
        }
    }

    async _search(domains, options, extra) {
        let field = this.tableName + '.*';
        options = options || {};
        if (options.order_by) {
            options.orderBy = options.order_by;
        }
        extra = extra || {}
        if (extra.select) {
            field = extra.select;
        } else {
            field = this._create_select_fields(options);
        }
        //lay receive date tu trong domain ra.
        let date = moment().add(1, 'days').format("YYYY-MM-DD");
        if (options.inv_date_field){
            let domain = domains.find(d => d[0] == options.inv_date_field && d[1] == "<=");
            if (domain){
                date = moment(domain[2]).toISOString();
            }
        }
        //neu co truong tim kiem trung va model co dinh nghia danh sach cac truong de tim kiem
        if (options.q && this._query_search_fields) {
            for (let i = 0; i < this._query_search_fields.length - 1; i++) {
                domains.push("|");
            }
            for (let f of this._query_search_fields) {
                domains.push([f, 'ILIKE', options.q]);
            }
        }
        //make sure all field in domains has table name to avoid name ambigious
        for (let domain of domains) {
            if (Array.isArray(domain)) {
                if (domain[0].indexOf('.') < 0) {
                    domain[0] = this.tableName + '.' + domain[0];
                }
            }
        }
        let sql = utils.evalPrefix(domains);
        let where = sql.text;
        sql.values.push(date);
        const dateIdx = sql.values.length;
        sql.text = `SELECT ${field} FROM
        (SELECT
            l.order_id as order_id,
            l.product as product,
            l.unit as unit,
            SUM(l.quantity) as quantity,
            COALESCE(SUM(invl.qty_approved), 0) AS qty_received_base,
            SUM(l.qty_base - COALESCE(invl.qty_approved, 0)) as qty_remain
            FROM pu_order_line AS l
            JOIN pu_order AS po ON l.order_id = po.id
            LEFT JOIN
                (SELECT purchase_order, order_line_id, SUM(qty_received_base) as qty_approved FROM vw_inv_received_with_date
                WHERE receive_date <= $${dateIdx}
                GROUP BY purchase_order, order_line_id) AS invl ON invl.order_line_id = l.id
            WHERE po.completed_date IS NULL OR po.completed_date > $${dateIdx}
            GROUP BY l.order_id, l.product, l.unit) AS ${this.tableName}`;
        if (options.includes) {
            for (let column of options.includes) {
                let _col = this.fields[column];
                if (_col && _col.relationship) {
                    let field = _col.relationship.field || 'id';
                    sql.text += ` LEFT JOIN ${_col.relationship.to} AS ${column} ON ${this.tableName}.${column} = ${column}.${field}`
                }
            }
        }
        if (options.joins) {
            let {text, values} = this._create_join(options.joins, sql.values);
            sql.text += text;
            sql.values = values;
        }
        sql.text += ` WHERE ${where}`;
        if (options.groupby) {
            if (Array.isArray(options.groupby)) {
                sql.text += ` GROUP BY ${options.groupby.map(c => escapeIdentifier(c)).join(',')}`;
            } else {
                sql.text += ` GROUP BY ${escapeIdentifier(options.groupby)}`;
            }
        }
        
        sql.text += this._create_order_by(options.orderBy);

        if (options.limit && options.limit > 0) {
            sql.text += ` LIMIT $${sql.values.length + 1}`;
            sql.values.push(options.limit);
        }
        if (options.offset && options.offset > 0) {
            sql.text += ` OFFSET $${sql.values.length + 1}`;
            sql.values.push(options.offset);
        }
        if (options._no_log !== true) {
            this.log.debug(sql, "sql");
        }
        let pool = options._client || this.pool;
        let result = await pool.query(sql);
        return result.rows;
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

module.exports = OEMReport02;
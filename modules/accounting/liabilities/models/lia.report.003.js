const core = require('template-core');
const utils = require('template-core/db/utils');
const { DATATYPES, Model } = core.models;
const moment = require('moment');

const auth = require('../auth');
const required = true;
/**
 * Chi tiết cho báo cáo btcom
 */
class LiaReport003 extends Model {
    constructor(db) {
        super("sale_liability", {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: "ID" },
            code: { datatype: DATATYPES.SHORT_STRING, required, label: "Mã" },
            amount: { datatype: DATATYPES.FLOAT, required, label: "Giá trị" },
            collected_amount: { datatype: DATATYPES.FLOAT, required, label: "Đã trả", default: 0 },
            status: { datatype: DATATYPES.SMALLINT, required, label: "Trạng thái" },
            notes: { datatype: DATATYPES.TEXT, label: "Ghi chú" },
            effective_date: { datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày chứng từ" },
            first_deliver_time: { datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày giao hàng đầu tiên" },
            sale_order: { datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: { model: 'sale.order', ondelete: "CASCADE", label: 'code' } },
            inventory: { datatype: DATATYPES.INTEGER, required, label: 'Phiếu xuất/nhập', relationship: { model: 'wh.inventory', ondelete: "CASCADE", label: 'code' } },
            owner: { datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            age: { datatype: DATATYPES.INTEGER, label: "Tuổi nợ" },
        }, db);
        this.name = "lia.report.003";
    }
    async init() {
    }
    async _drop() {
    }
    async sync() {
    }

    async _search(domains, options={}) {
        if (options.order_by !== undefined) {
            options.orderBy = options.order_by;
        }
        let _domains = domains.filter(d => d[0] != 'effective_date' && d[0] != 'vw_acc_report_btcom.effective_date');
        let where;
        let end_date = domains.find(d => (d[0] == 'effective_date' || d[0] == 'vw_acc_report_btcom.effective_date') && d[1] == '<=');
        if (!end_date) {
            throw new Error('Invalid domain');
        }
        end_date = moment(end_date[2]).toDate();

        //Tìm số đầu kỳ.
        where = utils.evalPrefix(_domains, [end_date]);
        const sql = {
            text: `WITH 
            t2 AS (
                SELECT
                    t11.sale_liability,
                    SUM(t11.amount) AS amount
                FROM lia_customer_payment_detail t11
                JOIN lia_customer_payment t12 ON t11.payment = t12.id
                WHERE t12.deleted = false AND t12.effective_date <= $1
                GROUP BY t11.sale_liability
            ),
            t3 AS (
                SELECT 
                    inventory,
                    SUM(subtract_amount) as amount
                FROM sale_order_return
                WHERE status <> 2
                GROUP BY inventory
            ),
            ${this.tableName} AS
            (SELECT 
                t1.id,
                t1.code,
                t1.amount,
                COALESCE(t2.amount, 0) + COALESCE(t3.amount, 0) as collected_amount,
                t1.amount - COALESCE(t2.amount, 0) - COALESCE(t3.amount, 0) as debt,
                t1.status,
                t1.notes,
                t1.effective_date,
                t1.first_deliver_time,
                t1.sale_order,
                t1.inventory,
                t1.owner,
                ($1::date - t1.first_deliver_time::date) as age
            FROM sale_liability t1
            LEFT JOIN t2 ON t1.id = t2.sale_liability
            LEFT JOIN t3 ON t1.inventory = t3.inventory
            WHERE t1.effective_date <= $1)
            SELECT 
                ${this._create_select_fields(options)}
            FROM ${this.tableName}`,
            values: where.values
        };
        if (options.joins) {
            let { text, values } = this._create_join(options.joins, sql.values);
            sql.text += text;
            sql.values = values;
        }
        sql.text += ` WHERE ${where.text}`;
        sql.text += this._create_order_by(options.orderBy);
        if (options.limit && options.limit > 0) {
            sql.text += ` LIMIT $${sql.values.length + 1}`;
            sql.values.push(options.limit);
        }
        if (options.offset && options.offset > 0) {
            sql.text += ` OFFSET $${sql.values.length + 1}`;
            sql.values.push(options.offset);
        }
        const a = await this.pool.query(sql);
        let items = a.rows.map(r => {
            r.end_date = end_date;
            return r;
        })
        return items;
    }

    async count(domains, options) {
        let _domains = domains.filter(d => d[0] != 'effective_date' && d[0] != 'vw_acc_report_btcom.effective_date');
        let where;
        let end_date = domains.find(d => (d[0] == 'effective_date' || d[0] == 'vw_acc_report_btcom.effective_date') && d[1] == '<=');
        if (!end_date) {
            throw new Error('Invalid domain');
        }
        end_date = moment(end_date[2]).toDate();

        //Tìm số đầu kỳ.
        where = utils.evalPrefix(_domains, [end_date]);
        const sql = {
            text: `WITH 
            t2 AS (
                SELECT
                    t11.sale_liability,
                    SUM(t11.amount) AS amount
                FROM lia_customer_payment_detail t11
                JOIN lia_customer_payment t12 ON t11.payment = t12.id
                WHERE t12.deleted = false AND t12.effective_date <= $1
                GROUP BY t11.sale_liability
            ),
            ${this.tableName} AS
            (SELECT 
                t1.id,
                t1.code,
                t1.amount,
                COALESCE(t2.amount, 0) as collected_amount,
                t1.amount - COALESCE(t2.amount, 0) as debt,
                t1.status,
                t1.notes,
                t1.effective_date,
                t1.first_deliver_time,
                t1.sale_order,
                t1.inventory,
                t1.owner,
                ($1::date - t1.first_deliver_time::date) as age
            FROM sale_liability t1
            LEFT JOIN t2 ON t1.id = t2.sale_liability
            WHERE t1.effective_date <= $1)
            SELECT 
                COUNT(*) as total
            FROM ${this.tableName}`,
            values: where.values
        };
        if (options.joins) {
            let { text, values } = this._create_join(options.joins, sql.values);
            sql.text += text;
            sql.values = values;
        }
        sql.text += ` WHERE ${where.text}`;
        const a = await this.pool.query(sql);
        return parseInt(a.rows[0].total);
    }

    permissions() {
        return {
            read: auth.VIEW,
            write: false,
        }
    }
}

module.exports = LiaReport003;
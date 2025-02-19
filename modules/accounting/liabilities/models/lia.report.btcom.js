const core = require('template-core');
const utils = require('template-core/db/utils');
const {DATATYPES, Model} = core.models;
const moment = require('moment');

const auth = require('../auth');
const required = true;
/**
 */
class LiaReportBtcom extends Model {
    constructor(db){
        super("vw_acc_report_btcom", {
            sale_order: {datatype: DATATYPES.STRING, label: 'Mã chứng từ'},
            customer: {datatype: DATATYPES.INTEGER, label: 'Khách hàng'},
            owner: {datatype: DATATYPES.INTEGER, label: 'Chủ hàng'},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày chứng từ'},
            first_deliver_time: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày giao hàng'},
            end_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày cuối'},
            amount: {datatype: DATATYPES.FLOAT, label: 'Phát sinh trong kỳ'},
            debt: {datatype: DATATYPES.FLOAT, label: 'Còn nợ'},
            payment: {datatype: DATATYPES.FLOAT, label: 'Thanh toán trong kỳ'},
            overdue: {datatype: DATATYPES.FLOAT, label: 'Công nợ đến hạn'},
            prev_debt: {datatype: DATATYPES.FLOAT, label: 'Nợ đầu kỳ'},
            overdue_days: {datatype: DATATYPES.INTEGER, label: 'Số ngày quá hạn'},
            order_codes_str: {datatype: DATATYPES.STRING, label: 'Diễn giải'},
            overdue_codes_str: {datatype: DATATYPES.STRING, label: 'Diễn giải quá hạn'},
            debt_codes_str: {datatype: DATATYPES.STRING, label: 'Diễn giải còn nợ'},
        }, db);
        this.name = "lia.report.btcom";
    }
    async init(){
    }
    async _drop(){
    }
    async sync(){
    }

    async _search(domains, options){
        let _domains = domains.filter(d => d[0] != 'effective_date' && d[0] != 'vw_acc_report_btcom.effective_date');
        let where;

        let date_domain = domains.find(d => (d[0] == 'effective_date' || d[0] == 'vw_acc_report_btcom.effective_date') && d[1] == '>=');
        let start_date;
        if (!date_domain){
            throw new Error('Invalid domain input. effective_date is missing');
        }else{
            start_date = moment(date_domain[2]).toDate();
        }
        let end_date = domains.find(d => (d[0] == 'effective_date' || d[0] == 'vw_acc_report_btcom.effective_date') && d[1] == '<=');
        if (!end_date){
            throw new Error('Invalid domain');
        }
        end_date = moment(end_date[2]).toDate();

        //Tìm số đầu kỳ.
        where = utils.evalPrefix(_domains, [start_date, end_date]);
        const sql = {
            text: `WITH 
            t2 AS (
                SELECT
                    t11.sale_liability,
                    SUM(CASE WHEN t12.effective_date < $1 THEN t11.amount ELSE 0 END) as prev_amount,
                    SUM(CASE WHEN t12.effective_date >= $1 THEN t11.amount ELSE 0 END) as amount
                FROM lia_customer_payment_detail t11
                JOIN lia_customer_payment t12 ON t11.payment = t12.id
                WHERE t11.order_id > 0 AND t12.deleted = false AND t12.effective_date <= $2
                GROUP BY t11.sale_liability
            ),
            t3 AS (
                SELECT 
                    inventory,
                    SUM(CASE WHEN effective_date < $1 THEN subtract_amount ELSE 0 END) as prev_amount,
                    SUM(CASE WHEN effective_date >= $1 THEN subtract_amount ELSE 0 END) as amount
                FROM sale_order_return
                WHERE status <> 2
                GROUP BY inventory
            ),
            t4 AS (
                SELECT
                    t43.customer,
                    SUM(CASE WHEN t12.effective_date < $1 THEN t11.amount ELSE 0 END) as prev_deposit_amount,
                    SUM(CASE WHEN t12.effective_date >= $1 THEN t11.amount ELSE 0 END) as deposit_amount
                FROM lia_customer_payment_detail t11
                JOIN lia_customer_payment t12 ON t11.payment = t12.id
                JOIN sale_order t43 ON t11.order_id = t43.id
                WHERE t11.order_id > 0 AND t11.sale_liability = 0 AND t12.deleted = false AND t12.effective_date <= $2
                GROUP BY t43.customer
            ),
            ${this.tableName} AS
            (SELECT 
                r1.customer,
                (CASE WHEN t1.effective_date < $1 THEN t1.amount ELSE 0 END) - COALESCE(t2.prev_amount, 0) - COALESCE(t3.prev_amount, 0) as prev_debt,
                (CASE WHEN t1.effective_date >= $1 THEN t1.amount ELSE 0 END) - COALESCE(t3.amount, 0) as amount,
                COALESCE(t2.amount, 0) as payment,
                CASE WHEN t1.effective_date >= $1 THEN r1.code ELSE NULL END as sale_order_code,
                r1.code as so_code,
                t1.first_deliver_time,
                ($2::date - t1.first_deliver_time::date) - 30 as overdue_days,
                t1.amount - COALESCE(t2.amount + t2.prev_amount, 0) - COALESCE(t3.prev_amount + t3.amount, 0) as debt,
                t1.owner
            FROM sale_liability t1
            JOIN sale_order r1 ON t1.sale_order = r1.id
            LEFT JOIN t2 ON t1.id = t2.sale_liability
            LEFT JOIN t3 ON t1.inventory = t3.inventory
            WHERE 
                t1.status <> 90
                AND t1.effective_date <= $2
                AND NOT (t1.status = 20 AND t1.updated_at <= $1)
            )
            SELECT 
                c.code as customer_code, 
                c.name as customer_name, 
                SUM(prev_debt - COALESCE(prev_deposit_amount, 0)) as prev_debt,
                SUM(amount) as amount,
                SUM(payment + COALESCE(t4.deposit_amount, 0)) as payment,
                SUM(prev_debt + amount - payment - COALESCE(t4.deposit_amount, 0)) as debt,
                SUM(debt) FILTER (WHERE overdue_days > 0) as overdue,
                MAX(overdue_days) FILTER (WHERE debt > 0 AND overdue_days > 0) as overdue_days,
                MIN(first_deliver_time) FILTER (WHERE debt > 0 AND overdue_days > 0) as first_deliver_time,
                ARRAY_AGG(sale_order_code) FILTER (WHERE sale_order_code IS NOT NULL ) as order_codes,
                ARRAY_AGG(so_code) FILTER (WHERE debt > 0 AND overdue_days > 0 ) as overdue_order_codes,
                ARRAY_AGG(so_code) FILTER (WHERE debt > 0 ) as debt_order_codes
            FROM ${this.tableName}
            JOIN wh_customer c ON ${this.tableName}.customer = c.id
            LEFT JOIN t4 ON ${this.tableName}.customer = t4.customer
            WHERE NOT (prev_debt = 0 AND amount = 0 AND payment = 0) AND ${where.text}
            GROUP BY c.id`,
            values: where.values
        };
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
            if (r.order_codes){
                r.order_codes_str = r.order_codes.join(', ');
            }else{
                r.order_codes_str = null;
            }
            r.overdue_codes_str = r.overdue_order_codes ? r.overdue_order_codes.join(', ') : null;
            r.debt_codes_str = r.debt_order_codes ? r.debt_order_codes.join(', ') : null;
            return r;
        })
        return items;
    }

    async count(domains, options){
        let _domains = domains.filter(d => d[0] != 'effective_date' && d[0] != 'vw_acc_report_btcom.effective_date');
        let where;

        let date_domain = domains.find(d => (d[0] == 'effective_date' || d[0] == 'vw_acc_report_btcom.effective_date') && d[1] == '>=');
        let start_date;
        if (!date_domain){
            throw new Error('Invalid domain input. effective_date is missing');
        }else{
            start_date = moment(date_domain[2]).toDate();
        }
        let end_date = domains.find(d => (d[0] == 'effective_date' || d[0] == 'vw_acc_report_btcom.effective_date') && d[1] == '<=');
        if (!end_date){
            throw new Error('Invalid domain');
        }
        end_date = moment(end_date[2]).toDate();

        //Tìm số đầu kỳ.
        where = utils.evalPrefix(_domains, [start_date, end_date]);
        const sql = {
            text: `WITH 
            t2 AS (
                SELECT
                    t11.sale_liability,
                    SUM(CASE WHEN t12.effective_date < $1 THEN t11.amount ELSE 0 END) as prev_amount,
                    SUM(CASE WHEN t12.effective_date >= $1 THEN t11.amount ELSE 0 END) as amount
                FROM lia_customer_payment_detail t11
                JOIN lia_customer_payment t12 ON t11.payment = t12.id
                WHERE t12.deleted = false AND t12.effective_date <= $2
                GROUP BY t11.sale_liability
            ),
            ${this.tableName} AS
            (SELECT 
                r1.customer,
                (CASE WHEN t1.effective_date < $1 THEN t1.amount - COALESCE(t2.prev_amount, 0) ELSE 0 END) as prev_debt,
                (CASE WHEN t1.effective_date >= $1 THEN t1.amount ELSE 0 END) as amount,
                COALESCE(t2.amount, 0) as payment,
                CASE WHEN t1.effective_date >= $1 THEN r1.code ELSE NULL END as sale_order_code,
                t1.first_deliver_time,
                ($2::date - t1.first_deliver_time::date) - 30 as overdue_days,
                t1.amount - COALESCE(t2.amount, 0) - COALESCE(t2.prev_amount, 0) as debt,
                t1.owner
            FROM sale_liability t1
            JOIN sale_order r1 ON t1.sale_order = r1.id
            LEFT JOIN t2 ON t1.id = t2.sale_liability
            WHERE 
                t1.status <> 90
                AND t1.effective_date <= $2
                AND NOT (t1.status = 20 AND t1.updated_at <= $1)
            )
            SELECT 
                COUNT(*) OVER() as total
            FROM ${this.tableName}
            WHERE NOT (prev_debt = 0 AND amount = 0 AND payment = 0) AND ${where.text}
            GROUP BY customer`,
            values: where.values
        };
        const a = await this.pool.query(sql);
        return parseInt(a.rows[0].total);
    }

    permissions(){
        return {
            read: auth.VIEW,
            write: false,
        }
    }
}

module.exports = LiaReportBtcom;
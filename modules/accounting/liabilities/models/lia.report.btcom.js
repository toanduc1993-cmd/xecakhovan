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
            today: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày hiện tại'},
            amount: {datatype: DATATYPES.FLOAT, label: 'Phát sinh trong kỳ'},
            debt: {datatype: DATATYPES.FLOAT, label: 'Còn nợ'},
            payment: {datatype: DATATYPES.FLOAT, label: 'Thanh toán trong kỳ'},
            overdue: {datatype: DATATYPES.FLOAT, label: 'Công nợ đến hạn'},
            prev_debt: {datatype: DATATYPES.FLOAT, label: 'Nợ đầu kỳ'},
            overdue_days: {datatype: DATATYPES.INTEGER, label: 'Số ngày quá hạn'},
        }, db);
        this.name = "lia.report.btcom";
    }
    async init(){
    }
    async _drop(){
    }
    async sync(){
    }

    async search(domains, options){
        let _domains = domains.filter(d => d[0] != 'effective_date' && d[0] != 'vw_acc_report_btcom.effective_date');
        let where;

        let date_domain = domains.find(d => (d[0] == 'effective_date' || d[0] == 'vw_acc_report_btcom.effective_date') && d[1] == '>=');
        let start_date;
        if (!date_domain){
            throw new Error('Invalid domain input. effective_date is missing');
        }else{
            start_date = moment(date_domain[2]).toDate();
        }

        //Tìm số đầu kỳ.
        where = utils.evalPrefix(_domains, [start_date]);
        const prev = await this.pool.query({
            text: `WITH ${this.tableName} AS
            (SELECT 
                t3.customer,
                SUM(t1.amount) - SUM(t2.amount) as prev_debt
            FROM sale_liability t1
            LEFT JOIN lia_customer_payment_detail t2 ON t1.id = t2.sale_liability
            LEFT JOIN lia_customer_payment t3 ON t2.payment = t3.id
            WHERE 
                t1.status <> 90
                AND NOT (t1.status = 20 AND t1.updated_at <= $1)
                AND (t3.id IS NULL OR t3.deleted = false) 
                AND t3.effective_date <= $1
            GROUP BY t3.customer
            )
            SELECT c.code as customer_code, c.name as customer_name, t.*
            FROM ${this.tableName} t
            JOIN wh_customer c ON t.customer = c.id
            WHERE ${where.text}`,
            values: where.values
        })
        //Phat sinh trong ky
        where = utils.evalPrefix(domains);
        const inner = await this.pool.query({
            text: `WITH ${this.tableName} AS
            (SELECT 
                t2.customer as customer,
                t1.amount as amount,
                t1.effective_date
            FROM sale_liability t1
            JOIN sale_order t2 on t1.sale_order = t2.id
            WHERE 
                t1.status <> 90
            )
            SELECT c.code as customer_code, c.name as customer_name, t.* FROM ${this.tableName} t
            JOIN wh_customer c ON t.customer = c.id
            WHERE ${where.text}`,
            values: where.values
        });
        const payment = await this.pool.query({
            text: `WITH ${this.tableName} AS
            (SELECT 
                t1.customer as customer,
                t1.amount as amount,
                t1.effective_date
            FROM lia_customer_payment t1
            WHERE 
                t1.deleted = false
            )
            SELECT c.code as customer_code, c.name as customer_name, t.*
            FROM ${this.tableName} t
            JOIN wh_customer c ON t.customer = c.id
            WHERE ${where.text}`,
            values: where.values
        });
        //Overdue
        const duedate = moment().add(-30, 'days').toDate();
        let end_date = domains.find(d => (d[0] == 'effective_date' || d[0] == 'vw_acc_report_btcom.effective_date') && d[1] == '<=');
        if (!end_date){
            throw new Error("Invalid domains");
        }
        end_date = moment(end_date[2]).toDate();
        where = utils.evalPrefix(_domains, [duedate, end_date]);
        const overdue = await this.pool.query({
            text: `WITH ${this.tableName} AS
            (SELECT 
                t3.customer,
                SUM(t1.amount) - SUM(t2.amount) as amount, 
                MIN(t1.first_deliver_time) as first_deliver_time
            FROM sale_liability t1
            LEFT JOIN lia_customer_payment_detail t2 ON t1.id = t2.sale_liability
            LEFT JOIN lia_customer_payment t3 ON t2.payment = t3.id
            WHERE 
                t1.status <> 90
                AND NOT (t1.status = 20 AND t1.updated_at <= $2) 
                AND (t3.id IS NULL OR t3.deleted = false) 
                AND t1.first_deliver_time <= $1 
                AND t3.effective_date <= $2
            GROUP BY t3.customer
            )
            SELECT 
                customer,
                amount,
                first_deliver_time,
                (now()::date - first_deliver_time::date) - 30 as days
            FROM ${this.tableName} WHERE ${where.text}`,
            values: where.values
        });
        //phat sinh trong ky nhung khong co no tu truoc.
        for(let i of inner.rows){
            let p = prev.rows.find(item => item.customer == i.customer);
            if (!p){
                prev.rows.push({
                    customer: i.customer,
                    customer_code: i.customer_code,
                    customer_name: i.customer_name,
                    prev_debt: 0,
                    amount: i.amount,
                    payment: 0,
                    debt: 0,
                    overdue: 0,
                    overdue_days: 0,
                })
            }
        }
        //co payment, nhung khong phat sinh tu truoc. ma cung khong co phat sinh trong ky.
        for(let i of payment.rows){
            let p = prev.rows.find(item => item.customer == i.customer);
            if (!p){
                prev.rows.push({
                    customer: i.customer,
                    customer_code: i.customer_code,
                    customer_name: i.customer_name,
                    prev_debt: 0,
                    amount: 0,
                    payment: i.amount,
                    debt: 0,
                    overdue: 0,
                    overdue_days: 0,
                })
            }
        }
        for(let r of prev.rows){
            let i = inner.rows.find(item => item.customer == r.customer);
            r.today = end_date;
            if (i){
                r.amount = i.amount;
            }
            let p = payment.rows.find(item => item.customer == r.customer);
            if (p){
                r.payment = p.amount;
            }
            let o = overdue.rows.find(item => item.customer == r.customer);
            if (o){
                r.overdue = o.amount;
                r.first_deliver_time = o.first_deliver_time;
                r.overdue_days = o.age;
            }
            r.debt = r.prev_debt + r.amount - r.payment;
        }
        return prev.rows;
    }

    permissions(){
        return {
            read: auth.VIEW,
            write: false,
        }
    }
}

module.exports = LiaReportBtcom;
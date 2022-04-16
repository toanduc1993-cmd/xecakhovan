const core = require('template-core');
const {DATATYPES, Model} = core.models;
const moment = require('moment');

const auth = require('../auth');
const required = true;
/**
 * Báo cáo chi tiết công nợ phải thu
 * Dành cho GT/MT và Nội bộ
 */
class LiaReportGt01 extends Model {
    constructor(db){
        super("vw_acc_report_gt", {
            code: {datatype: DATATYPES.STRING, label: 'Mã chứng từ'},
            debit: {datatype: DATATYPES.FLOAT, label: 'Phát sinh tăng'},
            credit: {datatype: DATATYPES.FLOAT, label: 'Phát sinh giảm'},
            customer: {datatype: DATATYPES.INTEGER, label: 'Khách hàng'},
            owner: {datatype: DATATYPES.INTEGER, label: 'Chủ hàng'},
            type: {datatype: DATATYPES.STRING, label: 'Loại chứng từ'},
            inventory: {datatype: DATATYPES.INTEGER, label: 'Xuất/Nhập kho'},
            order_id: {datatype: DATATYPES.INTEGER, label: 'Đơn hàng'},
            created_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày tạo'},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày chứng từ'},
        }, db);
        this.name = "lia.report.gt";
    }
    _view_sql(){
        return `${this.tableName} AS
        SELECT 
            l.code as code,
            l.amount as debit,
            l.collected_amount as credit,
            o.customer as customer,
            o.owner,
            'Đơn hàng' as type, 
            inventory,
            sale_order as order_id,
            l.created_at,
            l.effective_date
        FROM sale_liability l
        JOIN sale_order o ON l.sale_order = o.id
        WHERE l.status <> 90 AND l.effective_date IS NOT NULL
        UNION
        SELECT 
            r.code as code,
            r.paid as debit,     
            r.amount as credit, 
            o.customer as customer,
            o.owner,
            'Trả hàng' as type, 
            inventory,
            r.order_id as order_id,
            r.created_at, 
            r.created_at as effective_date
        FROM sale_order_return r
        JOIN sale_order o ON r.order_id = o.id
        WHERE r.status <> 2`;
    }
    async init(){
        return this.pool.query('CREATE VIEW ' + this._view_sql());
    }
    async _drop(){
        return this.pool.query(`DROP VIEW IF EXISTS ${this.tableName} CASCADE`);
    }
    async sync(){
        return this.pool.query('CREATE OR REPLACE VIEW ' + this._view_sql());
    }

    async liabilities_before(domains, opts){
        //find extract date and remote date conditions
        let _domains = domains.filter(d => d[0] != 'effective_date' && d[0] != 'vw_acc_report_gt.effective_date');
        let date_domain = domains.find(d => (d[0] == 'effective_date' || d[0] == 'vw_acc_report_gt.effective_date') && d[1] == '>=');
        let date;
        if (!date_domain){
            throw new Error('Invalid domain input. effective_date is missing');
        }else{
            date = moment(date_domain[2]).toDate();
        }
        _domains.push(['effective_date', '<', date]);
        let _opts = Object.assign({}, opts);
        delete _opts.orderBy;
        let result = await this._search(_domains, _opts, {select: `SUM(debit -credit) as amount`});
        if (!result[0]){
            return {
                date,
                amount: 0
            };
        }
        return {
            date,
            amount: result[0].amount
        };
    }
    async search_meta(domains){
        let meta = {};
        for(let d of domains){
            try {
                if (d[0] == 'effective_date' || d[0].indexOf('.effective_date') >= 0){
                    if (d[1] == '>='){
                        meta.start_date = new Date(d[2])
                    }else if (d[1] == '<='){
                        meta.end_date = new Date(d[2])
                    }
                }else if (d[0].indexOf('.customer_group') >= 0){
                    const Group = this.db.getModel('sale.customer.group');
                    const group = await Group.findById(d[2]);
                    meta.group_name = group.name;
                    meta.group_code = group.code;
                }else if (d[0].indexOf('.customer') >= 0){
                    const Customer = this.db.getModel('wh.customer');
                    const customer = await Customer.findById(d[2]);
                    meta.customer_name = customer.name;
                    meta.customer_code = customer.code;
                }
            } catch (error) {
            }
        }
        meta.party_name = meta.customer_name || meta.group_name;
        meta.party_code = meta.customer_code || meta.group_code;
        meta.party = `${meta.party_code}.${meta.party_name}`;
        return meta;
    }
    async search(domains, options){
        if (options.joins){
            let join_to_gm = options.joins.find(j => j.to == 'sale.customer.group.member');
            if (join_to_gm){
                //dieu kien tim kiem phai co khach hang hoac nhom khach hang
                let d = domains.find(d => d[0] == `${join_to_gm.as}.customer_group` || d[0] == 'vw_acc_report_gt.customer');
                if (!d){
                    return [
                        {code: 'Vui lòng chọn 1 khách hàng hoặc 1 nhóm khách hàng'}
                    ]
                }
            }
        }
        let dauky = null;
        if (options.calculate_before){
            let before = await this.liabilities_before(domains, options);
            dauky = {
                code: 'SO_DU_DAU_KY',
                debit: before.amount,
                credit: 0,
                customer: 0,
                owner: 0,
                type: 'Số dư đầu kì', 
                order_id: 0,
                inventory: 0,
                created_at: before.date, 
                effective_date: before.date,
            };
        }
        let result = await this._search(domains, options);
        if (dauky){
            result.unshift(dauky);
        }
        return result;
    }

    permissions(){
        return {
            read: auth.VIEW,
            write: false,
        }
    }
}

module.exports = LiaReportGt01;
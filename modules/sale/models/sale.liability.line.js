const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class SaleLiabilityLine extends Model {
    constructor(db){
        super("sale_liability_line", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            liability: {datatype: DATATYPES.INTEGER, required, label: 'Phiếu', relationship: {model: 'sale.liability', ondelete: "CASCADE"}},
            code: {datatype: DATATYPES.SHORT_STRING, required, label: "Mã"},
            name: {datatype: DATATYPES.STRING_LONG, required, label: "Tên"},
            quantity: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng'},
            price: {datatype: DATATYPES.FLOAT, required, label: 'Giá'},
            discount: {datatype: DATATYPES.FLOAT, label: 'Khuyến mãi', default: 0},
            discount_rate: {datatype: DATATYPES.PERCENT, label: 'Khuyến mãi (%)', default: 0},
            vat: {datatype: DATATYPES.PERCENT, label: 'VAT', default: 0},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            unit: {datatype: DATATYPES.SHORT_STRING, label: "Đơn vị tính"},
            order_line_id: {datatype: DATATYPES.INTEGER, label: "Dòng trong đơn hàng"},
            total: {datatype: DATATYPES.FLOAT, computed: true, 
                sql: "(sale_liability_line.price-sale_liability_line.discount)*sale_liability_line.quantity*(1 + sale_liability_line.vat/100)", 
                label: "Tổng"}
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
            delete: auth.DELETE_ORDER.id,
            count_created: true,
        }
    }

    async count_created(order){
        let sql = `SELECT line.id, SUM(lia.quantity) as quantity, line.quantity as qty_max
        FROM sale_order_line line
        JOIN sale_liability_line lia ON line.id = lia.order_line_id
        WHERE line.order_id=$1
        GROUP BY line.id`;
        let rs = await this.pool.query({
            text: sql,
            values: [order]
        })
        return rs.rows;
    }

    async write(data, options){
        if (data.discount_rate){
            if (data.discount_rate > 100 || data.discount_rate < 0) {
                throw new Error('Tỉ lệ chiết khẩu không hợp lệ')
            }
        }else{
            data.discount_rate = 0;
        }
        if (data.vat){
            if (data.vat > 100 || data.vat < 0) {
                throw new Error('Invalid VAT')
            }
        }else{
            data.vat = 0;
        }
        if (!data.discount){
            data.discount = 0;
        }
        return super.write(data, options);
    }

    async search(domains, opts){
        opts = opts || {};
        if (!opts.orderBy){
            opts.orderBy = this.tableName + '.id ASC';
        }
        let results = await super.search(domains, opts);
        return results;
    }
}

module.exports = SaleLiabilityLine;
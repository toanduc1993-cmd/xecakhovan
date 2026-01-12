const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class BtnetTargetDetail extends Model {
    constructor(db){
        super("bt_target_detail", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            target: {datatype: DATATYPES.INTEGER, required, label: "Chỉ tiêu", relationship: {model: "bt.target", ondelete: "CASCADE"}},
            detail_group: {datatype: DATATYPES.STRING, required, label: "Nhóm chỉ tiêu"},
            customer_group: {datatype: DATATYPES.INTEGER, label: "Nhóm khách hàng", relationship: {model: "sale.customer.group"}},
            product_category: {datatype: DATATYPES.INTEGER, label: "Danh mục sản phẩm", relationship: {model: "bt.category", ondelete: "SET NULL"}},
            product: {datatype: DATATYPES.INTEGER, label: "Sản phẩm", relationship: {model: "product"}},
            amount: {datatype: DATATYPES.BIGINT, label: "Giá trị", required},
            percentage: {datatype: DATATYPES.PERCENT, label: "Tỉ trọng", required},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        }
    }
}

module.exports = BtnetTargetDetail;
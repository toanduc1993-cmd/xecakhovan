const core = require('template-core');
const {DATATYPES, Model} = core.models;
const {round} = core.utils;

const auth = require('../auth');
const required = true;

class OEMOrder extends Model {
    constructor(db){
        super("oem_order", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL, label: "ID"},
            plan_code: {datatype: DATATYPES.STRING, required, label: "Kế hoạch"},
            product: {datatype: DATATYPES.INTEGER, required, label: "Sản phẩm", relationship: {model: 'product'}},
            product_facturing: {datatype: DATATYPES.INTEGER, required, label: "thành phẩm", relationship: {model: 'product'}},
            quantity: {datatype: DATATYPES.DECIMAL, required, label: 'Số lượng'},
            unit: {datatype: DATATYPES.INTEGER, required, label: "Đơn vị", relationship: {model: 'res.unit'}},
            attrition: {datatype: DATATYPES.PERCENT_HIGH_PRECISION, required, label: 'Hao hụt (%)'},
            qty_ordered: {datatype: DATATYPES.DECIMAL, required, label: 'Đã mua'},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
        }, db);
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.MANAGE.id,
        }
    }

    can_build_material(order){
        //nếu đơn bị hủy hoặc hoàn thành thì cũng update để sl giảm đi.
        return order.status == 30 || order.status == 90 || order.status == 80;// Don hang da dat mua. 
    }

    async on_purchase_order_created(client, line, source){
        const Map = this.db.getModel('oem.order.map');
        let map = await Map.first([['oem_order_id', '=', source.id], ['po_line', '=', line.id]]);
        if (!map){
            try {
                await Map.write({
                    oem_order_id: source.id,
                    po_line: line.id
                }, {_client: client});
            } catch (error) {
                this.log.error({err: error.message}, 'oem order map write failed');
            }
        }
    }
}

module.exports = OEMOrder;
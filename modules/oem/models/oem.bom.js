const core = require('template-core');
const {DATATYPES, Model} = core.models;
const {round} = core.utils;

const auth = require('../auth');
const required = true;

class OEMBillOfMaterials extends Model {
    constructor(db){
        super("oem_bill_of_materials", {
            id: {pk: true, datatype: "serial", label: "ID"},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Thành phẩm', relationship: {model: 'product', ondelete: 'CASCADE'}},
            material: {datatype: DATATYPES.INTEGER, required, label: 'Vật tư', relationship: {model: 'product', ondelete: 'CASCADE'}},
            finished_qty: {datatype: DATATYPES.DECIMAL, required, label: 'Số lượng thành phẩm', default: 1},
            quantity: {datatype: DATATYPES.DECIMAL, required, label: 'Số lượng vật tư'},
            attrition: {datatype: DATATYPES.PERCENT_HIGH_PRECISION, required, label: 'Hao hụt (%)'},
        }, db);
        this._unique = ['product', 'material'];
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.MANAGE.id,
            get_materials: auth.CREATE_ORDER.id,
        }
    }

    validate(data, insert){
        if (data.product == data.material){
            throw new Error("Vật tư trùng thành phẩm");
        }
        return super.validate(data, insert);
    }

    async beforeUpdate(data, db){
        if (!data.product && (data.material == db.product) ||
        !data.material && (data.product == db.material)
        ){
            throw new Error("Vật tư trùng thành phẩm");
        }
    }

    async get_materials(id){
        try {
            const PO = this.db.getModel('pu.order');
            let po = await PO.findById(id);
            if (po.status == 1){
                throw new Error('Không thể tạo đơn mua vật tư ở trạng thái hiện tại');
            }
            const PO_Line = this.db.getModel('pu.order.line');
            let lines = await PO_Line.search([['order_id', '=', id]], {
                includes: ['product', 'unit'],
                fields: ['*', 'product.code', 'product.name', 'unit.display_name']
            });
            for(let line of lines){
                let materials = await this.search([['product', '=', line.product]], {
                    includes: ['material'],
                    fields: ['*', 'material.code', 'material.name']
                });
                line.materials = materials.map(m => {
                    if (!m.finished_qty){
                        m.finished_qty = 1;
                    }
                    let quantity = round(m.quantity * line.qty_base / m.finished_qty, 2);
                    return {
                        code: m.material_code,
                        name: m.material_name,
                        product: m.material,
                        quantity,
                        attrition: Math.ceil(quantity * m.attrition / 100),
                        qty_buy: quantity + Math.ceil(quantity * m.attrition / 100),
                    }
                })
            }
            return {
                lines
            };
        } catch (error) {
            throw error;
        }
    }
}

module.exports = OEMBillOfMaterials;
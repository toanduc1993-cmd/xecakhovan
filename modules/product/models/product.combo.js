const core = require('template-core');
const {DATATYPES, Model} = core.models;
const {round} = core.utils;

const auth = require('../auth');
const required = true;

class ProductCombo extends Model {
    constructor(db){
        super("product_combo", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm combo', relationship: {model: 'product', ondelete: 'CASCADE'}},
            item: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm thành phần', relationship: {model: 'product', ondelete: 'CASCADE'}},
            //số lượng theo ĐVCB
            quantity: {datatype: DATATYPES.DECIMAL, required, label: 'Số lượng thành phần DVCB'},
            qty_unit: {datatype: DATATYPES.DECIMAL, label: 'Số lượng theo ĐVT'},
            unit: {datatype: DATATYPES.INTEGER, label: "Đơn vị tính", relationship: {model: 'res.unit', ondelete: 'CASCADE'}},
            //giá theo 1 đơn vị
            //đây là giá lẻ, số thường không quá lớn. Nếu số lớn thì update lên MONEY_VND
            price: {datatype: DATATYPES.DECIMAL, label: "Giá 1 đơn vị"},
        }, db);
        this._unique = ['product', 'item'];
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id,
        }
    }

    async sync(){
        await super.sync();
        const view_sql = `DROP VIEW IF EXISTS vw_product_combo_item;
        CREATE VIEW vw_product_combo_item AS
        SELECT
            DISTINCT item
        FROM product_combo`;
        await this.pool.query(view_sql);
    }

    validate(data, insert){
        if (data.product == data.item){
            throw new Error("Sản phẩm thành phần trùng combo");
        }
        return super.validate(data, insert);
    }

    async beforeUpdate(data, db){
        if (!data.product && (data.item == db.product) ||
        !data.item && (data.product == db.item)
        ){
            throw new Error("Sản phẩm thành phần trùng combo");
        }
    }
    
    async has_orders(product){
        if (this._user_can(auth.MANAGE_COMBO.id)){
            return false;
        }
        const Combo = this.db.getModel('combo.order.line');
        if (await Combo.first([['product', '=', product]])){
            return true;
        }
        const Inv = this.db.getModel('wh.inventory.line');
        if (await Inv.first([['product', '=', product]])){
            return true;
        }
        const Order = this.db.getModel('sale.order.line');
        if (await Order.first([['product', '=', product]])){
            return true;
        }
        return false;
    }
    async write(data, opts){
        /**
         * J150: khong cho phep sua, xoa neu combo nay da phat sinh giao dich.
         */
        if (data.product){
            if (await this.has_orders(data.product)){
                throw new Error('Không được chỉnh sửa combo này');
            }
        }

        if (data.qty_unit || data.unit){
            const Unit = this.db.getModel('res.unit');
            let unit = await Unit.findById(data.unit);
            data.quantity = Unit.to_base_quantity(unit, data.qty_unit);
        }
        
        return this._write(data, opts);
    }
    async remove(domains, opts){
        const items = await this.search(domains, opts);
        for(let item of items){
            if (await this.has_orders(item.product)){
                throw new Error('Không được chỉnh sửa combo này');
            }
        }
        return super.remove(domains, opts);
    }
}

module.exports = ProductCombo;
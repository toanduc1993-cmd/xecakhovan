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
            quantity: {datatype: DATATYPES.DECIMAL, required, label: 'Số lượng thành phần'},
        }, db);
        this._unique = ['product', 'item'];
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.MANAGE.id,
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
        if (data.product == data.material){
            throw new Error("Sản phẩm thành phần trùng combo");
        }
        return super.validate(data, insert);
    }

    async beforeUpdate(data, db){
        if (!data.product && (data.material == db.product) ||
        !data.material && (data.product == db.material)
        ){
            throw new Error("Sản phẩm thành phần trùng combo");
        }
    }
}

module.exports = ProductCombo;
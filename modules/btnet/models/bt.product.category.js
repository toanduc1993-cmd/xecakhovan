const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class BtnetProductCategory extends Model {
    constructor(db){
        super("bt_product_category", {
            id: {pk: true, datatype: DATATYPES.INTEGER, label: "Product Id", relationship: {model: 'product'}},
            category: {datatype: DATATYPES.INTEGER, label: "Danh mục", required: true, relationship: {model: 'bt.category'}},
            is_oem: {datatype: DATATYPES.BOOLEAN, default: false, label: "Là OEM"},
            is_other: {datatype: DATATYPES.BOOLEAN, default: false, label: "Là Khác"},
            is_bac_thang: {datatype: DATATYPES.BOOLEAN, default: false, label: "Là Bậc thang"},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        }
    }

    async _import(data, orgs){
        if (data.product_code){
            const Product = this.db.getModel('product');
            const product = await Product.first([['code', '=', data.product_code.toString().trim()]]);
            if (product){
                data.id = product.id;
            }else{
                throw new Error("Product not found");
            }
        }
        if (data.category1){
            const Category = this.db.getModel('bt.category');
            const cat = await Category.first([
                ['key', '=', Category.makekey([data.category1, data.category2, data.category3])]
            ]);
            if (cat){
                data.category = cat.id;
            }else{
                let c = await Category.write({
                    level1: data.category1.trim(),
                    level2: data.category2 ? data.category2.trim() : '',
                    level3: data.category3 ? data.category3.trim() : '',
                });
                data.category = c.id;
            }
        }
        return this._write(data, orgs);
    }
}

module.exports = BtnetProductCategory;
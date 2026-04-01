const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class BtnetProduct extends Model {
    constructor(db){
        super("product", {
        }, db);
    }
    //this one does not have a table.
    async init(){}
    async sync(){}

    permissions(){
        return {
            read: auth.VIEW.id,
            search_by_sale_price: auth.VIEW.id,
            write: auth.MANAGE,
        }
    }
    async _import(data, orgs){
    }

    async search_by_sale_price(opts){
        const SalePrice = this.db.getModel('sale.price');
        
        const Setting = this.db.getModel('res.setting');
        const sale_price_by_storer = await Setting.readInt('bt.saleman.sale_price.' + opts.owner, 0);
        if (sale_price_by_storer > 0 && opts.sale_price != sale_price_by_storer){
            //chặn ở đây để tránh sử dụng sai bảng giá.
            throw new Error(`Bảng giá của chủ hàng này là ${sale_price_by_storer}, không thể dùng bảng giá khác`);
        }

        const products = await SalePrice.products([], {
            check_availability: false,
            q: opts.q,
            sale_price: opts.sale_price,
            owner: opts.owner,
            offset: opts.offset,
            limit: opts.limit
        });
        const ProductUnit = this.db.getModel('product.units');
        const units = await ProductUnit.search([
            ['product', 'in', products.map(p => p.id)]
        ], {
            includes: ['unit'],
            fields: ['*', 'unit.id', 'unit.name', 'unit.display_name', 'unit.factor', 'unit.rate', 'unit.precision']
        });
        for(let product of products){
            product.units = units.filter(u => u.product == product.id).map(u => {
                return {
                    id: u.unit_id,
                    name: u.unit_name,
                    display_name: u.unit_display_name,
                    factor: u.unit_factor,
                    rate: u.unit_rate,
                    precision: u.unit_precision,
                    price: u.unit_factor * (product.price || product.list_price || 0 ),
                }
            });
        }
        return products;
    }

    async search(domains, opts={}){
        const Product = this.db.getModel('product');
        const Inventory = this.db.getModel('wh.inventory', this.context);
        const StorerUser = this.db.getModel('wh.storer.user', this.context);

        //TODO:
        // - lấy ảnh

        // - lấy tồn kho
        // - chỉ lấy sản phẩm có danh mục BTNET. (thuộc BTNET
        // - không lấy combo, chỉ lấy các sản phẩm thường.
        try {
            const custom_fields = ['owner', 'warehouse'];
            domains = [
                ['bt_category.id', '>', 0],
                "|",
                ['is_combo', '=', false],
                ['is_combo', '=', null],
            ].concat(domains || []);
            const owner = domains.find(d => d[0] == 'owner');
            const warehouse = domains.find(d => d[0] == 'warehouse');
            domains = domains.filter(d => !custom_fields.includes(d[0]));

            const products = await Product.search(domains, {
                q: opts.q,
                limit: opts.limit,
                offset: opts.offset,
                fields: [
                    "product.id", "product.name", 
                    "product.code", 
                    "list_price", "default_uom", 
                    "uom.display_name", 'uom.factor', 'uom.rate', 'uom.precision'],
                joins: [
                    {to: 'bt.product.category', by: 'id', as: 'bt_category' },
                    {to: "res.unit", by: 'default_uom', as: 'uom'},
                ]
            });
            if (opts.get_instock){
                //get list of warehouse this user can see
                if (owner && (await StorerUser.has_access(owner[2]))){
                    const WarehouseUser = this.db.getModel('wh.warehouse.user', this.context);
                    let warehouses = await WarehouseUser.mine();
                    if (warehouse){
                        warehouses = warehouses.filter(w => w.id == warehouse[2]);
                    }
                    for(let product of products){
                        product.instock = await Inventory.count_instock(product.id, owner[2], warehouses.map(w => w.id));
                        if (product.uom_rate != 1){
                            //cần tìm đơn vị cơ bản của nó.
                            const unit = await Product.get_base_unit(product.id);
                            product.uom_display_name = unit.name;
                            product.uom_rate = unit.rate;
                            product.uom_factor = unit.factor;
                            product.uom_precision = unit.precision;
                            product.default_uom = unit.id;
                        }
                    }
                }
            }
            return products;
        } catch (error) {
            this.log.error(error.message);
        }
        return [];
    }
}

module.exports = BtnetProduct;
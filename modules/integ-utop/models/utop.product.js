const {Model, DATATYPES} = require('template-core').models;
const { ApiError } = require('../../api/errors');
const auth = require('../auth');
const required = true;
const utils =  require('template-core').utils;

class UtopProduct extends Model {
    constructor(db){
        super("utop_product", {
            id: {pk: true,  datatype: DATATYPES.SERIAL, label: "ID"},
            product: {datatype: DATATYPES.INTEGER, required, relationship: {model: 'product'}, label: "Sản phẩm"},
            unit: {datatype: DATATYPES.INTEGER, required, relationship: {model: 'res.unit'}, label: "Đơn vị tính"},
            sku: {datatype: DATATYPES.STRING, required, label: "SKU"},
            is_published: {datatype: DATATYPES.BOOLEAN, required, default: true, label: "Published"},
            price_old: {datatype: DATATYPES.INTEGER, default: 0, label: "Giá cũ"},
            timestamp: {datatype: DATATYPES.BIGINT, default: 0, label: "Timestamp"},
            inventory_weight: {datatype: DATATYPES.INTEGER, default: 1, label: "Trọng số tồn kho"},
            name: {datatype: DATATYPES.STRING_LONG, label: "Tên"},
        }, db);

        this._unique = ['product', 'unit'];
    }
    
    permissions(){
        return {
            read: auth.CREATE_ORDER.id,
            get: auth.CREATE_ORDER.id,
            write: auth.MANAGE.id,
            update_inventory_async: auth.MANAGE.id,
        }
    }

    update_inventory_async(){
        this.update_inventory().catch(e => {
        });
        return {
            message: 'Bắt đầu cập nhật'
        }
    }

    async update_inventory(){
        //update inventory of all products
        let products = await this.search([['is_published', '=', true]]);
        const Inv = this.db.getModel('wh.inventory');
        const Setting = this.db.getModel('res.setting');
        const Unit = this.db.getModel('res.unit');
        const ServiceProvider = this.db.getModel('sys.service.provider');

        const Conv = Unit.create_converter();
        let config = await Setting.read_to_object('integ.utop');
        const owner = config['integ.utop.default_owner'];
        const client = await ServiceProvider.get_provider(config['integ.utop.client']);
        if (!client){
            return;
        }
        const default_warehouse = config['integ.utop.default_warehouse'];
        let warehouses = config['integ.utop.inventory_warehouse'];
        if (warehouses){
            warehouses = warehouses.split(',').map(w => parseInt(w));
        }
        if (!Array.isArray(warehouses) || warehouses.length < 1){
            warehouses = default_warehouse;
        }
        let cache = {};
        //tinh ti le ton kho se day sang utop.
        let inventory_weights = {};
        for (let product of products){
            if (product.inventory_weight > 0){
                if (inventory_weights[product.product]){
                    inventory_weights[product.product] += product.inventory_weight;
                }else{
                    inventory_weights[product.product] = product.inventory_weight;
                }
            }
        }

        for(let product of products){
            //product, owner, warehouse
            //day la don vi co ban
            let instock = 0;
            if (cache[product.product]){
                instock = cache[product.product];
            }else{
                instock = await Inv.count_instock(product.product, owner, warehouses);
                cache[product.product] = instock;
            }

            if (product.inventory_weight > 0 && inventory_weights[product.product] > 0){
                instock = utils.round(instock * product.inventory_weight / inventory_weights[product.product], 2);
            }
            
            //convert sang don vi tinh
            let qty = await Conv.from_base_quantity(instock, product.unit);
            client.update_inventory({
                sku: product.sku,
                inventoryNumber: qty,
                isPublish: true
            }).catch(e => {
                //just let's it go. we will update inventory number next time.
            })
        }
    }

    async _write(args, opts){
        //kiem tra bat buoc san pham phai co trong luong.
        if (args.product){
            const Product = this.db.getModel('product');
            const product = await Product.findById(args.product);
            if (!(product.weight > 0)){
                throw new Error('Sản phẩm phải có trọng lượng.');
            }
        }
        return super._write(args, opts);
    }

    async write(data, opts){
        //phai truyen du den con join sku
        if (!data.product || !data.unit){
            throw new ApiError("product and unit must be provided");
        }
        const Product = this.db.getModel('product');
        const product = await Product.findById(data.product);
        data.sku = product.code + '-U' + data.unit;
        return this._write(data, opts);
    }

    async get(opts){
        const domains = opts.filters;
        delete opts.filters;

        const Setting = this.db.getModel('res.setting');
        let config = await Setting.read_to_object('integ.utop');
        const sale_price_id = config['integ.utop.default_sale_price'];

        let products = await this._search(domains, {
            includes: ['product', 'unit'],
            joins: [{
                to: 'sale.price.item',
                as: 'sp',
                on: [
                    ['utop_product.product', '=', {column: 'sp.product'}],
                    ['sp.sale_price', '=', sale_price_id]
                ]
            }],
            fields: [
                '*',
                'product.id', 
                'product.ecommerce_name',
                'product.name', 'product.category_id',
                'product.manufacturer_id',
                'product.list_price',
                'unit.name',
                'unit.factor',
                'weight',
                'sp.price'
            ],
            limit: Math.min(opts.limit, 100),
            offset: opts.offset,
        });
        
        let count = await this.count(domains);
        return {
            total: count,
            products: products.map(p => {
                return {
                    sku: p.sku,
                    name: p.name || p.product_ecommerce_name || p.product_name,
                    unit: p.unit_name,
                    category_id: p.product_category_id,
                    manufacturer_id: p.product_manufacturer_id,
                    is_published: p.is_published,
                    price: utils.round(p.sp_price * p.unit_factor, 2),
                    old_price: p.price_old,
                    weight: utils.round(p.weight * 1000 * p.unit_factor, 1),
                    updated_at: p.updated_at,
                }
            })
        }
        //get price.
    }
}

module.exports = UtopProduct;
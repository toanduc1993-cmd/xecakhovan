const {Model, DATATYPES} = require('template-core').models;
const { ApiError } = require('../../api/errors');
const auth = require('../auth');
const required = true;
const utils =  require('template-core').utils;

class CNVProduct extends Model {
    constructor(db){
        super("cnv_product", {
            id: {pk: true,  datatype: DATATYPES.SERIAL, label: "ID"},
            product: {datatype: DATATYPES.INTEGER, required, relationship: {model: 'product'}, label: "Sản phẩm"},
            unit: {datatype: DATATYPES.INTEGER, required, relationship: {model: 'res.unit'}, label: "Đơn vị tính"},
            sku: {datatype: DATATYPES.STRING, required, label: "SKU"},
            cnv_id: {datatype: DATATYPES.BIGINT, label: "CNV ID"},
            cnv_variant_id: {datatype: DATATYPES.BIGINT, label: "CNV Variant ID"},
            is_published: {datatype: DATATYPES.BOOLEAN, required, default: true, label: "Published"},
            price_old: {datatype: DATATYPES.INTEGER, default: 0, label: "Giá cũ"},
            price: {datatype: DATATYPES.INTEGER, default: 0, label: "Giá bán"},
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
            delete: auth.PRODUCT_DELETE.id,
            update_inventory_async: auth.MANAGE.id,
            update_token: auth.MANAGE.id,
        }
    }

    async update_token(){
        //update inventory of all products
        const Setting = this.db.getModel('res.setting');
        const ServiceProvider = this.db.getModel('sys.service.provider');
        let config = await Setting.read_to_object('integ.cnv');
        const client = await ServiceProvider.get_provider(config['integ.cnv.client']);
        if (!client){
            throw new Error("No Client Configured");
        }
        return {
            url: client.get_login_url()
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
        let config = await Setting.read_to_object('integ.cnv');
        const owner = config['integ.cnv.default_owner'];
        const client = await ServiceProvider.get_provider(config['integ.cnv.client']);
        if (!client){
            return;
        }
        const default_warehouse = config['integ.cnv.default_warehouse'];
        let warehouses = config['integ.cnv.inventory_warehouse'];
        if (warehouses){
            warehouses = warehouses.split(',').map(w => parseInt(w));
        }
        if (!Array.isArray(warehouses) || warehouses.length < 1){
            warehouses = default_warehouse;
        }
        let cache = {};
        //tinh ti le ton kho se day sang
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
                inventoryNumber: Math.floor(qty),
                isPublish: true
            }).catch(e => {
                //just let's it go. we will update inventory number next time.
            })
        }
    }

    async _write(args, opts={}){
        //kiem tra bat buoc san pham phai co trong luong.
        if (args.product){
            const Product = this.db.getModel('product');
            const product = await Product.findById(args.product);
            if (opts._auto){
                if (!args.price){
                    args.price = product.price;
                }
                if (!args.price_old){
                    args.price_old = product.price;
                }
                if (!args.name){
                    args.name = product.name;
                }
                if (!(product.weight > 0)){
                    product.weight = 1;
                }
            }
            if (!(product.weight > 0)){
                throw new Error('Sản phẩm phải có trọng lượng.');
            }
            if (!args.sku){
                args.sku = product.code + '-U' + args.unit;
            }
        }
        return super._write(args, opts);
    }

    async write(data, opts){
        //phai truyen du den con join sku
        if (data.id){
            delete data.product;
            delete data.unit;
            delete data.sku;
        }else{
            if (!data.product || !data.unit){
                throw new ApiError("product and unit must be provided");
            }
        }
        return this._write(data, opts);
    }
}

module.exports = CNVProduct;
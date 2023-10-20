const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const required = true;

class DMSProduct extends Model {
    constructor(db){
        super("dms_product", {
            id: {pk: true,  datatype: DATATYPES.INTEGER, label: "ID Lilog"},
            dms_id: {datatype: DATATYPES.STRING, required: true, label: "ID DMS (mã sản phẩm)"},
            dms_base_unit_name: {datatype: DATATYPES.STRING, required, label: "DMS Đơn vị lẻ"},
            dms_pack_unit_name: {datatype: DATATYPES.STRING, required, label: "DMS Đơn vị chẵn"},
            dms_hsqd: {datatype: DATATYPES.INTEGER, required, label: "DMS Đơn hệ số qui đổi"},
            base_unit: {datatype: DATATYPES.INTEGER, required, label: "Lilog đơn vị lẻ"},
            pack_unit: {datatype: DATATYPES.INTEGER, required, label: "Lilog đơn vị chẵn"},
            last_sync: {datatype: DATATYPES.TIMESTAMPTZ, required, label: "Đồng bộ lúc"},
            message: {datatype: DATATYPES.STRING_LONG, label: "Message"},
        }, db)
    }
    async init(){
        await super.init();
        await this.pool.query(`CREATE UNIQUE INDEX idx_unique_dms_id ON ${this.tableName} (dms_id) WHERE dms_id > 0`)
    }

    permissions(){
        return {
            read: auth.MANAGE.id,
            write: auth.MANAGE.id,
            pull: auth.MANAGE
        }
    }
    async write(args, opts={}){
        if (args.is_new){
            args.last_sync = new Date(1970, 1, 1);
        }
        return this._write(args, opts);
    }

    /**
     * Convert mro product id to lilog product
     * @param {*} dms_id 
     * @returns 
     */
    async get_product(line){
        const Product = this.db.getModel('product');
        let map = await this.first([['dms_id', '=', line.ma_sp]]);
        if (map){
            let product = await Product.findById(map.id);
            if (line.ten_dvt == map.dms_base_unit_name){
                product.default_uom = map.base_unit;
            }else if (line.ten_dvt == map.dms_pack_unit_name){
                product.default_uom = map.pack_unit;
            }
            return product;
        }
        throw new Error('Cannot find product ' + line.ma_sp);
    }

    async pull(){
        const db = this.db;
        const DMSProduct = db.getModel('dms.product');
        const Product = db.getModel('product');
        const ProductUnit = db.getModel('product.units');
        const Unit = db.getModel('res.unit');
        const ServiceProvider = db.getModel('sys.service.provider');
        const Setting = db.getModel('res.setting');
        const client_id = await Setting.readStr('integ.dms.client')
        let client = await ServiceProvider.get_provider(client_id);
        let page = 1;
        while(true){
            const products = await client.get_products({
                page_size: 200,
                page_number: page
            });
            if (products.length <= 0){
                break;
            }
            for(let product of products){
                if (!product.hsqd){
                    product.hsqd = 1;//hsqd mac dinh
                }
                let dms = await DMSProduct.first([['dms_id', '=', product.ma_sp]]);
                //du doan don vi chan.
                if (dms){
                    let pack_unit = await ProductUnit.first(
                        [['product', '=', dms.id], ['unit.factor', '=', product.hsqd]], 
                        {includes: ['unit'], fields: ['unit.id', 'unit.factor']});
                    await DMSProduct.write({
                        id: dms.id,
                        dms_id: product.ma_sp,
                        dms_base_unit_name: product.dvt_le,
                        dms_pack_unit_name: product.dvt_chan,
                        dms_hsqd: product.hsqd,
                        pack_unit: pack_unit ? pack_unit.unit_id : undefined,
                        last_sync: new Date(),
                        message: 'Update from DMS',
                    }).catch(err => {
                        console.log(err)
                    })
                    continue;
                }
                let lilog = await Product.first([['code', '=', product.ma_sp]]);
                if (lilog){
                    let pack_unit = await ProductUnit.first(
                        [['product', '=', lilog.id], ['unit.factor', '=', product.hsqd]], 
                        {includes: ['unit'], fields: ['unit.id', 'unit.factor']});
                    if (!pack_unit){
                        pack_unit = await Unit.first([['factor', '=', product.hsqd]]);
                    }else{
                        pack_unit.id = pack_unit.unit_id;
                    }
                    //nếu default khoong phai don vi co ban?
                    let default_unit = await Unit.findById(lilog.default_uom);
                    await DMSProduct.write({
                        id: lilog.id,
                        dms_id: product.ma_sp,
                        dms_base_unit_name: product.dvt_le,
                        dms_pack_unit_name: product.dvt_chan,
                        dms_hsqd: product.hsqd,
                        base_unit: default_unit.factor == 1 ? lilog.default_uom : 1,
                        pack_unit: pack_unit ? pack_unit.id : 1,
                        last_sync: new Date(),
                        message: 'Create from DMS',
                    }).catch(err => {
                        console.log(err)
                    })
                }
            }
            page++;
        }
    }
}

module.exports = DMSProduct;
const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class Product extends Model {
    constructor(db){
        let unitModel = db.getModel('res.unit');
        super("product", {
            id: {pk: true, datatype: "serial", label: "ID"},
            name: {datatype: "VARCHAR(100)", required: true, label: "Tên"},
            code: {datatype: "VARCHAR(50)", unique: true, required: true, label: "Mã hệ thống"},
            image: {datatype: "VARCHAR(500)", label: "Ảnh"},
            category_id: {datatype: "integer", relationship: {to: "product_category", model: 'product.category'}, label: "Danh mục"},
            manufacturer_id: {datatype: "integer", relationship: {to: "product_manufacturer", model: 'product.manufacturer'}, label: "Hãng sản xuất"},
            base_id: {datatype: DATATYPES.INTEGER, relationship: {to: "product", model: 'self'}, label: "Sản phẩm cha"},
            purchasable: {datatype: DATATYPES.BOOLEAN, required: true, label: "Có thể mua hàng"},
            salable: {datatype: DATATYPES.BOOLEAN, required: true, label: "Có thể bán"},
            list_price: {datatype: DATATYPES.INTEGER, required: true, label: "Giá niêm yết"},
            cost_price: {datatype: DATATYPES.INTEGER, required: true, label: "Giá vốn"},
            default_uom: {datatype: DATATYPES.INTEGER, relationship: {model: unitModel}, label: "Đơn vị tính mặc định"},
            description: {datatype: DATATYPES.TEXT, label: "Mô tả"}
        }, db)
        let attributeModel = db.getModel('product.attribute');
        this.attributes = new Model("product_attribute_values", {
            product_id: {pk: true, datatype: 'integer', relationship: {to: 'product', model: this}},
            attribute_id: {pk: true, datatype: 'integer', relationship: {to: 'product_attribute', model: attributeModel}},
            string_value: {datatype: "VARCHAR(500)"},
            integer_value: {datatype: "integer"},
            double_value: {datatype: "DOUBLE PRECISION"},
            unit_id: {datatype: "integer", relationship: {to: "res_unit", model: unitModel}}
        }, db);
    }
    async init(){
        await super.init();
        await this.attributes.init();
    }
    async sync(){
        await super.sync();
        await this.attributes.sync();
    }

    permissions(){
        return {
            read: true,
            write: auth.MANAGE.id
        }
    }

    async write(args, options){
        //TODO: all this should be in one transaction
        let rs = await super.write(args, options);
        if (args.attributes && args.attributes.length){
            for(let attribute of args.attributes){
                if (attribute._remove === true){
                    await this.attributes.remove([['product_id', '=', rs.id], ['attribute_id', '=', attribute.attribute_id]])
                }else{
                    let record = {
                        _update: attribute._update,
                        product_id: rs.id, 
                        attribute_id: attribute.attribute_id, 
                        unit_id: attribute.unit_id}
                    switch(attribute.datatype){
                        case 'double': record.double_value = parseFloat(attribute.value); break;
                        case 'integer': record.integer_value = parseInt(attribute.value); break;
                        default: record.string_value = attribute.value.toString(); break;
                    }
                    await this.attributes.write(record,{return: false});
                }
            }
        }
        return rs;
    }
    async read(domains, options){
        let records = await super.search(domains, options);
        for(let i=0; i<records.length; i++){
            let items = await this.attributes.search([['product_id', '=', records[i].id]], 
                {includes: ['unit_id', 'attribute_id'], 
                fields: ['string_value', 'integer_value', 'double_value', 'unit_id.id', 'attribute_id.id',
                    'unit_id.display_name', 'attribute_id.display_name', 'attribute_id.datatype']});
            records[i].attributes = items.map(item => {
                let value = item.string_value;
                switch (item.attribute_id_datatype ){
                    case "integer": value = item.integer_value; break;
                    case "double": value = item.double_value; break;
                }
                return {
                    attribute_id: item.attribute_id,
                    unit_id: item.unit_id,
                    unit_name: item.unit_id_display_name,
                    attribute_name: item.attribute_id_display_name,
                    datatype: item.attribute_id_datatype,
                    value
                }
            });
        }
        return records;
    }

    async search(domains, options){
        if (options && options.q){
            domains = domains || [];
            domains.push('|');
            domains.push(['code', 'ilike', options.q]);
            domains.push(['name', 'ilike', options.q]);
        }
        let records = await super.search(domains, options);
        records = records.map(r => {
            r.display_name = r.code + "." + r.name;
            return r;
        });
        return records;
    }
}

module.exports = Product;
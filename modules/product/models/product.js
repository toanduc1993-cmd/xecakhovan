const {Model, DATATYPES} = require('template-core').models;
const { option } = require('yargs');
const auth = require('../auth');

class ProductUnit extends Model {
    constructor(db){
        super("product_units", {
            product: {pk: true, datatype: DATATYPES.INTEGER, relationship: {to: 'product', ondelete: 'CASCADE'}, label: 'ID sản phẩm'},
            unit: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'res.unit', ondelete: 'CASCADE'}, label: 'ID đơn vị'},
        }, db);
        this.name = "product.units";
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id
        }
    }
}

const PRODUCT_CODE_CHAR_0 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const PRODUCT_CODE_CHAR_N = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
function increase_prefix(pre){
    let _chars = pre.split('');
    for (let i = _chars.length - 1; i >= 0; i--)
    {
        var _char = _chars[i];
        let _index;
        let Chars = i > 0 ? PRODUCT_CODE_CHAR_N : PRODUCT_CODE_CHAR_0;

        _index = Chars.indexOf(_char);
        if (_index < Chars.length - 1)
        {
            _index++;
            _chars[i] = Chars[_index];
            return _chars.join('');
        }else{
            _chars[i] = Chars[0];
        }
    }
    return _chars.join('') + PRODUCT_CODE_CHAR_N[0];
}

class Product extends Model {
    constructor(db){
        let unitModel = db.getModel('res.unit');
        super("product", {
            id: {pk: true, datatype: "serial", label: "ID"},
            name: {datatype: DATATYPES.STRING, required: true, label: "Tên"},
            code: {datatype: "VARCHAR(50)", unique: true, required: true, label: "Mã hệ thống"},
            image: {datatype: "VARCHAR(500)", label: "Ảnh"},
            category_id: {datatype: "integer", relationship: {to: "product_category", model: 'product.category'}, label: "Danh mục"},
            manufacturer_id: {datatype: "integer", relationship: {to: "product_manufacturer", model: 'product.manufacturer'}, label: "Hãng sản xuất"},
            base_id: {datatype: DATATYPES.INTEGER, relationship: {to: "product", model: 'self'}, label: "Sản phẩm cha"},
            purchasable: {datatype: DATATYPES.BOOLEAN, required: true, label: "Có thể mua hàng"},
            salable: {datatype: DATATYPES.BOOLEAN, required: true, label: "Có thể bán"},
            list_price: {datatype: DATATYPES.INTEGER, required: true, label: "Giá niêm yết"},
            cogs: {datatype: DATATYPES.FLOAT, label: 'Giá vốn', default: 0}, //cost of goods sold
            barcode: {datatype: DATATYPES.STRING, label: "Mã vạch"},
            item_per_pallet: {datatype: DATATYPES.INTEGER, label: "Số lượng trên một pallet"},
            life_time: {datatype: DATATYPES.INTEGER, label: "Thời hạn sử dụng"}, //in months
            weight: {datatype: DATATYPES.FLOAT, label: "Trọng lượng"},
            default_uom: {datatype: DATATYPES.INTEGER, relationship: {model: unitModel}, label: "Đơn vị tính mặc định"},
            description: {datatype: DATATYPES.TEXT, label: "Mô tả"},
            tsv: {datatype: DATATYPES.TSVECTOR, label: "Text search"},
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

        //a product is associated with multiple packing units
        this.units = new ProductUnit(db);
        db.register_instance('product.units', this.units);
    }
    async init(){
        await super.init();
        await this.attributes.init();

        await this.pool.query('CREATE INDEX product_tsidx ON product USING GIN (tsv)');
        await this.pool.query(`CREATE TRIGGER product_tsv_update BEFORE INSERT OR UPDATE
        ON product FOR EACH ROW EXECUTE PROCEDURE
        tsvector_update_trigger(tsv, 'pg_catalog.simple', name);`);
        //
        /**
        CREATE INDEX product_tsidx ON product USING GIN (tsv);

         * Simple text search
         *
         * UPDATE product SET tsv = to_tsvector('simple', coalesce(name,''));
         *  
CREATE TRIGGER product_tsv_update BEFORE INSERT OR UPDATE
ON product FOR EACH ROW EXECUTE PROCEDURE
tsvector_update_trigger(tsv, 'pg_catalog.simple', name);

** Unaccent text search
** make sure unaccent is installed. Run only once for a database: CREATE EXTENSION unaccent;

CREATE TEXT search configuration public.vn (COPY = pg_catalog.simple);

alter text search configuration vn 
alter mapping for hword, hword_part, word
with unaccent, simple;

CREATE TRIGGER product_tsv_update BEFORE INSERT OR UPDATE
ON product FOR EACH ROW EXECUTE PROCEDURE
tsvector_update_trigger(tsv, 'public.vn', name);
         */
    }
    async sync(){
        await super.sync();
        await this.attributes.sync();
    }

    permissions(){
        return {
            read: true,
            delete: auth.DELETE.id,
            get_units: true,
            write: auth.MANAGE.id
        }
    }

    async next_code(product){
        const Setting = this.db.getModel('res.setting');
        const Seq = this.db.getModel("res.sequence");
        let prefix = await Setting.readStr('product.code.prefix');
        let length = await Setting.readInt('product.code.suffix-length', 4);
        if (!prefix) prefix = "1A";
        //khong su dung cac dau so nay de giam nguy co trung ma sp voi cac he thong khac
        if (["SP", "S3", "1V"].includes(prefix)){
            prefix = increase_prefix(prefix);
            await Setting.write({id: 'product.code.prefix', _value: prefix});
        }
        product.prefix = prefix;
        let def = {
            format: `${prefix}{sequence:${"0".repeat(length)}}`,
            key: `product:code:${prefix}`,
            start: 1, step: 1, lifetime: 0
        }
        let code = await Seq.generate(def, product);
        if (code.length > (prefix.length + length)){
            prefix = increase_prefix(prefix);
            await Setting.write({id: 'product.code.prefix', _value: prefix});
            def.format = `${prefix}{sequence:${"0".repeat(length)}}`;
            code = await Seq.generate(def, product);
        }
        return code;
    }

    async write(args, options){
        //TODO: all this should be in one transaction
        if (!args.id && !args.code){
            args.code = await this.next_code(args);
        }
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
        if (args.units){
            args.units = args.units.filter(u => !!u);
            let current_units = await this.units.search([['product', '=', rs.id]]);
            for(let unit of current_units){
                if (!args.units.find(u => u == unit.unit)){
                    await this.units.remove([['product', '=', rs.id], ['unit', '=', unit.unit]]);
                }else{
                    args.units = args.units.filter(u => u != unit.unit);
                }
            }
            for(let unit of args.units){
                await this.units.write({product: rs.id, unit}, {return: false});
            }
        }
        return rs;
    }

    async get_units(product){
        if (!parseInt(product)){
            return []
        }
        let units = await this.units.search([['product', '=', product]], {
            includes: ['unit'],
            fields: ['unit.id', 'unit.display_name', 'unit.factor', 'unit.rate']
        });
        return units.map(u => {
            u.id = u.unit_id;
            u.name = u.unit_display_name;
            u.factor = u.unit_factor;
            u.rate = u.unit_rate;
            return u;
        })
    }

    async get_base_unit(product){
        let unit = await this.units.search([['product', '=', product], ['unit.factor', '=', 1]], 
            {includes: ['unit'], fields: ['unit.id', 'unit.display_name', 'unit.factor', 'unit.rate']});
        if (unit.length){
            return {
                id: unit[0].unit_id, name: unit[0].unit_display_name,
                factor: unit[0].unit_factor, rate: unit[0].unit_rate
            }
        }else{
            return {
                id: 1, name: 'Unit', factor: 1, rate: 1
            }
        }
    }

    async read(domains, options){
        const Inventory = this.db.getModel('wh.inventory');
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
            let units = await this.units.search([['product', '=', records[i].id]], {
                includes: ['unit'],
                fields: ['unit.id', 'unit.display_name', 'unit.factor']
            });
            records[i].units = units.map(u => u.unit_id);
            records[i].units_full = units;
            if (options.get_instock){
                let instock_data = await Inventory.instock_by_warehouse(records[i].id);
                records[i].instock = instock_data.reduce((prev, item) => {return prev + item.quantity}, 0);
                records[i].instock_data = instock_data;
            }
        }
        return records;
    }

    async search(domains, options){
        options = options || {};
        if (options && options.q){
            domains = domains || [];
            domains.push('|');
            domains.push('|');
            domains.push(['code', 'ilike', options.q]);
            domains.push(['name', 'ilike', options.q]);
            domains.push(['tsv', 'tsplain', options.q]);
        }
        let records = await super.search(domains, options);
        records = records.map(r => {
            r.display_name = r.code + "." + r.name;
            return r;
        });

        //const Line = this.db.getModel('sale.order.line');
        const Inventory = this.db.getModel('wh.inventory');
        for(let r of records){
            if (options.include_base_unit){
                let unit = await this.units.search([['product', '=', r.id], ['unit.factor', '=', 1]], {includes: ['unit'], fields: ['unit.id', 'unit.display_name']});
                if (unit.length){
                    r.base_unit = {
                        id: unit[0].unit_id, name: unit[0].unit_display_name
                    }
                }else{
                    r.base_unit = {
                        id: 0, name: 'Unit'
                    }
                }
            }
            if (options.get_instock){
                let instock_data = await Inventory.instock_by_warehouse(r.id);
                r.instock = instock_data.reduce((prev, item) => {return prev + item.quantity}, 0);
                r.instock_data = instock_data;
            }
        }
        return records;
    }
}

module.exports = Product;
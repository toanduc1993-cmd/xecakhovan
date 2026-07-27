const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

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
            //Thumbnail của ảnh mặc định (denormalize như `image`) — catalog/app đọc thẳng, khỏi join
            //product_image. NULL ⇒ ảnh cũ chưa sinh thumb, client tự fallback về `image`.
            thumb_image: {datatype: "VARCHAR(500)", label: "Ảnh thu nhỏ"},
            category_id: {datatype: "integer", relationship: {to: "product_category", model: 'product.category'}, label: "Danh mục"},
            manufacturer_id: {datatype: "integer", relationship: {to: "product_manufacturer", model: 'product.manufacturer'}, label: "Hãng sản xuất"},
            manufacturer_code: {datatype: DATATYPES.STRING, label: "Mã sản phẩm"},
            base_id: {datatype: DATATYPES.INTEGER, relationship: {to: "product", model: 'self'}, label: "Sản phẩm cha"},
            purchasable: {datatype: DATATYPES.BOOLEAN, required: true, label: "Có thể mua hàng"},
            salable: {datatype: DATATYPES.BOOLEAN, required: true, label: "Có thể bán hàng"},
            inv_issuable: {datatype: DATATYPES.BOOLEAN, required: true, label: "Có thể xuất hàng", default: true},
            inv_receivable: {datatype: DATATYPES.BOOLEAN, required: true, label: "Có thể nhập hàng", default: true},
            list_price: {datatype: DATATYPES.INTEGER, required: true, label: "Giá niêm yết"},
            cogs: {datatype: DATATYPES.FLOAT, label: 'Giá vốn', default: 0}, //cost of goods sold
            barcode: {datatype: DATATYPES.STRING, label: "Mã vạch", unique: true},
            item_per_pallet: {datatype: DATATYPES.INTEGER, label: "Số lượng trên một pallet"},
            life_time: {datatype: DATATYPES.INTEGER, label: "Thời hạn sử dụng"}, //in months
            weight: {datatype: DATATYPES.FLOAT, label: "Trọng lượng"},
            default_uom: {datatype: DATATYPES.INTEGER, relationship: {model: unitModel}, label: "Đơn vị tính mặc định"},
            description: {datatype: DATATYPES.TEXT, label: "Mô tả"},
            tsv: {datatype: DATATYPES.TSVECTOR, label: "Text search", computed: true, importable: false},
            vat: {datatype: DATATYPES.PERCENT, label: 'VAT', default: 10},
            is_combo: {datatype: DATATYPES.BOOLEAN, label: "Combo?", default: false},
            //phuc vu rieng btcom
            items_per_box: {datatype: DATATYPES.INTEGER, label: "Quy cách", default: 0},
            //phuc vu MRO
            catalog_page:{datatype: DATATYPES.STRING, label: "Trang catalog"},
            origin:{datatype: DATATYPES.STRING, label: "Xuất xứ"},
            mro_warranty:{datatype: DATATYPES.STRING, label: "MRO bảo hành"},
            mro_size:{datatype: DATATYPES.STRING, label: "MRO Kích thước"},
            mro_search_kewords:{datatype: DATATYPES.STRING, label: "MRO từ khóa tìm kiếm"},
            ecommerce_name: {datatype: DATATYPES.STRING_LONG, label: "Tên TMĐT"},
        }, db)
    }
    async init(){
        await super.init();
        await this.pool.query('CREATE INDEX product_tsidx ON product USING GIN (tsv)');
        await this.pool.query('create index product_code_trgm on product using gin (code gin_trgm_ops);');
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
    }
    units(){
        return this.db.getModel('product.units');
    }
    attributes(){
        return this.db.getModel('product.attribute.values');
    }
    permissions(){
        return {
            read: true,
            from_codes: true,
            delete: auth.DELETE.id,
            get_units: true,
            write: auth.MANAGE.id,
            find_by_barcode: true,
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
        if (args.id){
            delete args.code;
        }
        let rs = await super.write(args, options);
        if (args.attributes && args.attributes.length){
            for(let attribute of args.attributes){
                if (attribute._remove === true){
                    await this.attributes().remove([['product_id', '=', rs.id], ['attribute_id', '=', attribute.attribute_id]])
                }else{
                    let record = {
                        _update: attribute._update,
                        product_id: rs.id, 
                        attribute_id: attribute.attribute_id, 
                        unit_id: attribute.unit_id}
                        switch (attribute.datatype) {
                            case 'double': record.double_value = parseFloat(attribute.value); break;
                            case 'integer': record.integer_value = parseInt(attribute.value); break; 
                            default: if (attribute.value){
                                record.string_value = attribute.value.toString();
                            }else{
                                record.string_value = "";
                            }
                            break;
                        }
                        await this.attributes().write(record, { return: false });
                }
            }
        }
        if (args.units){
            const Unit = await this.units();
            args.units = args.units.filter(u => !!u);
            //bắt buộc cho đơn vị mặc định vào danh sách unit đóng gói.
            if (args.default_uom && !args.units.includes(args.default_uom)){
                args.units.push(args.default_uom);
            }
            let current_units = await Unit.search([['product', '=', rs.id]]);
            for(let unit of current_units){
                if (!args.units.find(u => u == unit.unit)){
                    await Unit.remove([['product', '=', rs.id], ['unit', '=', unit.unit]]);
                }else{
                    args.units = args.units.filter(u => u != unit.unit);
                }
            }
            for(let unit of args.units){
                await Unit.write({product: rs.id, unit}, {return: false});
            }
        }
        return rs;
    }

    async get_units(product){
        if (!parseInt(product)){
            return []
        }
        let units = await this.units().search([['product', '=', product]], {
            includes: ['unit'],
            fields: ['unit.id', 'unit.name', 'unit.display_name', 'unit.factor', 'unit.rate', 'unit.precision']
        });
        return units.map(u => {
            return {
                id: u.unit_id,
                name: u.unit_name,
                display_name: u.unit_display_name,
                factor: u.unit_factor,
                rate: u.unit_rate,
                precision: u.unit_precision,
            };
        })
    }
    async check_unit(product, unit){
        if (!product || !unit){
            return false;
        }
        return this.units().first([['product', '=', product], ['unit', '=', unit]], {
            includes: ['unit'],
            fields: ['*', 'unit.factor', 'unit.rate', 'unit.display_name']
        });
    }

    async get_base_unit(product){
        
        let unit = await this.units().search([['product', '=', product], ['unit.factor', '=', 1]], 
            {includes: ['unit'], fields: [
                'unit.id', 
                'unit.precision',
                'unit.display_name', 'unit.factor', 'unit.rate']});
        if (unit.length){
            return {
                id: unit[0].unit_id, name: unit[0].unit_display_name,
                precision: unit[0].unit_precision,
                factor: unit[0].unit_factor, rate: unit[0].unit_rate
            }
        }else{
            const p = await this.findById(product);
            if (p.default_uom){
                const Unit = this.db.getModel('res.unit');
                let du = await Unit.first([['id', '=', p.default_uom]]);
                if (du && du.factor == 1){
                    return du;
                }
            }
            return {
                id: 1, name: 'Unit', 
                precision: 2,
                factor: 1, rate: 1
            }
        }
    }

    async read(domains, options={}){
        const Inventory = this.db.getModel('wh.inventory');
        let records = await super.search(domains, options);
        for(let i=0; i<records.length; i++){
            let items = await this.attributes().search([['product_id', '=', records[i].id]], 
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
            let units = await this.units().search([['product', '=', records[i].id]], {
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
            if (r.catalog_page == 'SP_TAM'){
                r.display_name = "[SP Tạm] " + r.code + "." + r.name;
            } else if (!r.salable) {
                r.display_name = "[Ngừng kinh doanh] " + r.code + "." + r.name;
            } else {
                r.display_name = r.code + "." + r.name;
            }
            if (options.dropdown === true){
                r.name = r.display_name;
            }
            return r;
        });

        //const Line = this.db.getModel('sale.order.line');
        const Inventory = this.db.getModel('wh.inventory');
        const Unit = this.db.getModel('res.unit');
        for(let r of records){
            if (options.include_base_unit || options.dropdown){
                let unit = await this.units().search([['product', '=', r.id], ['unit.factor', '=', 1]], {includes: ['unit'], fields: ['unit.id', 'unit.display_name']});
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
            if (options.include_units){
                let units = await this.units().search([['product', '=', r.id]], {includes: ['unit'], fields: [
                    '*', 'unit.factor', 'unit.display_name', 'unit.name'
                ]});
                r.units = units.map(r => { return {
                    id: r.unit, 
                    factor: r.unit_factor,
                    name: r.unit_name,
                    display_name: r.unit_display_name,
                }});
            }
            if (options.get_instock){
                let instock_data = await Inventory.instock_by_warehouse(r.id);
                r.instock = instock_data.reduce((prev, item) => {return prev + item.quantity}, 0);
                r.instock_data = instock_data;
            }
            //dropdown (model-search) chỉ cần code/name để hiển thị — bỏ qua việc
            //resolve default_uom cho từng dòng (gây N+1 res_unit findById khi gõ tìm).
            if (!options.dropdown && r.default_uom){
                let default_uom = await Unit.findById(r.default_uom);
                r.default_uom_price = r.list_price * default_uom.factor;
                if (Array.isArray(r.units)){
                    if (!r.units.find(r => r.id == r.default_uom)){
                        r.units.push({
                            id: default_uom.id,
                            name: default_uom.display_name,
                            factor: default_uom.factor
                        })
                    }
                }
            }else{
                r.default_uom_price = r.list_price;
            }
        }
        return records;
    }

    async from_codes(codes, opts){
        let result = {};
        codes = codes.filter(c => c).map(c => c.toString().trim());
        if (codes.length <= 100){
            let products = await this.search([['code', 'IN', codes]]);
            for(let p of products){
                result[p.code] = p;
            }
        }else{
            for(let code of codes){
                let product = await this.first([['code', '=', code]]);
                if (!product){
                    if (opts && opts.strict === false){
                        //bỏ qua, không báo lỗi.
                        continue;
                    }
                    throw new Error(`Không tìm thấy sản phẩm: "${code}"`);
                }
                result[product.code] = product;
            }
        }
        return result;
    }
    
    async find_by_barcode(code){
        const Units = this.db.getModel('product.units');
        const unit = await Units.first([['barcode', '=', code]]);
        let product;
        if (unit){
            product = await this.findById(unit.product);
            product.unit = unit.unit;
        }else{
            let codes = code.split('-');
            if (codes.length > 1 && !isNaN(codes[1])){
                product = await this.first([['barcode', '=', codes[0]]]);
                product.unit = parseInt(codes[1]);
            }else{
                product = await this.first([['barcode', '=', codes[0]]]);
                product.unit = product.default_uom;
            }
        }
        return product;
    }

    importable_fields(){
        let fields = super.importable_fields();
        return fields.concat([
            {field: 'units', label: 'Đơn vị đóng gói (phân tách bằng dấu ",")', required: false}
        ])
    }

    async _import(args, opts){
        if (args.units){
            if (typeof args.units === 'string'){
                args.units = args.units.split(',').map(u => parseInt(u.trim())).filter(u => !!u);
            }else if (typeof args.units === 'number'){
                args.units = [args.units];
            }else{
                throw new Error('Invalid units value');
            }
        }
        //remap data.
        const field_map = {
            "Tên": "name",
            "Mã": "code",
            "Danh mục":"category_id",
            "Hãng sản xuất":"manufacturer_id",
            "Mã nhà sản xuất":"manufacturer_code",
            "Giá thị trường":"list_price",
            "Đơn vị tính":"default_uom",
            "Phần trăm VAT":"vat",
            "Trang catalog":"catalog_page",
            "Xuất xứ":"origin",
            "Bảo hành":"mro_warranty",
            "Kích thước":"mro_size",
            "Từ khóa tìm kiếm":"mro_search_kewords",
        }
        let fields = Object.keys(field_map);
        for(let field of fields){
            if (args[field]){
                let real_field = field_map[field];
                args[real_field] = args[field];
                delete args[field];
            }
        }
        if (args["Ngừng kinh doanh"]){
            args.salable = args["Ngừng kinh doanh"] != 1;
        }
        //map attributes.
        if (args.Spec){
            let specs = args.Spec.split(";;");
            args.attributes = [];
            const Attribute = this.db.getModel('product.attribute');
            const CategoryAttr = this.db.getModel('product.category.attribute');
            const AV = this.attributes();
            for(let spec of specs){
                let kv = spec.split("::");
                if (kv.length == 2){
                    let key = kv[0], val = kv[1];
                    let attr = await Attribute.first([["display_name", "=", key]]);
                    let cattr = await CategoryAttr.first([['category_id', '=', args.category_id], ['attribute_id', '=', attr.id]]);
                    if (attr && cattr){
                        let _update = false;
                        if (args.id){
                            let exist = await AV.first([['attribute_id', '=', attr.id], ['product_id', '=', args.id]]);
                            if (exist){
                                _update = true;
                            }
                        }
                        args.attributes.push({
                            _remove: false,
                            _update,
                            attribute_id: attr.id,
                            value: val,
                            datatype: attr.datatype,
                            unit_id: cattr.unit_id,
                        });
                    }

                }
            }
            //remove
            if (args.id){
                let db_av = await AV.search([['product_id', '=', args.id]]);
                for(let av of db_av){
                    if (!args.attributes.find(a => a.attribute_id == av.attribute_id)){
                        await AV.remove([['attribute_id', '=', av.attribute_id], ['product_id', '=', args.id]]);
                    }
                }
            }
        }


        return this.write(args, opts);
    }
}

module.exports = Product;

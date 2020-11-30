const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class ProductCategory extends Model {
    constructor(db){
        super("product_category", {
            id: {pk: true, datatype: "serial"},
            name: {datatype: "VARCHAR(100)", required: true, label: "Tên"},
            code: {datatype: "VARCHAR(50)", unique: true, required: true, label: "Mã"},
            parent_id: {datatype: "integer", relationship: {to: 'product_category'}, label: "Danh mục cha"},
            ordering: {datatype: DATATYPES.INTEGER, label: "Thứ tự"}
        }, db)

        let attributeModel = db.getModel('product.attribute');
        let unitModel = db.getModel('res.unit');
        this.attributes = new Model("product_category_attribute", {
            category_id: {pk: true, datatype: 'integer', relationship: {to: 'product_category'}},
            attribute_id: {pk: true, datatype: 'integer', relationship: {to: 'product_attribute', model: attributeModel}},
            unit_id: {datatype: "integer", relationship: {to: "res_unit", model: unitModel}}
        }, db)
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
            tree: true,
            list: true,
            write: auth.MANAGE_CATEGORY.id
        }
    }

    async tree(){
        let all = await this.search([], {orderBy: 'ordering ASC'});
        for(let c of all){
            c.children = all.filter(child => child.parent_id == c.id);
        }
        function descendant(node){
            let ids = node.children.map(c => c.id);
            for(let child of node.children){
                ids = ids.concat(descendant(child));
            }
            return ids;
        }
        for(let c of all){
            c.descendant = descendant(c);
        }
        return all.filter(c => !c.parent_id);
    }

    async write(args, options){
        if (args.parent_id == ""){
            delete args.parent_id;
        }
        //TODO: all this should be in one transaction
        let rs = await super.write(args, options);
        if (args.attributes && args.attributes.length){
            for(let attribute of args.attributes){
                if (attribute._remove === true){
                    await this.attributes.remove([['category_id', '=', rs.id], ['attribute_id', '=', attribute.attribute_id]])
                }else{
                    attribute.category_id = rs.id;
                    await this.attributes.write(attribute, {return: false})
                }
            }
        }
        return rs;
    }
    async search(domains, options){
        let records = await super.search(domains, options);
        if (options && options.path === true){
            function ancestor(parent, prefix){
                let items = records.filter(r => r.parent_id == parent);
                for(let item of items){
                    item.ancestor_path = prefix;
                    item.fullpath = [prefix, item.name].filter(r => r != "").join(" » ")
                    ancestor(item.id, item.fullpath);
                }
            }
            ancestor(null, "");
        }
        return records;
    }

    list(domains, options){
        return this.search(domains, {path: true});
    }
    
    async read(domains, options){
        let records = await super.search(domains, options);
        for(let i=0; i<records.length; i++){
            if (true){
                let items = await this.attributes.search([['product_category_attribute.category_id', '=', records[i].id]], 
                    {includes: ['unit_id', 'attribute_id'], 
                    fields: ['product_category_attribute.category_id', 'unit_id.display_name', 
                        'unit_id.id', 'attribute_id.id',
                        'unit_id.symbol',
                        'attribute_id.datatype', 'attribute_id.display_name']});
                records[i].attributes = items.map(item => {
                    return {
                        category_id: item.category_id,
                        attribute_id: item.attribute_id,
                        unit_id: item.unit_id,
                        unit_name: item.unit_id_display_name,
                        unit_symbol: item.unit_id_symbol,
                        datatype: item.attribute_id_datatype,
                        attribute_name: item.attribute_id_display_name
                    }
                });
            }
        }
        return records;
    }

    async _import(args, options){
        //convert parent_code to parent_id
        if (args.parent_code){
            let parent = await this.findOne([['code', '=', args.parent_code]]);
            args.parent_id = parent.id;
        }
        return this.write(args, options);
    }

    importable_fields(){
        let fields = super.importable_fields();
        fields.push({
            field: 'parent_code', label: 'Mã danh mục cha'
        });
        return fields;
    }
}

module.exports = ProductCategory;
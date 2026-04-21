const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class SupplierProduct extends Model {
    constructor(db){
        let product = db.getModel("product");
        super("product_supplier_product", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            product: {datatype: DATATYPES.INTEGER, relationship: {model: 'product', ondelete: "CASCADE"}, label: 'ID sản phẩm', required: true},
            supplier: {datatype: DATATYPES.INTEGER, relationship: {model: 'product.supplier', ondelete: "CASCADE"}, label: 'ID nhà cung cấp', required: true},
            owner: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.storer', ondelete: "CASCADE", to: 'wh_storer'}, label: "Chủ hàng"},
            price: {datatype: DATATYPES.INTEGER, required: true, label: 'Giá'},  
        }, db);
        this.product = product;
        this._unique = ['product', 'supplier', 'owner'];
        this._depends_on = ['wh.storer'];
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id,
            delete_list: auth.MANAGE.id,
        }
    }

    async write(args, options){
        options = options || {};
        if (!args.id && !args.owner){
            //nếu tạo mới mà khong có owner thì check thủ công.
            //vì unique index coi NULL != NULL
            let exist = await this.first([['product', '=', args.product], ['supplier', '=', args.supplier], ['owner', '=', 'NULL']]);
            if (exist){
                throw new Error("Sản phẩm đã tồn tại");
            }
        }
        return super.write(args, options);
    }
    async search(domains, options={}){
        let d = domains || [];
        if (!this._user_can(auth.VIEW_ALL_STORER)){
            d = d.slice(0); //clone array
            if (!options.joins) options.joins = [];
            let join = options.joins.find(j => j.as == 'owneruser');
            if (!join){
                options.joins.push({to: 'wh.storer.user', as: 'owneruser', by: 'owner', column: 'storer'})
            }
            d.push('|')
            d.push(['owneruser.party', '=', this.user.party_id]);
            d.push(['owner', '=', 'NULL']);
        }
        return this._search(d, options);
    }

    importable_fields(){
        let fields = super.importable_fields();
        fields.push({field: 'product_code', label: 'Mã sản phẩm'});
        return fields;
    }
    
    async _import(args, options){
        if (!args.product && args.product_code){
            let p = await this.product.findOne([['code', '=', args.product_code]]);
            args.product = p.id;
        }
        return this.write(args, options);
    }

    async delete_list(map){
        let count = 0;
        try {
            for(let m of map){
                await this.remove([['id', '=', m.id]]);
                count++;
            }
        } catch (error) {
            this.db.app.logger.error({err: error.message, deleted_so_far: count, total: map.length}, 'supplier.product delete_list partial failure');
        }
        return {
            count
        }
    }
}

module.exports = SupplierProduct;
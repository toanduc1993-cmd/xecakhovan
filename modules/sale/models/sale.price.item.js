const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class SalePriceItem extends Model {
    constructor(db){
        super("sale_price_item", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: {model: 'product', ondelete: "CASCADE"}},
            sale_price: {datatype: DATATYPES.INTEGER, required, label: 'Bảng giá', relationship: {model: 'sale.price', ondelete: "CASCADE"}},
            price: {datatype: DATATYPES.FLOAT, required, label: 'Giá'},
        }, db);
        this._unique = ['product', 'sale_price'];
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.PRICE.id,
            delete: auth.MANAGE.id,
        }
    }
    async write(args, options){
        if (!this._user_can(auth.ALL_STORER)){
            const SPS = this.db.getModel('sale.price.storer');
            let storers = await SPS.search([['sale_price', '=', args.sale_price]]);
            if (storers.length > 0){
                const SU = this.db.getModel('wh.storer.user');
                let my_storers = await SU.search([['party', '=', this.user.party_id]]);
                my_storers = my_storers.map(s => s.storer);
                if (!storers.find(s => my_storers.includes(s.storer))){
                    throw new Error('Bạn không được quyền thực hiện với chủ hàng hiện tại.');
                }
            }
        }
        const rs = await this._write(args, options);
        rs.product_id = args.product;
        rs.sale_price = args.sale_price;
        this._publish_change(rs);
        return rs;
    }
    _import(args, opts) {
        //gọi hàm write để bắn event.
        return this.write(args, opts);
    }
}

module.exports = SalePriceItem;
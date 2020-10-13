const {Model, DATATYPES} = require('template-core').models;

class ProductPriceHistory extends Model {
    constructor(db){
        let product = db.getModel("product");
        super("product_price_history", {
            id: {pk: true, datatype: "serial", label:"ID"},
            product: {datatype: DATATYPES.INTEGER, relationship: {model: product, ondelete: "CASCADE"}, label: 'Sản phẩm'},
            supplier: {datatype: DATATYPES.INTEGER, relationship: {model: "product.supplier", ondelete: "CASCADE"}, label: 'Nhà cung cấp'},
            price: {datatype: DATATYPES.INTEGER, required: true, label:"Giá"},
            start_date: {datatype: DATATYPES.TIMESTAMPTZ, required: true, label:"Ngày bắt đầu"},
            end_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày kết thúc"}
        }, db);
        this.product = product;
    }

    async latest(){
        let result = await this.pool.query({
            text: 'SELECT FROM product_price_history WHERE product=$1',
            values: []
        })
    }
}

module.exports = ProductPriceHistory;
const {Model, DATATYPES} = require('template-core').models;

class ProductCrawlMap extends Model {
    constructor(db){
        let product = db.getModel("product");
        super("product_crawl_map", {
            id: {pk: true, datatype: "serial", label:"ID"},
            product: {datatype: DATATYPES.INTEGER, relationship: {model: product, ondelete: "CASCADE"}, label: 'Sản phẩm'},
            supplier: {datatype: DATATYPES.INTEGER, relationship: {model: "product.supplier", ondelete: "CASCADE"}, label: 'Nhà cung cấp'},
            source_id: {datatype: DATATYPES.SHORT_STRING, required: true},
            url: {datatype: DATATYPES.STRING}
        }, db);
        this.product = product;
    }
}

module.exports = ProductCrawlMap;
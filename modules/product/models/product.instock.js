const {Model, DATATYPES} = require('template-core').models;
const {moneyToText} = require('template-core').utils;
const moment = require('moment');
const auth = require('../auth');

class ProductInstock extends Model {
    constructor(db){
        super("vw_product_instock", {
            id: {datatype: DATATYPES.INTEGER, label: 'Sản phẩm'},
            quantity: {datatype: DATATYPES.FLOAT, label: 'Số lượng'}
        }, db);
        this._depends_on = ['wh.inventory.line'];
    }
    permissions(){
        return {
            read: auth.VIEW.id
        }
    }
    _create_view(){
        let text = `DROP VIEW IF EXISTS vw_product_instock;
        CREATE VIEW vw_product_instock AS
        SELECT product as id, SUM(qty_instock) as quantity
        FROM wh_inventory_line
        WHERE qty_instock > 0
        GROUP BY product`
        return this.pool.query(text);
    }
    async init(){
        await this._create_view();
    }
    async sync(){
        await this._create_view();
    }
    async remove(){
        throw new Error('Cannot delete');
    }
}

module.exports = ProductInstock;
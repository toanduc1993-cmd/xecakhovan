const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const moment = require('moment');
class PuReport01 extends Model {
    constructor(db){
        super("vw_pu_report01", {
            id: {datatype: DATATYPES.INTEGER, label: 'ID'},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày'},
            product: {datatype: DATATYPES.INTEGER, label: "Sản phẩm", relationship: {model: 'product'}},
            in_price: {datatype: DATATYPES.FLOAT, label: "Giá mua"},
            owner: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.storer'}, label: "Chủ hàng"},
            in_quantity_base: {datatype: DATATYPES.FLOAT, label: "Số lượng mua/trả hàng cơ bản"},
            in_cost: {datatype: DATATYPES.FLOAT, label: "Giá trị mua"},
            out_quantity_base: {datatype: DATATYPES.FLOAT, label: "Số lượng bán/trả hàng cơ bản"},
            out_cost: {datatype: DATATYPES.FLOAT, label: "Giá trị bán"},
        }, db);
        this.name = "pu.report01";
    }
    async _drop() {
        return this.pool.query(`DROP VIEW IF EXISTS ${this.tableName};`);
    }
    async init(){
        let text = `DROP VIEW IF EXISTS ${this.tableName};
        CREATE VIEW ${this.tableName} AS
        SELECT
            T1.id,
            T1.receive_date as effective_date,
            T1.product,
            T1.owner,
            T1.qty_base as in_quantity_base,
            T1.quantity as in_quantity,
            T1.price    AS in_price,
            T1.quantity * T1.price AS in_cost,
            0 as out_quantity_base,
            0 as out_quantity,
            0 as out_price,
            0 as out_cost
        FROM wh_inventory_line T1 
        JOIN wh_inventory T2 ON T1.inventory = T2.id
        JOIN pu_liability T3 ON T1.inventory = T3.inventory
        JOIN pu_order T4 ON T3.purchase_order = T4.id
        WHERE T1.status = 3 AND T2.status <> 99
        UNION
        SELECT
            T1.id,
            T1.ship_date as effective_date,
            T1.product,
            T1.owner,
            -T1.qty_base as in_quantity_base,
            -T1.quantity as in_quantity,
            T1.price    AS in_price,
            -T1.quantity * T1.price AS in_cost,
            0 as out_quantity_base,
            0 as out_quantity,
            0 as out_price,
            0 as out_cost 
        FROM wh_inventory_line T1
        JOIN wh_inventory T2 ON T1.inventory = T2.id
        JOIN pu_order_return_inventory T3 ON T1.inventory = T3.inventory
        JOIN pu_order_return T4 ON T3.id = T4.id
        WHERE T1.status = 2 AND T2.status <> 99
        UNION
        SELECT
            T1.id,
            T1.ship_date as effective_date,
            T1.product,
            T1.owner,
            0 as in_quantity_base,
            0 as in_quantity,
            0 AS in_price,
            0 AS in_cost,
            T1.qty_base as out_quantity_base,
            T1.quantity as out_quantity,
            T1.price as out_price,
            T1.quantity * T1.price as out_cost  
        FROM wh_inventory_line T1
        JOIN wh_inventory T2 ON T1.inventory = T2.id
        WHERE T1.status = 2 AND T2.type = 20 AND T2.status <> 99
        UNION
        SELECT
            T1.id,
            T1.receive_date as effective_date,
            T1.product,
            T1.owner,
            0 as in_quantity_base,
            0 as in_quantity,
            0 AS in_price,
            0 AS in_cost,
            -T1.qty_base as out_quantity_base,
            -T1.quantity as out_quantity,
            T1.price as out_price,
            -T1.quantity * T1.price as out_cost  
        FROM wh_inventory_line T1
        JOIN wh_inventory T2 ON T1.inventory = T2.id
        JOIN sale_order_return_inventory T3 ON T1.inventory = T3.inventory
        WHERE T1.status = 3 AND T2.status <> 99`

        return this.pool.query(text);
    }
    async sync(){
        return this.init();
    }
    async write(args, options){}

    permissions(){
        return {
            read: auth.MANAGE.id,
        }
    }

    async _query(text, params){
        let rs = await this.pool.query({
            text, values: params
        });
        return rs.rows;
    }
}

module.exports = PuReport01;
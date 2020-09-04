const {Model, DATATYPES} = require('template-core').models;
const moment = require('moment');

/**
 * This code is using 9999/12/31 as the ultimate date. Hence, it will not work properly after this day.
 * Good luck ;)
 */

class InventoryReport extends Model {
    constructor(db){
        var location = db.getModel("stock.location");
        var product = db.getModel("product");

        super("stock_inventory_report", {
            id: {pk: true, datatype: DATATYPES.SHORT_STRING},
            location: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: location, ondelete: "CASCADE"}},
            product: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: product, ondelete: "CASCADE"}},
            quantity_in: {datatype: DATATYPES.FLOAT, required: true},
            quantity_out: {datatype: DATATYPES.FLOAT, required: true},
            quantity_before: {datatype: DATATYPES.FLOAT, required: true},
            value_in: {datatype: DATATYPES.FLOAT, required: true},
            value_out: {datatype: DATATYPES.FLOAT, required: true},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, required: true},
            effective_before: {datatype: DATATYPES.TIMESTAMPTZ, required: true}
        }, db);

        this.product = product;
    }
    async change(args, opts){
        let _id = `${args.location}-${args.product}-${moment(args.date).format("YYYYMMDD")}`;
        let client = opts._client;

        let report = await client.query({
            text: `SELECT id FROM ${this.tableName} WHERE id=$1`,
            values: [_id]
        });
        args.date = moment(args.date).startOf("day").toDate();

        if (report.rowCount == 1){
            let update_sql = "";
            if (args.quantity > 0){
                update_sql = `UPDATE ${this.tableName} SET quantity_in = quantity_in + $1, value_in = value_in + $2 WHERE id=$3`
            }else{
                update_sql = `UPDATE ${this.tableName} SET quantity_out = quantity_out + $1, value_out = value_out + $2 WHERE id=$3`
            }
            await client.query({
                text: update_sql,
                values: [Math.abs(args.quantity), Math.abs(args.cost), _id]
            });
            let records = await client.query({
                text: `SELECT id FROM ${this.tableName} WHERE location=$1 AND product=$2 AND effective_date > $3`,
                values: [args.location, args.product, args.date]
            });
            if (records.rowCount > 0){
                //shit happen
                for(let row of records.rows){
                    await client.query({
                        text: `UPDATE ${this.tableName} SET quantity_before = quantity_before + $1 WHERE id=$2`,
                        values: [args.quantity, row.id]
                    });
                }
            }
        }else if (report.rowCount == 0){
            let prev = await client.query({
                text: `SELECT id FROM ${this.tableName} 
                WHERE location=$1 AND product=$2 AND effective_date<$3 AND effective_before >= $3`,
                values: [args.location, args.product, args.date]
            });
            let quantity_before = 0;
            let prev_id = false;
            let update_after = false;
            if (prev.rowCount > 0){
                let row = prev.rows[0];
                prev_id = row.id;
                let result = await client.query({
                    text: `SELECT * FROM ${this.tableName} WHERE id=$1 FOR UPDATE`,
                    values: [row.id]
                });
                row = result.rows[0];
                quantity_before = row.quantity_before + row.quantity_in - row.quantity_out;
            }
            let effective_before = new Date(9999, 12, 31);
            let result = await client.query({
                text: `SELECT MIN(effective_date) AS ed FROM ${this.tableName} 
                WHERE location=$1 AND product=$2 AND effective_date > $3`,
                values: [args.location, args.product, args.date]
            });
            if (result.rowCount == 1){
                effective_before = result.rows[0].ed;
                //neu roi vao truong hop nay,
                //can thay doi toan bo quantity_before cua cac ban ghi sau
                update_after = true;
            }
            
            let quantity_in = 0;
            let value_in = 0, value_out = 0;
            if (args.quantity > 0){
                quantity_in = args.quantity;
                value_in = args.cost;
            }
            let quantity_out = Math.abs(args.quantity) - quantity_in;
            value_out = args.cost - value_in;

            await super.write({
                id: _id,
                location: args.location,
                product: args.product,
                quantity_before,
                quantity_in,
                quantity_out,
                value_in,
                value_out,
                effective_date: args.date,
                effective_before: new Date(9999, 12, 31)
            }, opts);
            if (prev_id !== false){
                await client.query({
                    text: `UPDATE ${this.tableName} SET effective_before=$1 WHERE id=$2`,
                    values: [args.date, prev_id]
                });
            }
            if (update_after){
                let records = await client.query({
                    text: `SELECT id FROM ${this.tableName} WHERE location=$1 AND product=$2 AND effective_date > $3`,
                    values: [args.location, args.product, args.date]
                });
                for(let row of records.rows){
                    await client.query({
                        text: `UPDATE ${this.tableName} SET quantity_before = quantity_before + $1 WHERE id=$2`,
                        values: [args.quantity, row.id]
                    });
                }
            }
        }
        return;
    }

    /**
     * args: from, to, location, product
     */
    async get(args){
        args.from = moment(args.dates.start).startOf('day').toDate();
        args.to = moment(args.dates.end).startOf('day').toDate();

        let before_domains = [['location', '=', args.location], ['effective_date', '<=', args.from], ['effective_before', '>', args.from]];
        if (args.product){
            before_domains.push(['product', '=', args.product]);
        }
        let before = await this.search(before_domains);
        
        let during = await this.pool.query({
            text: `SELECT product, SUM(quantity_in) as quantity_in, SUM(quantity_out) as quantity_out, SUM(value_in) AS value_in,
            SUM(value_out) as value_out
            FROM ${this.tableName} WHERE location=$1 AND effective_date > $2 AND effective_date <= $3
            GROUP BY product`,
            values: [args.location, args.from, args.to]
        });

        //combine results.
        let results = {};
        let total = {
            quantity_before: 0,
            quantity_in: 0,
            quantity_out: 0,
            value_in: 0,
            value_out: 0,
            quantity_after: 0
        }
        let product_cache = {};
        let that = this;
        async function get_product(id){
            if (product_cache[id]){
                return product_cache[id];
            }
            product_cache[id] = await that.product.findById(id);
            return product_cache[id];
        }
        for(let row of before){
            let product = await get_product(row.product);
            results[row.product] = {
                product: row.product,
                product_name: product.name,
                product_code: product.code,
                quantity_before: 0,
                quantity_in: 0,
                quantity_out: 0,
                value_in: 0,
                value_out: 0
            }
            if (row.effective_date == args.from){
                results[row.product].quantity_before = row.quantity_before;
                results[row.product].quantity_in += row.quantity_in;
                results[row.product].quantity_out += row.quantity_out
                results[row.product].value_in += row.value_in;
                results[row.product].value_out += row.value_out;
            }else{
                results[row.product].quantity_before = row.quantity_before + row.quantity_in - row.quantity_out;
            }
            results[row.product].quantity_after = results[row.product].quantity_before + results[row.product].quantity_in - results[row.product].quantity_out;
            total.quantity_before += results[row.product].quantity_before;
            total.quantity_in += results[row.product].quantity_in;
            total.quantity_out += results[row.product].quantity_out;
            total.value_in += results[row.product].value_in;
            total.value_out += results[row.product].value_out;
        }
        for(let row of during.rows){
            if (!results[row.product]){
                let product = await get_product(row.product);
                results[row.product] = {
                    product: row.product,
                    product_name: product.name,
                    product_code: product.code,
                    quantity_before: 0,
                    quantity_in: 0,
                    quantity_out: 0,
                    value_in: 0,
                    value_out: 0
                }
            }
            results[row.product].quantity_in += row.quantity_in;
            results[row.product].quantity_out += row.quantity_out;
            results[row.product].value_in += row.value_in;
            results[row.product].value_out += row.value_out;
            results[row.product].quantity_after = results[row.product].quantity_before + results[row.product].quantity_in - results[row.product].quantity_out;

            total.quantity_in += results[row.product].quantity_in;
            total.quantity_out += results[row.product].quantity_out;
            total.value_in += results[row.product].value_in;
            total.value_out += results[row.product].value_out;
        }
        total.quantity_after = total.quantity_before + total.quantity_in - total.quantity_out;
        return {
            rows: Object.values(results),
            total
        } 
    }

    /**
     * Lấy tồn kho hiện tại
     * args: location, product
     */
    async instock(args){
        args.from = new Date();
        let before_domains = [['location', '=', args.location], ['effective_date', '<=', args.from], ['effective_before', '>', args.from]];
        if (args.product){
            before_domains.push(['product', '=', args.product]);
        }
        if (args.products && Array.isArray(args.products)){
            before_domains.push(['product', 'IN', args.products]);
        }
        let before = await this.search(before_domains);
        //combine results.
        let results = {};
        let total = {
            quantity_before: 0,
            quantity_in: 0,
            quantity_out: 0,
            value_in: 0,
            value_out: 0,
            quantity_after: 0
        }
        let product_cache = {};
        let that = this;
        async function get_product(id){
            if (product_cache[id]){
                return product_cache[id];
            }
            product_cache[id] = await that.product.findById(id);
            return product_cache[id];
        }
        for(let row of before){
            let product = await get_product(row.product);
            results[row.product] = {
                product: row.product,
                product_name: product.name,
                product_code: product.code,
                quantity_before: 0,
                quantity_in: 0,
                quantity_out: 0,
                value_in: 0,
                value_out: 0
            }
            if (row.effective_date == args.from){
                results[row.product].quantity_before = row.quantity_before;
                results[row.product].quantity_in += row.quantity_in;
                results[row.product].quantity_out += row.quantity_out
                results[row.product].value_in += row.value_in;
                results[row.product].value_out += row.value_out;
            }else{
                results[row.product].quantity_before = row.quantity_before + row.quantity_in - row.quantity_out;
            }
            results[row.product].quantity_after = results[row.product].quantity_before + results[row.product].quantity_in - results[row.product].quantity_out;
            total.quantity_before += results[row.product].quantity_before;
            total.quantity_in += results[row.product].quantity_in;
            total.quantity_out += results[row.product].quantity_out;
            total.value_in += results[row.product].value_in;
            total.value_out += results[row.product].value_out;
        }
        total.quantity_after = total.quantity_before + total.quantity_in - total.quantity_out;
        return {
            rows: Object.values(results),
            total
        }
    }
}

module.exports = InventoryReport;
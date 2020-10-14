const {Model, DATATYPES} = require('template-core').models;

class SalePromotion extends Model {
    constructor(db){
        let product = db.getModel("product");
        let unit = db.getModel("res.unit");
        let def = {
            id: {pk: true, datatype: "serial"},
            name: {datatype: "VARCHAR(100)", required: true},
            description: {datatype: "VARCHAR(250)"},
            start_date: {datatype: DATATYPES.TIMESTAMPTZ, required: true},
            end_date: {datatype: DATATYPES.TIMESTAMPTZ, required: true},
            apply_for: {datatype: DATATYPES.SMALLINT, required: true},
            apply_mutual: {datatype: DATATYPES.BOOLEAN, required: true},
            domains: {datatype: DATATYPES.TEXT, required: true},
            discount_rate: {datatype: DATATYPES.SMALLINT}, //from 0 to 10000
            discount_fixed: {datatype: DATATYPES.INTEGER},
        }
        super("sale_promotion", def, db);
        this.free_product = new Model("sale_promotion_fp", {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: this, ondelete: "CASCADE"}},
            product: {datatype: DATATYPES.INTEGER, relationship: {model: product}, required: true},
            uom: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: unit}},
            based_on: {datatype: DATATYPES.SHORT_STRING, required: true},
            quantity: {datatype: DATATYPES.FLOAT, required: true},
            rate: {datatype: DATATYPES.FLOAT, required: true},
            max: {datatype: DATATYPES.FLOAT, required: true}
        }, db)

        this.applyOn = {
            LINE: {id: 1, text: "Sản phẩm"},
            ORDER: {id: 2, text: "Đơn hàng"}
        }
    }
    async _drop(){
        await this.free_product._drop();
        return super._drop();
    }
    async init(){
        await this.free_product._drop();
        await super.init();
        await this.free_product.init();
    }
    async sync(){
        await super.sync();
        await this.free_product.sync();
    }

    async read(domains, options){
        let records = await super.search(domains, options);
        //TODO: might create many db request. try something better.
        for(let i=0; i<records.length; i++){
            let free = await this.free_product.search([['sale_promotion_fp.id', '=', records[i].id]], {
                includes: ['product', 'uom'],
                fields: ['sale_promotion_fp.*', 'product.name', 'product.code', 'uom.display_name']
            });
            records[i].free = free[0] || false;
            records[i].domains = JSON.parse(records[i].domains);
            if (records[i].discount_rate){
                records[i].discount_rate /= 100;
            }
            records[i].dates = {
                start: records[i].start_date,
                end: records[i].end_date,
            }
        }
        return records;
    }

    async write(args, options){
        //check conditions
        args.domains = JSON.stringify(args.domains.filter(d => d[0] && d[1] && d[2]));
        args.start_date = args.dates.start;
        args.end_date = args.dates.end;
        if (args.discount_rate){
            args.discount_rate *= 100;
        }else{
            delete args.discount_rate;
        }
        if (args.discount_rate < 0 || args.discount_rate > 10000){
            throw new Error("invalid discount rate");
        }
        if (args.discount_fixed == ""){
            delete args.discount_fixed;
        }
        if (args.discount_fixed < 0){
            throw new Error("invalid discount");
        }
        
        let pro = await super.write(args, options);
        if (args.free){
            let free = args.free;
            if (free.product){
                free.id = pro.id;
                await this.free_product.write(free, options);
            }
        }
        return pro;
    }
}

module.exports = SalePromotion;
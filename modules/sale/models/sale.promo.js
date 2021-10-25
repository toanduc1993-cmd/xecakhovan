const moment = require('moment');
const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const required = true;

class PromoProvider{
    constructor(){}
    async apply(order, db){ return false; }
    static create(name, opts){
        /**
         *  el-option(value="mua_sp_tang_sp", label="Mua SP tặng SP")
            el-option(value="giam_gia_sp", label="Giảm giá sản phẩm")
            el-option(value="tang_sp", label="Tặng SP")
            el-option(value="giam_tong_don", label="Giảm toàn đơn")
         */
        switch(name){
            case 'mua_sp_tang_sp': return new BuyOneGetOne(opts);
            case 'giam_gia_sp': return new BuyOneGetOne(opts);
            case 'tang_sp': return new BuyOneGetOne(opts);
            case 'giam_tong_don': return new BuyOneGetOne(opts);
            default:
                throw new Error("invalid class name");
        }
    }
}

class BuyOneGetOne extends PromoProvider{
    constructor(opts){
        super(opts)
        this.opts = opts;
    }
    /**
     * products: [],
        product: 0,
        unit: 0,
        domain: 'value',
        promo: 'rate',
        steps: [{step: 0, quantity: 1}],
        rate_buy: 1,
        rate_get: 0,
     * @param {*} order 
     */
    async apply(order, lines, db){
        let val = 0;
        if (this.opts.domain == 'value'){
            val = lines.filter(l => l.discount < l.price).reduce((prev, item) => {
                if (this.opts.products.find(p => p.id == item.product)){
                    return prev + item.quantity * item.price;
                }else{
                    return prev;
                }
            }, 0)
        }else{
            val = lines.filter(l => l.discount < l.price).reduce((prev, item) => {
                if (this.opts.products.find(p => p.id == item.product)){
                    return prev + item.qty_base;
                }else{
                    return prev;
                }
            }, 0)
        }

        if (val <= 0){
            return false;
        }

        const Product = db.getModel('product');
        const product = await Product.findById(this.opts.product);

        if (this.opts.promo == 'rate'){
            let r = Math.floor(val / this.opts.rate_buy);
            let quantity = Math.floor(r * this.opts.rate_get);
            order._promotion_lines.push({
                order_id: order.id,
                product: this.opts.product,
                quantity,
                qty_base: 0,
                price: product.list_price,
                discount: product.list_price,
                discount_rate: 0,
                vat: 0,
                issued: 0,
                owner: order.owner,
                unit: this.opts.unit,
            });
            return true;
        }else{
            this.opts.steps.sort((a, b) => b.step - a.step);
            for(let step of this.opts.steps){
                if (val >= step.step){
                    //step.quantity;
                    order._promotion_lines.push({
                        order_id: order.id,
                        product: this.opts.product,
                        quantity: step.quantity,
                        qty_base: 0,
                        price: product.list_price,
                        discount: product.list_price,
                        discount_rate: 0,
                        vat: 0,
                        issued: 0,
                        owner: order.owner,
                        unit: this.opts.unit,
                    });
                    return true;
                }
            }
        }
    }
}

class SalePromo extends Model {
    constructor(db) {
        super("sale_promo", {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên', unique: true },
            effective_date: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Ngày bắt đầu' },
            expires_date: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Ngày hết hạn' },
            active: { datatype: DATATYPES.BOOLEAN, required, default: true, label: 'Áp dụng' },
            opt_exclusive: {datatype: DATATYPES.BOOLEAN, required, default: false, label: "Không áp dụng chung với các chương trình khác"},
            provider: {datatype: DATATYPES.STRING, required, label: 'Provider'},
            owner: {datatype: DATATYPES.INTEGER, required, relationship: {model: 'wh.storer', ondelete: 'CASCADE'}},
            config: {datatype: DATATYPES.JSON, label: "Cấu hình"},
            notes: {datatype: DATATYPES.TEXT, label: 'Ghi chú'},
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.MANAGE.id,
            delete: auth.MANAGE.id,
        }
    }

    async find_and_apply(order, lines){
        const date = new Date();
        let promos = await this.search([
            ['owner', '=', order.owner],
            ['active', '=', true],
            ['effective_date', '<=', date],
            ['expires_date', '>', date],
            '|', ['cust.customer', '=', 'NULL'], ['cust.customer', '=', order.customer]
        ], {
            joins: [{to: 'sale.promo.customer', by: 'id', column: 'promo', as: 'cust'}],
            fields: ['*']
        });
        
        order.promotions = [];
        order._promotion_lines = [];
        for(let promo of promos){
            let p = PromoProvider.create(promo.provider, promo.config);
            let applied = await p.apply(order, lines, this.db);
            if (applied){
                order.promotions.push(promo.id);
            }
        }
    }

    async write(data, opts) {
        if (moment(data.expires_date).isBefore(moment(data.effective_date)) || 
        moment(data.expires_date).endOf('day').isBefore(moment())){
            throw new Error('Ngày áp dụng không đúng');
        }
        let _client = await this.pool.connect();
        try {
            //start transaction
            await _client.query("BEGIN");
            let model = await super.write(data, { _client });
            await _client.query("COMMIT");
            _client.emit('committed');
            if (model.meta.row_count > 0) {
                this.db.log(this.user.username, model.meta.is_update ? 'cập nhật' : 'tạo mới', 'sale.promo', data, model.id);
            }
            return model;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }
}

module.exports = SalePromo;
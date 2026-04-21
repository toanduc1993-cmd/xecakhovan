const moment = require('moment');
const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const { PROMO_STATUS } = require('./const');
const required = true;

class PromoProvider{
    constructor(){
        //cac mã vụ việc không được áp dụng ctkm
        this.ignore_status = [1,3, 4, 5, 6];
    }
    async apply(order, db){ return false; }
    static create(name, opts){
        switch(name){
            case 'mua_sp_tang_sp': return new BuyOneGetOne(opts);
            case 'mua_sp_tang_sp_02': return new BuyXGetY(opts);
            case 'giam_gia_sp': return new DiscountLine(opts);
            case 'tang_sp': return new FreeProduct(opts);
            case 'giam_tong_don': return new DiscountOrder(opts);
            case 'tang_sp_02': return new FreeProductTable(opts);
            case 'chinh_sach_gia': return new ProductPrice(opts);
            case 'chinh_sach_ck': return new ProductDiscount(opts);
            case 'buoc_gia': return new ProductPrice1(opts);
            default:
                throw new Error("invalid class name");
        }
    }
    static FREE_PRODUCT = PROMO_STATUS.FREE_PRODUCT;
    static DISCOUNT = PROMO_STATUS.DISCOUNT;
    static MANUAL_PROMO = PROMO_STATUS.MANUAL_PROMO; //sản phẩm KM tự thêm bằng tay

    static to_issue_code(val){
        if (val >= 4) return val;
        switch(val){
            case 1:
            case 3:
                return 1;
            default:
                return 0; //Bán
        }
    }

    applicable_lines(lines){
        return lines.filter(l => !this.ignore_status.includes(l.issue_code));
    }
    async sync_settings(db){
        try {
            const Setting = db.getModel('res.setting');
            const status = await Setting.readStr('sale.promotion.ignore-status');
            if (status){
                this.ignore_status = status.split(',').map(s => parseInt(s));
            }
        } catch (error) {
            // optional setting — use default
        }
    }
    async calc_value(db, domain, lines){
        if (!this.opts.products || this.opts.products.length == 0){
            return 0;
        }
        await this.sync_settings(db);        
        const Unit = db.getModel('res.unit');
        if (domain == 'value'){
            return this.applicable_lines(lines).reduce((prev, item) => {
                if (this.opts.products.find(p => p.id == item.product)){
                    return prev + item.quantity * item.price;
                }else{
                    return prev;
                }
            }, 0)
        }else{
            let _lines = this.applicable_lines(lines);
            let total = 0;
            for(let item of _lines){
                if (this.opts.products.find(p => p.id == item.product)){
                    const unit = await Unit.findById(item.unit);
                    item.qty_base = Unit.to_base_quantity(unit, item.quantity);
                    total += item.qty_base;
                }
            }
            return total;
        }
    }
}

/**
 * Cac step tang chung 1 san pham
 */
class BuyOneGetOne extends PromoProvider{
    constructor(opts){
        super(opts)
        this.opts = opts;
        if (!this.opts.steps){
            this.opts.steps = [];
        }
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
        val = await this.calc_value(db, this.opts.domain, lines);
        if (val <= 0){
            return false;
        }
        if (!this.opts.product) return false;
        const Product = db.getModel('product');
        const product = await Product.findById(this.opts.product);
        const unit = this.opts.unit;
        function add_product(quantity){
            quantity = parseFloat(quantity);
            let pr = order._promotion_lines.find(p => p.product == product.id);
            if (pr){
                pr.quantity += quantity;
            }else{
                order._promotion_lines.push({
                    order_id: order.id,
                    product: product.id,
                    quantity,
                    qty_base: 0,
                    price: 0,
                    discount: 0,
                    discount_rate: 0,
                    vat: 0,
                    issued: 0,
                    owner: order.owner,
                    unit,
                    promotion_status: PromoProvider.FREE_PRODUCT,
                    issue_code: 1,
                });
            }
        }
        let applied = false;
        if (this.opts.promo == 'rate'){
            let r = Math.floor(val / this.opts.rate_buy);
            let quantity = Math.floor(r * this.opts.rate_get);
            if (quantity > 0){
                add_product(quantity);
                return true;
            }
        } else if (this.opts.promo == 'step_rate'){
            this.opts.steps.sort((a, b) => b.step - a.step);
            for(let step of this.opts.steps){
                if (val >= step.step){
                    let r = Math.floor(val / step.quantity_buy);
                    let quantity = Math.floor(r * step.quantity);
                    if (quantity <= 0){
                        continue;
                    }
                    add_product(quantity);
                    applied = true;
                    if (this.opts.use_last_step == true){
                        break;
                    }else{
                        val = val - r * step.quantity_buy;
                    }
                }
            }
            return applied;
        }else{
            this.opts.steps.sort((a, b) => b.step - a.step);
            for(let step of this.opts.steps){
                if (val >= step.step){
                    add_product(step.quantity);
                    return true;
                }
            }
        }
    }
}

/** Mua san pham x thi tang san pham y moi step 1 sp */
class BuyXGetY extends PromoProvider{
    constructor(opts){
        super(opts)
        this.opts = opts;
        if (!this.opts.steps){
            this.opts.steps = [];
        }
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
        val = await this.calc_value(db, this.opts.domain, lines);
        if (val <= 0){
            return false;
        }

        const Product = db.getModel('product');
        async function add_product(product_id, unit, quantity){
            if (!product_id) return;
            const product = await Product.findById(product_id);
            quantity = parseFloat(quantity);
            let pr = order._promotion_lines.find(p => p.product == product.id);
            if (pr){
                pr.quantity += quantity;
            }else{
                order._promotion_lines.push({
                    order_id: order.id,
                    product: product.id,
                    quantity,
                    qty_base: 0,
                    price: 0,
                    discount: 0,
                    discount_rate: 0,
                    vat: 0,
                    issued: 0,
                    owner: order.owner,
                    unit,
                    promotion_status: PromoProvider.FREE_PRODUCT,
                    issue_code: 1,
                });
            }
        }
        {
            this.opts.steps.sort((a, b) => b.step - a.step);
            let selected = 0;
            let applied = false;
            //khi co nhieu bac co gia tri bang nhau thi se lay tat ca neu
            //multiple_value === true.
            for(let step of this.opts.steps){
                if (step.step < selected){
                    //loai bo cac bac co gia tri nho hon buoc cao nhat thoa man dieu kien
                    return applied;
                }
                if (val >= step.step){
                    selected = step.step;
                    applied = true;
                    let qty = step.quantity;
                    if (this.opts.promo_type == 'ratio'){
                        let rate = Math.floor(val / step.step);
                        qty = Math.floor(rate * step.quantity);
                        if (qty <= 0){
                            continue;
                        }
                    }
                    await add_product(step.product, step.unit, qty);
                    if (this.opts.multiple_value !== true){
                        return true;
                    }
                }
            }
            return applied;
        }
    }
}

class DiscountLine extends PromoProvider{
    constructor(opts){
        super(opts)
        this.opts = opts;
        if (!this.opts.steps){
            this.opts.steps = [];
        }
    }
    /**
     * @param {*} order 
     */
    async apply(order, lines, db){
        let val = 0;
        val = await this.calc_value(db, this.opts.domain, lines);
        if (val <= 0){
            return false;
        }
        this.opts.steps.sort((a, b) => b.step - a.step);
        let selected_step;
        for(let step of this.opts.steps){
            if (val >= step.step){
                selected_step = step;
                break;
            }
        }
        if (!selected_step) return false;
        let applied = false;
        for(let line of this.applicable_lines(lines)){
            if (this.opts.products.find(p => p.id == line.product)){
                if (line.promotion_status != PromoProvider.DISCOUNT && (line.discount_rate > 0 || line.discount > 0)){
                    //this line does not have promotion but have discount
                    //do not apply promotion.
                    continue;
                }
                if (line.promotion_priority && this.opts.priority > line.promotion_priority){
                    continue;
                }
                applied = true;
                line.promotion_priority = this.opts.priority;
                if (!line.promotion_status){
                    line.promotion_status = PromoProvider.DISCOUNT;
                }
                switch(this.opts.promo){
                    case 'rate':
                        line.discount_rate += parseFloat(selected_step.value);
                        if (this.opts.overwrite){
                            line.discount_rate = parseFloat(selected_step.value);
                        }
                        break;
                    case 'price': 
                        line.discount = core.utils.round(line.price - selected_step.value, 0);
                        line.promotion_ids = [this.id];
                        applied = 2;
                        break;
                    case 'value':
                        line.discount += parseFloat(selected_step.value);
                        if (this.opts.overwrite){
                            line.discount = parseFloat(selected_step.value);
                        }
                }
                if (line.discount > line.price || line.discount_rate > 100){
                    throw new Error('Khuyến mãi lớn hơn giá trị sản phẩm');
                }
            }
        }
        return applied;
    }
}

class ProductPrice extends PromoProvider{
    constructor(opts){
        super(opts)
        this.opts = opts;
        if (!this.opts.steps){
            this.opts.steps = [];
        }
    }
    /**
     * @param {*} order 
     */
    async apply(order, lines, db){
        let val = 0;
        val = await this.calc_value(db, this.opts.domain, lines);
        if (val <= 0){
            return false;
        }
        this.opts.steps.sort((a, b) => b.step - a.step);
        let selected_step;
        for(let step of this.opts.steps){
            if (val >= step.step){
                selected_step = step;
                break;
            }
        }
        if (!selected_step) return false;
        let applied = false;
        for(let line of this.applicable_lines(lines)){
            let promo_product = this.opts.products.find(p => p.id == line.product)
            if (promo_product){
                if (line.promotion_status != PromoProvider.DISCOUNT && (line.discount_rate > 0 || line.discount > 0)){
                    //this line does not have promotion but have discount
                    //do not apply promotion.
                    continue;
                }
                if (line.promotion_priority && this.opts.priority > line.promotion_priority){
                    continue;
                }
                applied = true;
                line.promotion_priority = this.opts.priority;
                if (!isNaN(promo_product.price)){
                    line.price = parseFloat(promo_product.price);
                }
                if (!line.promotion_status){
                    line.promotion_status = PromoProvider.DISCOUNT;
                }
                switch(this.opts.promo){
                    case 'rate':
                        line.discount_rate += parseFloat(selected_step.value);
                        break;
                    case 'price': 
                        line.discount = core.utils.round(line.price - selected_step.value, 0);
                        line.promotion_ids = [this.id];
                        applied = 2;
                        break;
                    case 'value':
                        line.discount += parseFloat(selected_step.value);
                }
                if (line.discount > line.price || line.discount_rate > 100){
                    throw new Error('Khuyến mãi lớn hơn giá trị sản phẩm');
                }
            }
        }
        return applied;
    }
}

/** Bang Chiet khau san pham */
class ProductDiscount extends PromoProvider{
    constructor(opts){
        super(opts)
        this.opts = opts;
        if (!this.opts.steps){
            this.opts.steps = [];
        }
        this.provider = 'chinh_sach_ck';
    }
    /**
     * @param {*} order 
     */
    async apply(order, lines, db){
        //loai km nay chi ap dung 1 lan duy nhat
        // let used = order.meta.promotions.find(p => p.provider == this.provider);
        // if (used){
        //     return false;
        // }
        let applied = false;
        for(let line of this.applicable_lines(lines)){
            let promo_product = this.opts.products.find(p => p.id == line.product)
            if (promo_product){
                if (line.promotion_status != PromoProvider.DISCOUNT && (line.discount_rate > 0 || line.discount > 0)){
                    //this line does not have promotion but have discount
                    //do not apply promotion.
                    continue;
                }
                if (line.promotion_priority && this.opts.priority > line.promotion_priority){
                    continue;
                }
                applied = 2;
                line.promotion_ids = [this.id];
                line.promotion_priority = this.opts.priority;
                line.discount_rate = promo_product.discount_rate;
                line.discount = promo_product.discount;
                if (!line.promotion_status){
                    line.promotion_status = PromoProvider.DISCOUNT;
                }
                if (line.discount > line.price || line.discount_rate > 100){
                    throw new Error('Khuyến mãi lớn hơn giá trị sản phẩm');
                }
            }
        }
        return applied;
    }
}


class FreeProduct extends PromoProvider{
    constructor(opts){
        super(opts)
        this.opts = opts;
        if (!this.opts.steps){
            this.opts.steps = [];
        }
    }
    /**
     * @param {*} order 
     */
    async apply(order, lines, db){
        let val = order.total_cost;
        if (val <= 0){
            return false;
        }

        if (!this.opts.product) return false;

        const Product = db.getModel('product');
        const product = await Product.findById(this.opts.product);
        const unit = this.opts.unit;
        function add_product(quantity){
            quantity = parseFloat(quantity);
            let pr = order._promotion_lines.find(p => p.product == product.id);
            if (pr){
                pr.quantity += quantity;
            }else{
                order._promotion_lines.push({
                    order_id: order.id,
                    product: product.id,
                    quantity,
                    qty_base: 0,
                    price: 0,
                    discount: 0,
                    discount_rate: 0,
                    vat: 0,
                    issued: 0,
                    owner: order.owner,
                    unit,
                    promotion_status: PromoProvider.FREE_PRODUCT,
                    issue_code: 1,
                });
            }
            order.promotion_status = PromoProvider.FREE_PRODUCT;
        }

        if (this.opts.promo == 'rate'){
            let r = Math.floor(val / this.opts.rate_buy);
            let quantity = Math.floor(r * this.opts.rate_get);
            if (quantity > 0){
                add_product(quantity);
                return true;
            }
        }else{
            this.opts.steps.sort((a, b) => b.step - a.step);
            for(let step of this.opts.steps){
                if (val >= step.step){
                    add_product(step.quantity);
                    return true;
                }
            }
        }
    }
}

//Khuyen mai toan do dua tren gia trị
class DiscountOrder extends PromoProvider{
    constructor(opts){
        super(opts)
        this.opts = opts;
        if (!this.opts.steps){
            this.opts.steps = [];
        }
    }
    /**
     * @param {*} order 
     */
    async apply(order, lines, db){
        //don nay co KM bang tay.
        if (order.promotion_status == 0 && (order.discount > 0 || order.discount_rate > 0)){
            return false;
        }
        let val = order.total_cost;
        if (val <= 0){
            return false;
        }
        this.opts.steps.sort((a, b) => b.step - a.step);
        let selected_step;
        for(let step of this.opts.steps){
            if (val >= step.step){
                selected_step = step;
                break;
            }
        }
        if (!selected_step) return false;
        switch(this.opts.promo){
            case 'rate':
                order.discount_rate += parseFloat(selected_step.value);
                break;
            case 'value':
                order.discount += parseFloat(selected_step.value);
        }
        order.promotion_status = PromoProvider.DISCOUNT;
        return true;
    }
}

//tăng sản phẩm dựa trên giá trị toàn đơn
class FreeProductTable extends PromoProvider{
    constructor(opts){
        super(opts)
        this.opts = opts;
        if (!this.opts.steps){
            this.opts.steps = [];
        }
    }
    /**
     * @param {*} order 
     */
    async apply(order, lines, db){
        let val = order.total_cost;
        if (val <= 0){
            return false;
        }

        const Product = db.getModel('product');
        async function add_product(product_id, unit, quantity){
            if (!product_id) return;
            const product = await Product.findById(product_id);
            quantity = parseFloat(quantity);
            let pr = order._promotion_lines.find(p => p.product == product.id);
            if (pr){
                pr.quantity += quantity;
            }else{
                order._promotion_lines.push({
                    order_id: order.id,
                    product: product.id,
                    quantity,
                    qty_base: 0,
                    price: 0,
                    discount: 0,
                    discount_rate: 0,
                    vat: 0,
                    issued: 0,
                    owner: order.owner,
                    unit,
                    promotion_status: PromoProvider.FREE_PRODUCT,
                    issue_code: 1,
                });
            }
            order.promotion_status = PromoProvider.FREE_PRODUCT;
        }

        this.opts.steps.sort((a, b) => b.step - a.step);
        for(let step of this.opts.steps){
            if (val >= step.step){
                await add_product(step.product, step.unit, step.quantity);
                return true;
            }
        }
    }
}

/**
 * Bước giá sản phẩm (BTNET)
 */
class ProductPrice1 extends PromoProvider{
    constructor(opts){
        super(opts)
        this.opts = opts;
        if (!this.opts.steps){
            this.opts.steps = [];
        }
        this.provider = 'buoc_gia';
    }
    /**
     * @param {*} order 
     */
    async apply(order, lines, db){
        let val = 0;
        val = await this.calc_value(db, this.opts.domain, lines);
        if (val <= 0){
            return false;
        }
        this.opts.steps.sort((a, b) => b.step - a.step);
        let applied = false;
        for(let step of this.opts.steps){
            if (val >= step.step){
                for (let line of this.applicable_lines(lines)){
                    if (line.product == this.opts.product && 
                        line.unit == this.opts.unit){
                        //Vẫn cho phép bán giá cao hơn với chính sách.
                        //Có lẽ có thể convert giá về theo đơn vị tính.
                        if (line.price > step.value){
                            if (line._user_price || line.promotion_status == PROMO_STATUS.MANUAL_PRICE){
                                line.promotion_status = PROMO_STATUS.MANUAL_PRICE;
                                continue;
                            }
                        }
                        line.price = step.value;
                        //Dòng này có ctkm khác.
                        if (!line.promotion_status){
                            line.promotion_status = PROMO_STATUS.SET_PRICE;
                        }
                    }
                }
                return true;
            }
        }
        return applied;
    }
}

class SalePromo extends Model {
    constructor(db) {
        super("sale_promo", {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên'},
            effective_date: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Ngày bắt đầu' },
            expires_date: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Ngày hết hạn' },
            active: { datatype: DATATYPES.BOOLEAN, required, default: true, label: 'Áp dụng' },
            opt_exclusive: {datatype: DATATYPES.BOOLEAN, required, default: false, label: "Không áp dụng chung với các chương trình khác"},
            provider: {datatype: DATATYPES.STRING, required, label: 'Provider'},
            owner: {datatype: DATATYPES.INTEGER, required, relationship: {model: 'wh.storer', ondelete: 'CASCADE'}},
            config: {datatype: DATATYPES.JSON, label: "Cấu hình"},
            notes: {datatype: DATATYPES.TEXT, label: 'Ghi chú'},
            priority: {datatype: DATATYPES.SMALLINT, label: 'Ưu tiên', default: 9},
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.MANAGE.id,
            delete: auth.MANAGE.id,
        }
    }

    to_issue_code(val){
        return PromoProvider.to_issue_code(val);
    }

    async find_and_apply(order, lines){
        order._promotion_lines = [];
        if (!order.meta){
            order.meta = {promotions: []}
        }else{
            order.meta.promotions = [];
        }
        //reset
        for(let line of lines){
            //với sp bán hoặc các mã có trạng thái được tính ctkm thì reset để tính lại
            //gặp vấn đề với trường hợp được hưởng 2 ctkm, 1 giảm giá, 1 cài giá.
            //reset thế này thì sẽ không cho user nhập giảm giá nếu có ctkm bậc giá.
            if (line.promotion_status == PROMO_STATUS.DISCOUNT ||
                line.promotion_status == PROMO_STATUS.SET_PRICE
            ){
                line.discount = 0;
                line.discount_rate = 0;
                line.promotion_status = 0;
            }
        }
        //skip apply for this order
        if (order._skip_promotion){
            order.promotion_status = PromoProvider.MANUAL_PROMO;
        }else if (order.promotion_status == PromoProvider.MANUAL_PROMO){
            order.promotion_status = 0;
        }
        if (order.promotion_status == PromoProvider.MANUAL_PROMO){
            return;
        }
        const date = new Date();
        date.setHours(0, 0, 0, 0);
        let promos = await this._search([
            ['owner', '=', order.owner],
            ['active', '=', true],
            ['effective_date', '<=', date],
            ['expires_date', '>=', date],
            '|', ['m.customer', '=', order.customer],
            '|', ['cust.customer', '=', order.customer],
            '&', ['cust.customer', '=', 'NULL'], ['m.customer', '=', 'NULL']
        ], {
            joins: [
                {to: 'sale.promo.customer', by: 'id', column: 'promo', as: 'cust'}, 
                {to: 'sale.promo.customer.group', by: 'id', column: 'promo', as: 'g'},
                {to: 'sale.customer.group.member', by: 'g.customer_group', column: 'customer_group', as: 'm'}
            ],
            fields: ['*', 'cust.id', 'm.customer'],
            order_by: ['priority', 'desc', 'id', 'asc'],
        });

        let ignore_status = [1,3,4,5,6];
        try {
            const Setting = this.db.getModel('res.setting');
            const status = await Setting.readStr('sale.promotion.ignore-status');
            if (status){
                ignore_status = status.split(',').map(s => parseInt(s));
            }
        } catch (error) {
            // optional setting — use default
        }
        
        if (order.promotion_status){
            order.discount = 0;
            order.discount_rate = 0;
        }
        order.promotion_status = 0;
        let _used = {};

        //reorder promos: những km k áp dụng chung được cho lên đầu. những ct này sắp xếp theo ưu tiên 0 -> 9
        //nhưng ct km khác, sắp xếp 9 -> 0
        for(let promo of promos.sort((a, b) => {
            if (a.opt_exclusive != b.opt_exclusive){
                if (a.opt_exclusive) return -1;
                return 1;
            }
            if (a.opt_exclusive){
                return a.priority - b.priority;
            }
            return b.priority - a.priority;
        })){
            //apply each programe only once.
            if (_used[promo.id]){
                continue;
            }
            _used[promo.id] = true;

            //cho nghiep vu de xem do uu tien
            if (promo.cust_id > 0){
                promo.config.priority = 1;
            }else if (promo.m_member > 0){
                promo.config.priority = 10;
            }else{
                promo.config.priority = 20;//?
            }
            let p = PromoProvider.create(promo.provider, promo.config);
            p.id = promo.id;
            let applied = await p.apply(order, lines, this.db);
            if (applied){
                order.meta.promotions.push({id: promo.id, name: promo.name, provider: promo.provider, applied});
                if (promo.opt_exclusive){
                    break;
                }
            }
        }
        order._promotion_lines = order._promotion_lines.filter(l => l.quantity > 0);
        order.meta.promotions = order.meta.promotions.filter(p => {
            if (p.applied === true){
                return true;
            }
            return lines.find(l => l.promotion_ids && l.promotion_ids.includes(p.id));
        })
    }

    async write(data, opts) {
        if (!data.id && moment(data.expires_date).endOf('day').isBefore(moment())){
            throw new Error('Ngày áp dụng không đúng');
        }
        if (moment(data.expires_date).isBefore(moment(data.effective_date))){
            throw new Error('Ngày áp dụng không đúng');
        }
        const Map = this.db.getModel('sale.promo.customer');
        const MapGroup = this.db.getModel('sale.promo.customer.group');
        let _client = await this.pool.connect();
        try {
            //start transaction
            await _client.query("BEGIN");
            let model = await super.write(data, { _client });

            if (data.customers){
                await Map._update(_client, model.id, data.customers);
            }

            if (data.customer_groups){
                await MapGroup._update(_client, model.id, data.customer_groups);
            }

            await _client.query("COMMIT");
            _client.emit('committed');
            if (model.meta && model.meta.row_count > 0) {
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

    async search(domains, opts){
        if (!this._user_can(auth.ALL_STORER)){
            const SU = this.db.getModel('wh.storer.user');
            let my_storers = await SU.search([['party', '=', this.user.party_id]]);
            if (Array.isArray(domains)){
                domains.unshift(['owner', 'IN', my_storers.map(s => s.storer)]);
            }
        }
        return this._search(domains, opts, {});
    }

    async read(domains, opts){
        let records = await this.search(domains, opts);
        const Map = this.db.getModel('sale.promo.customer');
        const MapGroup = this.db.getModel('sale.promo.customer.group');
        for(let record of records){
            let customers = await Map.search([['promo', '=', record.id]], {
                includes: ['customer'],
                fields: ['customer.code', 'customer.name', 'customer.id']
            });
            record.customers = customers.map(c => {
                return {
                    id: c.customer_id,
                    code: c.customer_code,
                    name: c.customer_name,
                }
            })
            let groups = await MapGroup.search([['promo', '=', record.id]], {
                includes: ['customer_group'],
                fields: ['customer_group.code', 'customer_group.name', 'customer_group.id']
            });
            record.customer_groups = groups.map(c => {
                return {
                    id: c.customer_group_id,
                    code: c.customer_group_code,
                    name: c.customer_group_name,
                }
            })

        }
        return records;
    }
}

module.exports = SalePromo;
const moment = require('moment');
const core = require('template-core');
const { DATATYPES, Model } = core.models;
const { round } = core.utils;

const auth = require('../auth');
const { SALE_PRICE_UPDATE_PRICE, SALE_PRICE_OPT_EXCLUSIVE } = require('./const');
const required = true;

class SalePrice extends Model {
    constructor(db) {
        super("sale_price", {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên', unique: true },
            effective_date: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Ngày bắt đầu' },
            expires_date: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Ngày hết hạn' },
            active: { datatype: DATATYPES.BOOLEAN, required, default: true, label: 'Áp dụng' },
            vat_included: {datatype: DATATYPES.BOOLEAN, required, default: false, label: 'Giá đã có VAT'},
            vat_default: {datatype: DATATYPES.PERCENT, required, default: 0, label: 'VAT'},
            opt_exclusive: { datatype: DATATYPES.SMALLINT, required, label: 'SP Ngoài', default: 0 },
            opt_change_price: { datatype: DATATYPES.SMALLINT, required, label: 'Cho phép sửa giá', default: 0 },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            for_owner: auth.VIEW_ORDER.id,
            products: auth.VIEW_ORDER.id,
            write: auth.PRICE.id,
            delete: auth.MANAGE.id,
        }
    }

    opt_exclusive(id) {
        if (id) {
            return SALE_PRICE_OPT_EXCLUSIVE[id];
        }
        return Object.values(SALE_PRICE_OPT_EXCLUSIVE._properties);
    }
    opt_change_price(id){
        if (id){
            return SALE_PRICE_UPDATE_PRICE[id];
        }
        return Object.values(SALE_PRICE_UPDATE_PRICE._properties);
    }

    async search(domains, opts={}){
        if (!this._user_can(auth.ALL_STORER)){
            const SU = this.db.getModel('wh.storer.user');
            let my_storers = await SU.search([['party', '=', this.user.party_id]]);
            if (!Array.isArray(opts.joins)){
                opts.joins = [];
            }
            opts.joins.push({to: 'sale.price.storer', as: '_t1', by: 'id', column: 'sale_price'});
            //do đặc sale_price storer là quan hệ 1-nhiều, nên sẽ bị lặp nếu
            //bảng giá có nhiều chủ hàng mà user cũng được phân nhiều chủ hàng trong số đó.
            //đặt distinct để loại bớt.
            opts.distinct_on = "sale_price.id";
            if (Array.isArray(domains)){
                domains = [
                    '|',
                    ['_t1.storer', '=', 'NULL'],
                    ['_t1.storer', 'IN', my_storers.map(s => s.storer)]
                ].concat(domains);
            }
        }
        return this._search(domains, opts);
    }

    async beforeUpdate(args, record, opts){
        await super.beforeUpdate(args, record, opts);
        const SPS = this.db.getModel('sale.price.storer');
        let storers = await SPS.search([['sale_price', '=', record.id]]);
        if (storers.length > 0){
            const SU = this.db.getModel('wh.storer.user');
            let my_storers = await SU.search([['party', '=', this.user.party_id]]);
            my_storers = my_storers.map(s => s.storer);
            if (!storers.find(s => my_storers.includes(s.storer))){
                throw new Error('Bạn không được quyền thực hiện với chủ hàng hiện tại.');
            }
        }
    }

    async read(domains, opts) {
        let rs = await super.read(domains, opts);
        const Storer = this.db.getModel('sale.price.storer');
        for (let r of rs) {
            let storers = await Storer.search([['sale_price', '=', r.id]], { includes: ['storer'], fields: ['storer.name', 'storer.id'] })
            r.storers = storers.map(s => {
                return s.storer_id;
            });
            r.all_storer = r.storers.length == 0;
            r._storers = storers.map(s => {
                return {
                    id: s.storer_id, name: s.storer_name
                }
            }); 
        }
        return rs;
    }
    validate(data, insert){
        if (!data.vat_default){
            data.vat_default = 0;
        }
        super.validate(data, insert);
    }
    async write(data, opts) {
        const Line = this.db.getModel('sale.price.item');
        const Storer = this.db.getModel('sale.price.storer');

        if (moment(data.expires_date).isBefore(moment(data.effective_date)) || 
        moment(data.expires_date).endOf('day').isBefore(moment())){
            throw new Error('Ngày áp dụng không đúng');
        }
        if (data.all_storer){
            data.storers = null;
        }else if(!data.storers || !data.storers.length){
            throw new Error("Cần chọn ít nhất một chủ hàng");
        }

        let _client = await this.pool.connect();
        try {
            //start transaction
            await _client.query("BEGIN");
            let saleprice = await super.write(data, { _client });
            if (data.storers) {
                let db_storers = await Storer.search([['sale_price', '=', saleprice.id]]);
                for (let r of db_storers) {
                    if (!data.storers.find(re => re == r.storer)) {
                        await Storer.remove([['id', '=', r.id]], { _client });
                    }
                }
                for (let r of data.storers) {
                    if (!db_storers.find(s => s.storer == r)){
                        await Storer.write({sale_price: saleprice.id, storer: r}, { _client });
                    }
                }
            }
            await _client.query("COMMIT");
            _client.emit('committed');
            if (saleprice.meta.row_count > 0) {
                //username, action, category, info, objectid
                this.db.log(this.user.username, saleprice.meta.is_update ? 'cập nhật' : 'tạo đơn', 'sale.price', data, saleprice.id);
            }
            return saleprice;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async products(domains, opts){
        const {sale_price, owner} = opts;
        let sp = {};
        try {
            sp = await this.findById(sale_price);
        } catch (error) {
            return [];            
        }
        for(let d of domains){
            if (Array.isArray(d) && d[0].indexOf('.') < 0){
                d[0] = 'product.' + d[0];
            }
        }
        if (opts.q){
            domains.push('|');
            domains.push(['product.code', 'ILIKE', opts.q]);
            domains.push(['product.tsv', 'tsplain', opts.q]);
        }
        let values = [sale_price];
        let _where = this.db.utils.evalPrefix(domains, values);
        let sql = `SELECT
        product.*, p.price as price, p.id as sale_price_item_id, p.hidden as hidden,
        u.display_name as unit_name, u.factor as unit_factor, u.rate as unit_rate
        FROM
        product
        LEFT JOIN res_unit u ON product.default_uom = u.id
        LEFT JOIN sale_price_item AS p ON product.id = p.product AND p.sale_price = $1
        WHERE ${_where.text}
        ${(sp.opt_exclusive == SALE_PRICE_OPT_EXCLUSIVE.DISALLOW || opts.only_priced) ? 'AND p.sale_price IS NOT NULL' : ''}
        ${opts.member_visible ? 'AND p.sale_price IS NOT NULL AND COALESCE(p.hidden, false) = false' : ''}
        AND salable = true
        ORDER BY product.code`
        if (opts.limit > 0) {
            _where.values.push(opts.limit || 20);
            sql += ' LIMIT $' + _where.values.length
        }
        if (opts.offset > 0) {
            _where.values.push(opts.offset);
            sql += ' OFFSET $' + _where.values.length
        }
        let rs = await this.pool.query({
            text: sql,
            values: _where.values
        });
        let avai = {}
        if (opts.check_availability !== false){
            const Sale = this.db.getModel('sale.order');
            avai = await Sale.check_availability(0, owner, rs.rows.map(r => r.id));
        }

        //Nạp bậc thang (nếu có) cho các dòng bảng giá của các SP này. Trả kèm mỗi SP để
        //UI đặt đơn tính lại giá theo số lượng; combo kèm breakdown thành phần.
        const tiersByItem = await this._tiers_by_item(rs.rows.map(r => r.sale_price_item_id).filter(Boolean));

        return rs.rows.map(row => {
            row.display_name = `${row.code}.${row.name}`;
            row.pending = avai[row.id] ? avai[row.id].pending : 0;
            row.instock = avai[row.id] ? avai[row.id].instock : 0;
            row.vat = sp.vat_included ? 0 : row.vat || sp.vat_default;
            row._alert = sp.opt_exclusive != SALE_PRICE_OPT_EXCLUSIVE.ALLOW;
            row.tiers = tiersByItem[row.sale_price_item_id] || [];
            return row;
        });
    }

    //Gom bậc thang theo sale_price_item.id (kèm breakdown thành phần cho combo).
    async _tiers_by_item(item_ids){
        const out = {};
        if (!item_ids || !item_ids.length){
            return out;
        }
        const Tier = this.db.getModel('sale.price.tier');
        const TierItem = this.db.getModel('sale.price.tier.item');
        const tiers = await Tier.search([['sale_price_item', 'IN', item_ids]], {orderBy: 'min_qty ASC'});
        if (!tiers.length){
            return out;
        }
        //Client làm việc theo ĐVCB → quy price (đang theo đơn vị đã chọn) về 1 ĐVCB.
        const unitIds = [...new Set(tiers.map(t => t.unit).filter(Boolean))];
        const basePerUnit = {};
        const unitsById = {};
        const Unit = this.db.getModel('res.unit');
        if (unitIds.length){
            const urows = await Unit.search([['id', 'IN', unitIds]]);
            for (const u of urows){
                unitsById[u.id] = u;
                basePerUnit[u.id] = Unit.to_base_quantity(u, 1) || 1;
            }
        }
        const byTierId = {};
        for (let t of tiers){
            const min_qty = parseFloat(t.min_qty);
            const raw_price = t.price == null ? null : parseFloat(t.price); //theo ĐƠN VỊ đã chọn
            let price = raw_price;
            if (price != null && t.unit && basePerUnit[t.unit]){
                price = price / basePerUnit[t.unit];
            }
            const u = t.unit ? unitsById[t.unit] : null;
            const node = {
                min_qty,
                price,
                //Giá trị theo ĐƠN VỊ ĐÃ CẤU HÌNH trong bảng giá — để UI hiện "Từ 1 Thùng @ 300.000"
                //thay vì quy nhỏ về ĐVCB ("Từ 10 Chai @ 30.000"). NULL unit ⇒ trùng giá trị ĐVCB.
                unit: t.unit || null,
                unit_name: u ? u.display_name : '',
                min_qty_unit: u ? Unit.to_unit_quantity(u, min_qty) : min_qty,
                price_unit: raw_price,
                items: undefined,
            };
            byTierId[t.id] = node;
            (out[t.sale_price_item] = out[t.sale_price_item] || []).push(node);
        }
        const tItems = await TierItem.search([['sale_price_tier', 'IN', tiers.map(t => t.id)]]);
        for (let ti of tItems){
            const node = byTierId[ti.sale_price_tier];
            if (!node){ continue; }
            (node.items = node.items || []).push({item: ti.item, price: parseFloat(ti.price) || 0});
        }
        return out;
    }

    /**
     * Giá 1 ĐVCB đã CHỌN BẬC cho 1 dòng bảng giá theo số lượng (ĐVCB).
     * Chọn bậc có min_qty lớn nhất mà min_qty <= qty_base; không bậc nào khớp ⇒ giá cơ sở
     * (sale_price_item.price). Trả { price, tier_id, breakdown } — breakdown chỉ có với combo.
     * @param {{id:number, price:number}} item_row - dòng sale_price_item
     * @param {number} qty_base
     */
    async resolve_tier_price(item_row, qty_base){
        const base = {price: parseFloat(item_row && item_row.price) || 0, tier_id: null, breakdown: null};
        if (!item_row || !item_row.id || !(parseFloat(qty_base) >= 0)){
            return base;
        }
        const Tier = this.db.getModel('sale.price.tier');
        const tiers = await Tier.search(
            [['sale_price_item', '=', item_row.id], ['min_qty', '<=', qty_base]],
            {orderBy: 'min_qty DESC', limit: 1}
        );
        if (!tiers.length){
            return base;
        }
        const tier = tiers[0];
        //price lưu theo ĐƠN VỊ đã chọn (unit) → quy về 1 ĐVCB = price / (ĐVCB mỗi đơn vị).
        //unit NULL ⇒ đã theo ĐVCB (combo & bậc không chọn đơn vị) → không đổi.
        let price = parseFloat(tier.price) || 0;
        if (tier.unit){
            const Unit = this.db.getModel('res.unit');
            const u = await Unit.first([['id', '=', tier.unit]]);
            if (u){
                const basePerUnit = Unit.to_base_quantity(u, 1) || 1;
                price = price / basePerUnit;
            }
        }
        const out = {price, tier_id: tier.id, breakdown: null};
        const TierItem = this.db.getModel('sale.price.tier.item');
        const items = await TierItem.search([['sale_price_tier', '=', tier.id]]);
        if (items.length){
            out.breakdown = items.map(i => ({item: i.item, price: parseFloat(i.price) || 0}));
        }
        return out;
    }

    /**
     * Giá 1 ĐVT của TỪNG THÀNH PHẦN combo theo BẢNG GIÁ (đơn vị GIỐNG product_combo.price
     * để khớp công thức nổ combo + reconciliation khi xuất kho). Ưu tiên:
     *   1) breakdown bậc thang của combo (sale_price_tier_item) — đã theo ĐVT thành phần.
     *   2) giá bảng giá của CHÍNH thành phần (sale_price_item, theo ĐVCB) quy về ĐVT:
     *      × factor = quantity(ĐVCB) / qty_unit(ĐVT).
     *   3) product_combo.price (cấu hình combo) — fallback khi thành phần không có trong bảng giá.
     * @param {number} sale_price - bảng giá của đơn
     * @param {number} combo_product - id SP combo
     * @param {number} qty_base - SL combo (ĐVCB) để chọn bậc
     * @param {Array<{item:number, price:number, quantity:number, qty_unit:number}>} components - dòng product_combo
     * @returns {Promise<Object>} map item_id -> giá 1 ĐVT thành phần
     */
    async resolve_combo_item_prices(sale_price, combo_product, qty_base, components){
        const out = {};
        //Mặc định: giá cấu hình combo (giữ nguyên hành vi cũ khi thiếu bảng giá).
        for (const c of (components || [])){
            out[c.item] = parseFloat(c.price) || 0;
        }
        if (!sale_price || !components || !components.length){
            return out;
        }
        const SalePriceItem = this.db.getModel('sale.price.item');

        //(1) Bậc thang combo — breakdown đã theo ĐVT thành phần, dùng thẳng.
        let tierBreak = null;
        const combo_spi = await SalePriceItem.first([['sale_price', '=', sale_price], ['product', '=', combo_product]]);
        if (combo_spi){
            const resolved = await this.resolve_tier_price(combo_spi, qty_base);
            if (resolved.breakdown){
                tierBreak = {};
                for (const b of resolved.breakdown){ tierBreak[b.item] = b.price; }
            }
        }

        //(2) Giá bảng giá của từng thành phần (per ĐVCB) → quy về ĐVT (× quantity/qty_unit).
        const itemIds = components.map(c => c.item);
        const spItems = await SalePriceItem.search([['sale_price', '=', sale_price], ['product', 'IN', itemIds]], {fields: ['product', 'price']});
        const baseByItem = {};
        for (const s of spItems){ baseByItem[s.product] = parseFloat(s.price); }

        for (const c of components){
            if (tierBreak && tierBreak[c.item] != null){
                out[c.item] = tierBreak[c.item];
                continue;
            }
            const base = baseByItem[c.item];
            if (base != null && !isNaN(base)){
                const qtyUnit = parseFloat(c.qty_unit) || 0;
                const qtyBaseC = parseFloat(c.quantity) || 0;
                const factor = qtyUnit > 0 ? (qtyBaseC / qtyUnit) : 1;
                out[c.item] = round(base * factor, 2);
            }
            //else: giữ product_combo.price đã set mặc định.
        }
        return out;
    }

    async for_owner(owner){
        owner = parseInt(owner);
        if (!owner){
            return [];
        }
        let sql = `SELECT p.* FROM sale_price p
        LEFT JOIN sale_price_storer as s ON p.id = s.sale_price 
        WHERE 
        p.active = true AND p.effective_date <= $2 AND p.expires_date >= $3 AND 
        (s.storer = $1 OR s.storer IS NULL)`
        let rs = await this.pool.query({
            text: sql, values: [owner, moment().endOf('day').toDate(), moment().startOf('day').toDate()]
        });
        return rs.rows;
    }

    async is_available(id, owner){
        let sp = await this.first([['id', '=', id]]);
        if (!sp){
            return false;
        }
        if (sp.storer && sp.storer != owner) {
            return false;
        }
        let now = moment().startOf('day');
        if (moment(sp.effective_date).isAfter(now) || moment(sp.expires_date).isBefore(now)){
            return false;
        }
        return true;
    }
}

module.exports = SalePrice;
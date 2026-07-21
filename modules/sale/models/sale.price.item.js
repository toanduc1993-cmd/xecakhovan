const core = require('template-core');
const {DATATYPES, Model} = core.models;
const {round} = core.utils;

const auth = require('../auth');
const required = true;
class SalePriceItem extends Model {
    constructor(db){
        super("sale_price_item", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: {model: 'product', ondelete: "CASCADE"}},
            sale_price: {datatype: DATATYPES.INTEGER, required, label: 'Bảng giá', relationship: {model: 'sale.price', ondelete: "CASCADE"}},
            price: {datatype: DATATYPES.FLOAT, required, label: 'Giá'},
            //Ẩn khỏi app thành viên (bt.member). Staff vẫn thấy tất cả. Mặc định false = hiện.
            hidden: {datatype: DATATYPES.BOOLEAN, required, default: false, label: 'Ẩn (app thành viên)'},
        }, db);
        this._unique = ['product', 'sale_price'];
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.PRICE.id,
            write_tiers: auth.PRICE.id,
            get_tiers: auth.VIEW_ORDER.id,
            set_hidden: auth.PRICE.id,
            delete: auth.MANAGE.id,
        }
    }

    //Kiểm tra user có quyền thao tác với chủ hàng của bảng giá (tái dùng cho write/tiers).
    async _assert_storer_access(sale_price){
        if (this._user_can(auth.ALL_STORER)){
            return;
        }
        const SPS = this.db.getModel('sale.price.storer');
        let storers = await SPS.search([['sale_price', '=', sale_price]]);
        if (storers.length > 0){
            const SU = this.db.getModel('wh.storer.user');
            let my_storers = await SU.search([['party', '=', this.user.party_id]]);
            my_storers = my_storers.map(s => s.storer);
            if (!storers.find(s => my_storers.includes(s.storer))){
                throw new Error('Bạn không được quyền thực hiện với chủ hàng hiện tại.');
            }
        }
    }

    //Dựng 1 bậc combo từ giá thành phần nhập: kiểm đủ giá mọi thành phần, tính giá combo
    //= Σ(giá thành phần × qty_unit). Trả {price, items}.
    _combo_tier_from_items(rawItems, components, label){
        const byItem = {};
        for (let ti of (Array.isArray(rawItems) ? rawItems : [])){
            byItem[parseInt(ti.item)] = parseFloat(ti.price);
        }
        let sum = 0;
        const items = [];
        for (let c of components){
            const p = byItem[c.item];
            if (!(p >= 0)){
                throw new Error('Thiếu giá thành phần cho ' + label);
            }
            const pr = round(p, 2);
            items.push({item: c.item, price: pr});
            sum += pr * parseFloat(c.qty_unit);
        }
        return {price: round(sum, 2), items};
    }

    //Đọc bậc thang + breakdown thành phần của 1 dòng bảng giá (cho modal back office).
    async get_tiers(sale_price_item){
        const item_id = parseInt(sale_price_item && sale_price_item.sale_price_item ? sale_price_item.sale_price_item : sale_price_item);
        if (!item_id){
            return {is_combo: false, tiers: []};
        }
        const item = await this.findById(item_id);
        const Product = this.db.getModel('product');
        const product = await Product.findById(item.product);
        const Tier = this.db.getModel('sale.price.tier');
        const TierItem = this.db.getModel('sale.price.tier.item');
        let tiers = await Tier.search([['sale_price_item', '=', item_id]], {orderBy: 'min_qty ASC'});
        for (let t of tiers){
            t.min_qty = parseFloat(t.min_qty);
            t.price = t.price == null ? null : parseFloat(t.price);
            const its = await TierItem.search([['sale_price_tier', '=', t.id]]);
            t.items = its.map(i => ({item: i.item, price: parseFloat(i.price) || 0}));
        }
        let components = [];
        let base_items = null;
        let units = [];
        if (!product.is_combo){
            //SP phi combo: trả DS đơn vị cho selector + quy min_qty (ĐVCB) → đơn vị đã chọn để hiển thị.
            units = await Product.get_units(item.product);
            const Unit = this.db.getModel('res.unit');
            const uById = {};
            for (const u of units){ uById[u.id] = u; }
            for (let t of tiers){
                if (t.unit && uById[t.unit]){
                    t.min_qty = Unit.to_unit_quantity(uById[t.unit], t.min_qty);
                }
                //price giữ nguyên (theo đơn vị đã lưu); unit id để selector.
            }
        }
        if (product.is_combo){
            const Combo = this.db.getModel('product.combo');
            components = await Combo.search([['product', '=', item.product]], {
                includes: ['item'], fields: ['*', 'item.code', 'item.name']
            });
            components = components.map(c => ({
                item: c.item, code: c.item_code, name: c.item_name,
                quantity: parseFloat(c.quantity) || 0, qty_unit: parseFloat(c.qty_unit) || 0,
            }));
            //Tách bậc min_qty=0 = GIÁ CƠ BẢN thành phần; các bậc > 0 là bậc thang.
            const baseTier = tiers.find(t => t.min_qty === 0);
            const baseByItem = {};
            if (baseTier){
                for (const it of baseTier.items){ baseByItem[it.item] = it.price; }
            }
            base_items = components.map(c => ({item: c.item, price: baseByItem[c.item] != null ? baseByItem[c.item] : 0}));
            tiers = tiers.filter(t => t.min_qty !== 0);
        }
        return {is_combo: !!product.is_combo, base_price: parseFloat(item.price) || 0, components, base_items, units, tiers};
    }

    /**
     * Thay toàn bộ bậc thang của 1 dòng bảng giá (xoá + ghi lại trong 1 transaction).
     * arg = { sale_price_item, tiers: [{ min_qty, price?, items?: [{item, price}] }] }
     * - SP thường: mỗi bậc cần price >= 0.
     * - Combo: mỗi bậc cần đủ giá cho MỌI thành phần (product_combo). Giá combo của bậc
     *   được tính = Σ(price thành phần × qty_unit) — GIỐNG công thức reconciliation lúc
     *   tách combo xuất kho — rồi ghi vào sale_price_tier.price.
     */
    async write_tiers(arg){
        arg = arg || {};
        const item_id = parseInt(arg.sale_price_item);
        if (!item_id){
            throw new Error('Thiếu dòng bảng giá');
        }
        const item = await this.findById(item_id);
        await this._assert_storer_access(item.sale_price);

        const Product = this.db.getModel('product');
        const product = await Product.findById(item.product);
        const Tier = this.db.getModel('sale.price.tier');
        const TierItem = this.db.getModel('sale.price.tier.item');

        let components = [];
        if (product.is_combo){
            const Combo = this.db.getModel('product.combo');
            components = await Combo.search([['product', '=', item.product]]);
            if (!components.length){
                throw new Error('Combo chưa cấu hình thành phần');
            }
            for (let c of components){
                if (!(parseFloat(c.qty_unit) > 0)){
                    throw new Error('Combo chưa đủ cấu hình đơn vị/số lượng thành phần');
                }
            }
        }

        const seen = new Set();
        const prepared = [];

        //COMBO: giá cơ bản thành phần (kể cả không bậc thang) → lưu ở min_qty=0. Giá combo cơ
        //bản = Σ(giá thành phần × qty_unit), dùng cập nhật sale_price_item.price để LUÔN khớp.
        let comboBasePrice = null;
        if (product.is_combo){
            const hasBase = Array.isArray(arg.base_items) && arg.base_items.length;
            const hasTiers = Array.isArray(arg.tiers) && arg.tiers.length;
            if (hasBase){
                const base = this._combo_tier_from_items(arg.base_items, components, 'giá cơ bản');
                comboBasePrice = base.price;
                prepared.push({min_qty: 0, price: base.price, items: base.items});
                seen.add('0');
            }else if (hasTiers){
                throw new Error('Combo cần khai giá cơ bản cho từng thành phần trước khi thêm bậc thang');
            }
        }

        //SP phi combo: bậc thang có thể chọn ĐƠN VỊ. Nạp res.unit để quy min_qty → ĐVCB.
        const Unit = this.db.getModel('res.unit');
        const unitById = {};
        if (!product.is_combo){
            const unitIds = [...new Set((Array.isArray(arg.tiers) ? arg.tiers : []).map(t => parseInt(t.unit)).filter(Boolean))];
            if (unitIds.length){
                const urows = await Unit.search([['id', 'IN', unitIds]]);
                for (const u of urows){ unitById[u.id] = u; }
            }
        }

        for (let t of (Array.isArray(arg.tiers) ? arg.tiers : [])){
            let min_qty = parseFloat(t.min_qty);
            let unit = null;
            if (product.is_combo){
                //min_qty=0 dành riêng cho giá cơ bản; bậc thang combo phải > 0.
                if (!(min_qty > 0)){
                    throw new Error('Bậc thang combo phải có số lượng > 0');
                }
            }else{
                if (!(min_qty >= 0)){
                    //SP thường: bậc thấp nhất cho phép = 0 (áp cho mọi số lượng).
                    throw new Error('Số lượng bậc phải >= 0');
                }
                //Có đơn vị → quy min_qty về ĐVCB để lưu + so sánh (giá vẫn lưu theo đơn vị).
                unit = parseInt(t.unit) || null;
                if (unit){
                    const u = unitById[unit];
                    if (!u){
                        throw new Error('Đơn vị tính bậc thang không hợp lệ');
                    }
                    min_qty = Unit.to_base_quantity(u, min_qty);
                }
            }
            const key = String(min_qty);
            if (seen.has(key)){
                throw new Error('Trùng số lượng bậc (ĐVCB): ' + min_qty);
            }
            seen.add(key);

            let price, items = null;
            if (product.is_combo){
                const r = this._combo_tier_from_items(t.items, components, 'bậc ' + min_qty);
                price = r.price;
                items = r.items;
            }else{
                price = parseFloat(t.price);
                if (!(price >= 0)){
                    throw new Error('Giá bậc không hợp lệ');
                }
                price = round(price, 2);
            }
            prepared.push({min_qty, price, items, unit});
        }

        let _client = await this.pool.connect();
        try {
            await _client.query("BEGIN");
            //Xoá bậc cũ (cascade xoá sale_price_tier_item theo FK).
            await Tier.remove([['sale_price_item', '=', item_id]], {_client});
            for (let p of prepared){
                const tier = await Tier.write({sale_price_item: item_id, min_qty: p.min_qty, price: p.price, unit: p.unit || null}, {_client});
                if (p.items){
                    for (let it of p.items){
                        await TierItem.write({sale_price_tier: tier.id, item: it.item, price: it.price}, {_client});
                    }
                }
            }
            //Combo: đồng bộ giá dòng combo = giá cơ bản (Σ thành phần) để đảm bảo khớp.
            if (comboBasePrice != null){
                await this._write({id: item_id, price: comboBasePrice}, {_client});
            }
            await _client.query("COMMIT");
            _client.emit('committed');
            this.db.log(this.user.username, 'cập nhật', 'sale.price.item.tiers', {sale_price_item: item_id, tiers: prepared.length}, item_id);
            //Phát event cho bt.member/cache đồng bộ (meta.row_count để _publish_change bắn).
            this._publish_change({id: item_id, product_id: item.product, sale_price: item.sale_price, meta: {row_count: 1, is_update: true, changed: ['tiers']}});
            return {ok: true, tiers: prepared.length};
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    //Ẩn/hiện hàng loạt SP trong bảng giá (bulk action back office). ids = mảng sale_price_item.id.
    async set_hidden(arg){
        arg = arg || {};
        const ids = (Array.isArray(arg.ids) ? arg.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0);
        const hidden = arg.hidden === true;
        if (!ids.length){
            return {ok: true, updated: 0};
        }
        let updated = 0;
        for (let id of ids){
            const item = await this.findById(id);
            await this._assert_storer_access(item.sale_price);
            const rs = await this._write({id, hidden}, {});
            if (rs.meta && rs.meta.row_count > 0){
                updated += 1;
                rs.product_id = item.product;
                rs.sale_price = item.sale_price;
                this._publish_change(rs);
            }
        }
        return {ok: true, updated};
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
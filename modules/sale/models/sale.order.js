const { Model, DATATYPES } = require('template-core').models;
const { isInDomains } = require('template-core').utils;
const auth = require('../auth');

const SaleSession = require('./sale.session');
class SaleOrder extends Model {
    constructor(db) {
        let party = db.getModel("res.party");
        let address = db.getModel("res.address");
        let store = db.getModel("sale.store");
        super("sale_order", {
            id: { pk: true, datatype: "serial", label: 'ID' },
            code: { datatype: DATATYPES.SHORT_STRING, required: true, unique: true , label: 'Mã đơn hàng'},
            customer_id: { datatype: DATATYPES.INTEGER, relationship: { model: party }, required: true , label: 'Khách hàng'},
            invoice_party_id: { datatype: DATATYPES.INTEGER, relationship: { model: party }, required: true , label: 'Đối tượng xuất hóa đơn'},
            receive_party_id: { datatype: DATATYPES.INTEGER, relationship: { model: party }, required: true, label: 'Người nhận' },
            invoice_address_id: { datatype: DATATYPES.INTEGER, relationship: { model: address }, required: true , label: 'Địa chỉ hóa đơn'},
            receive_address_id: { datatype: DATATYPES.INTEGER, relationship: { model: address }, required: true , label: 'Địa chỉ nhận'},
            store_id: { datatype: DATATYPES.INTEGER, relationship: { model: store }, required: true , label: 'Cửa hàng'},
            sale_person: { datatype: DATATYPES.INTEGER, relationship: { model: party }, required: true , label: 'Người bán'},
            reference: { datatype: DATATYPES.SHORT_STRING , label: 'Số chứng từ'},
            payment_method: { datatype: DATATYPES.SHORT_STRING, required: true , label: 'Phương thức thanh toán'},
            effective_date: { datatype: DATATYPES.TIMESTAMPTZ , label: 'Ngày hiệu lực'},
            status: { datatype: DATATYPES.INTEGER, required: true , label: 'Trạng thái'},
            notes: { datatype: "VARCHAR(500)" , label: 'Ghi chú'},
            discount: { datatype: DATATYPES.FLOAT },
            channel: { datatype: DATATYPES.SHORT_STRING, required: true , label: 'Kênh'},
            receivable: { datatype: DATATYPES.FLOAT, required: true, computed: true },
        }, db)
        let product = db.getModel('product');
        this.lines = new Model("sale_order_line", {
            id: { pk: true, datatype: "serial" },
            order_id: { datatype: DATATYPES.INTEGER, required: true, relationship: { model: this, ondelete: "CASCADE" } },
            product_id: { datatype: DATATYPES.INTEGER, required: true, relationship: { model: product } },
            quantity: { datatype: DATATYPES.FLOAT, required: true },
            unit: { datatype: DATATYPES.SHORT_STRING, required: true },
            quantity_base: { datatype: DATATYPES.FLOAT, required: true },
            price: { datatype: DATATYPES.INTEGER, required: true }, //gia 1 don vi co ban
            discount: { datatype: DATATYPES.FLOAT }
        }, db)

        this.history = new Model("sale_order_history", {
            id: { pk: true, datatype: "serial" },
            order_id: { datatype: DATATYPES.INTEGER, required: true, relationship: { model: this, ondelete: "CASCADE" } },
            status: { datatype: DATATYPES.INTEGER, required: true },
            action: { datatype: "VARCHAR(250)", required: true },
            actor: { datatype: DATATYPES.SHORT_STRING, required: true }
        }, db)
        this.session = new SaleSession(db);
        this.promotion = db.getModel("sale.promotion");

        this.pos_session_order = new Model("sale_session_order", {
            id: { pk: true, datatype: DATATYPES.INTEGER, relationship: { model: this, ondelete: "CASCADE" } },
            session_id: { datatype: DATATYPES.INTEGER, relationship: { model: this.session, ondelete: "CASCADE" } },
        }, db)

        this.order_promo = new Model("sale_order_promo", {
            id: { pk: true, datatype: DATATYPES.INTEGER, relationship: { model: this, ondelete: "CASCADE" } },
            promo_id: { pk: true, datatype: DATATYPES.INTEGER, relationship: { model: this.promotion, ondelete: "CASCADE" } },
        }, db)

        db.register_instance('sale.order.history', this.history);
        db.register_instance('sale.session.order', this.pos_session_order);
        db.register_instance('sale.order.promo', this.order_promo);

        this.statuses = {
            DRAFT: { id: 1, text: "Draft" },
            PROCESSING: { id: 10, text: "Processing" },
            CONFIRMED: { id: 11, text: "Đã xác nhận" }, //xã
            CONFIRMED1: { id: 12, text: "Đã xác nhận" }, //tỉnh
            CONFIRMED2: { id: 13, text: "Đã xác nhận" }, //btcom
            ISSUED: { id: 19, text: "Đã xuất kho" },
            COMPLETED: { id: 20, text: "Hoàn thành" },
            CANCELLED: { id: 99, text: "Hủy" },
        }
        this.fields.status.options = Object.values(this.statuses);
        this.fields.payment_method.options = [{id: 'cash', text: 'Tiền mặt'}, {id: 'transfer', text: 'Chuyển khoản'}];

        this.sequence = db.getModel("res.sequence");
        this.unit = db.getModel("res.unit");
        this.setting = db.getModel('res.setting');
        this.party = party;
        this.address = address;
        this.product = product;
        this.app = db.app;
    }
    async _default_setting(){
        let setting = this.db.getModel('res.setting');
        await setting.write({
            id: 'sale.webstore',
            name: 'Webstore',
            description: '',
            module: 'sale',
            category: '-',
            _value: 1
        })
        await setting.write({
            id: 'sale.slack.order',
            name: 'Slack Notification Webhook',
            description: '',
            module: 'sale',
            category: '-',
            _value: 0
        })
        await setting.write({ id: 'sale.default_customer',
            name: 'Default Customer', description: '', module: 'sale', category: '-', _value: 1
        })
    }
    async _drop(){
        await this.lines._drop();
        await this.pos_session_order._drop();
        await this.order_promo._drop();
        await this.history._drop();
        return super._drop();
    }
    async init() {
        await super.init();
        await this.lines.init();
        await this.pos_session_order.init();
        await this.order_promo.init();
        await this.history.init();
        await this._default_setting();
    }
    async sync() {
        await super.sync();
        await this.lines.sync();
        await this.pos_session_order.sync();
        await this.order_promo.sync();
        await this.history.sync();
        await this._default_setting();
    }
    permissions() {
        return {
            pos_order: auth.POS_CREATE_ORDER.id,
            self_order: true,
            confirm: auth.ORDER_CONFIRM.id,
            confirm1: auth.ORDER_CONFIRM1.id,
            confirm2: auth.ORDER_CONFIRM2.id,
            cancel: auth.ORDER_CANCEL.id,
            complete: auth.ORDER_COMPLETE.id
        }
    }
    async search(domains, options) {
        return super.search(domains, options);
    }

    async read(domains, options) {
        let records = await super.search(domains, options);
        for (let i = 0; i < records.length; i++) {
            let items = await this.lines.search([['order_id', '=', records[i].id]],
                {
                    includes: ['product_id'],
                    fields: ['order_id', 'price', 'discount', 'quantity', 'quantity_base', 'unit', 'product_id.name', 'product_id.code', 'product_id.id']
                });
            records[i].lines = items.map(item => {
                item.product_name = item.product_id_code + "." + item.product_id_name;
                item.promotions = [];
                return item;
            });
            records[i].history = await this.history.search([['order_id', '=', records[i].id]]);
        }
        return records;
    }
    async _update_status(id, pre, target, note){
        let order = await this.findById(id);
        //this status checking is not 100% guaranted
        if ((Array.isArray(pre) && pre.includes(order.status)) ||
            order.status == pre) {
            let _client = await this.pool.connect();
            try{
                _client.query("BEGIN");
                this.history.write({
                    order_id: order.id,
                    status: target,
                    action: note || "Thay đổi trạng thái",
                    actor: this.user.username
                }, {_client});
                let rs = await super.write({
                    id: domains.id,
                    status: target
                }, {_client});
                _client.query("COMMIT");
                return rs;
            }catch (e) {
                await _client.query("ROLLBACK");
                throw e;
            } finally {
                _client.release();
            }
        } else {
            throw new Error("Không thể thay đổi trạng thái đơn hàng.")
        }
    }
    async confirm(domains){
        return this._update_status(
            domains.id, 
            [this.statuses.PROCESSING.id, this.statuses.DRAFT.id], 
            this.statuses.CONFIRMED.id,
            "Xác nhận đơn hàng");
    }

    async confirm1(domains){
        return this._update_status(
            domains.id, 
            this.statuses.CONFIRMED.id, 
            this.statuses.CONFIRMED1.id,
            "Xác nhận đơn hàng");
    }

    async confirm2(domains){
        return this._update_status(
            domains.id, 
            this.statuses.CONFIRMED1.id, 
            this.statuses.CONFIRMED2.id,
            "Xác nhận đơn hàng");
    }

    async complete(domains, options) {
        let order = await this.findById(domains.id);
        if (order) {
            if (order.status == this.statuses.CONFIRMED.id) {
                //todo: history
                this.history.write({
                    order_id: order.id,
                    status: this.statuses.COMPLETED.id,
                    action: "Hoàn thành đơn hàng",
                    actor: this.user.username
                });
                return super.write({
                    id: domains.id,
                    status: this.statuses.COMPLETED.id,
                    effective_date: new Date()
                });
            } else {
                throw new Error("Không thể hoàn thành đơn hàng từ trạng thái khác.")
            }
        } else {
            throw new Error("Không tìm thấy đơn hàng")
        }
    }
    async cancel(domains, options) {
        let order = await this.findById(domains.id);
        if (order) {
            this.history.write({
                order_id: order.id,
                status: this.statuses.CANCELLED.id,
                action: "Hủy đơn hàng",
                actor: this.user.username
            });
            return super.write({
                id: domains.id,
                status: this.statuses.CANCELLED.id
            });
        } else {
            throw new Error("Không tìm thấy đơn hàng")
        }
    }

    async _create_order(data, options) {
        //promotions
        //can apply km tren tat ca ca san pham truoc, vi no se lam giam
        //gia tri cua ca don hang, anh huong dieu kien ap dung cua km
        //cho gia tri hoa don.
        var _now = new Date();
        let applyOn = this.promotion.applyOn;
        for (let line of data.lines) {
            line.discount = 0;
            line.value = line.quantity * line.price;
            let unit = await this.unit.findById(line.unit_id);
            line.unit = unit.display_name;
            line.quantity_base = this.unit.to_base_quantity(unit, line.quantity);
            let product = await this.product.findById(line.product_id);
            if (!product.salable){
                throw new Error(`Sản phẩm ${product.name} không bán được.`);
            }
            //used for promotion
            line.code = product.code;
            line.category_id = product.category_id;
            line.manufacturer_id = product.manufacturer_id;
        }
        //TODO: combine line with dupplicate product

        let free_products = [];
        let applied_promo = [];
        for (let line of data.lines) {
            let promotions = line.promotions.filter(p => line.selected_promo[p.id] == true);
            let promo_applied = false;
            for (let promo of promotions) {
                let promotion = (await this.promotion.read([['id', '=', promo.id]]))[0];
                if (!promotion.mutual_apply && promo_applied) {
                    continue;
                }

                if (promotion.start_date <= _now && promotion.end_date > _now &&
                    promotion.apply_for == applyOn.LINE.id &&
                    isInDomains(line, promotion.domains)) {
                    promo_applied = true;
                    applied_promo.push(promotion.id);
                    let discount = 0;
                    if (promotion.discount_rate > 0) {
                        discount = line.value * promotion.discount_rate / 100;
                    }
                    if (promotion.discount_fixed > 0 && promotion.discount_fixed > discount) {
                        discount = promotion.discount_fixed;
                    }
                    line.discount -= discount;

                    if (promotion.free && promotion.free.product) {
                        let q = promotion.free.quantity;
                        if (promotion.free.based_on == "value") {
                            q = Math.floor(line.value / promotion.free.rate)
                        }
                        if (promotion.free.based_on == "quantity") { //base on quantity or base_quantity?
                            q = Math.floor(line.quantity / promotion.free.rate)
                        }
                        if (q > promotion.free.max) {
                            q = promotion.free.max;
                        }
                        if (q > 0) {
                            let free = free_products.find(p => p.product_id == promotion.free.product);
                            if (free) {
                                free.quantity += q;
                                free.quantity_base = this.unit.to_base_quantity(free.__unit, free.quantity);
                            } else {
                                let unit = await this.unit.findById(promotion.free.uom);
                                free_products.push({
                                    product_id: promotion.free.product,
                                    quantity: q,
                                    unit: unit.display_name,
                                    quantity_base: this.unit.to_base_quantity(unit, q),
                                    price: 0,
                                    __unit: unit
                                })
                            }
                        }
                    }
                }
            }
        }

        //km tren tong hoa don
        data.discount = 0;
        data.total_value = data.lines.reduce((s, l) => { return s + (l.value + l.discount) }, 0);
        data.total_quantity = data.lines.reduce((s, l) => { return s + l.quantity }, 0);

        let promo_applied = false;
        for (let promo of data.promotions.filter(p => p.apply_for == applyOn.ORDER.id)) {
            let promotion = (await this.promotion.read([['id', '=', promo.id]]))[0];
            if (!promotion.mutual_apply && promo_applied) {
                continue;
            }
            if (promotion.start_date <= _now && promotion.end_date > _now &&
                promotion.apply_for == applyOn.ORDER.id) {
                if (isInDomains({ value: data.total_value, quantity: data.total_quantity }, promotion.domains)) {
                    promo_applied = true;
                    applied_promo.push(promotion.id);
                    let discount = 0;
                    if (promotion.discount_rate > 0) {
                        discount = data.total_value * promotion.discount_rate / 100;
                    }
                    if (promotion.discount_fixed > 0 && promotion.discount_fixed > discount) {
                        discount = promotion.discount_fixed;
                    }
                    data.discount -= discount;

                    if (promotion.free && promotion.free.product) {
                        let q = promotion.free.quantity;
                        if (promotion.free.based_on == "value") {
                            q = Math.floor(data.total_value / promotion.free.rate)
                        }
                        if (promotion.free.based_on == "quantity") { //base on quantity or base_quantity?
                            q = Math.floor(data.total_quantity / promotion.free.rate)
                        }
                        if (q > promotion.free.max) {
                            q = promotion.free.max;
                        }
                        if (q > 0) {
                            let free = free_products.find(p => p.product_id == promotion.free.product);
                            if (free) {
                                free.quantity += q;
                                free.quantity_base = this.unit.to_base_quantity(free.__unit, free.quantity);
                            } else {
                                let unit = await this.unit.findById(promotion.free.uom);
                                free_products.push({
                                    product_id: promotion.free.product,
                                    quantity: q,
                                    unit: unit.display_name,
                                    quantity_base: this.unit.to_base_quantity(unit, q),
                                    price: 0,
                                    __unit: unit
                                })
                            }
                        }
                    }
                }
            }
        }
        data.lines = data.lines.concat(free_products);
        data.receivable = data.total_value + data.discount;
        //end promotions
        let sequence = await this.sequence.findById("sale.order");
        data.code = await this.sequence.generate(sequence, data);
        
        let _client = await this.pool.connect();
        try {
            //start transaction
            await _client.query("BEGIN");
            let order = await super.write(data, { _client });
            for (let line of data.lines) {
                line.order_id = order.id;
                await this.lines.write(line, { _client });
            }
            await this.history.write({
                order_id: order.id,
                status: this.statuses.COMPLETED.id,
                action: "Tạo mới",
                actor: this.user.username
            }, { _client });
            //associate this order with current session
            if (data.session){
                await this.pos_session_order.write({
                    id: order.id,
                    session_id: data.session.id
                }, { _client });
            }

            let promos = Array.from(new Set(applied_promo));
            for (let p of promos) {
                await this.order_promo.write({
                    id: order.id, promo_id: p
                }, { _client });
            }

            await _client.query("COMMIT");
            this.db.publish(`sale.order:${data.channel}.new`, JSON.stringify({id: order.id, code: data.code}));
            return order;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async pos_order(data, options) {
        //get current session
        if (!data.promotions || !data.lines || !data.lines.length) {
            throw new Error("invalid data");
        }

        let session = await this.session.findOne([['id', '=', data.session_id]]);
        if (session.sale_person != this.user.party_id ||
            session.close_time != null) {
            throw new Error("Invalid session");
        }
        data.session = session;
        data.store_id = session.store_id;
        data.sale_person = session.sale_person;
        data.invoice_party_id = data.customer_id;
        data.receive_party_id = data.customer_id;
        data.invoice_address_id = this.address.NO_ADDRESS; //address id for "no address"
        data.receive_address_id = this.address.NO_ADDRESS;
        data.effective_date = new Date();
        data.channel = "pos";
        data.status = this.statuses.COMPLETED.id;

        return this._create_order(data);
    }

    async self_order(data, options) {
        //get current session
        if (!data.promotions || !data.lines || !data.lines.length) {
            throw new Error("invalid data");
        }

        data.store_id = await this.setting.readInt('sale.webstore');
        data.sale_person = this.party.NOBODY;
        data.customer_id = this.user.party_id;
        data.invoice_party_id = this.user.party_id;
        data.receive_party_id = this.user.party_id;
        data.invoice_address_id = this.address.NO_ADDRESS;
        data.effective_date = new Date();
        data.channel = "web";
        data.payment_method = "cash";
        data.status = this.statuses.PROCESSING.id;

        return this._create_order(data);
    }

    async write(data, options) {
        let lines = data.lines;
        let current_lines = [];
        if (data.id) {
            current_lines = await this.lines.search([['order_id', '=', data.id]]);
            let order = await this.findById(data.id);
            if (order.status != this.statuses.DRAFT.id){
                throw new Error("Không thể cập nhật đơn hàng trạng thái này");
            }
            delete data.code;
        } else {
            let sequence = await this.sequence.findById("sale.order");
            data.code = await this.sequence.generate(sequence, data);
            data.status = this.statuses.DRAFT.id;
        }
        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        let should_removed = current_lines.filter(l => {
            return !unchanged_ids.includes(l.id);
        })
        let new_lines = lines.filter(l => !l.id).map(l => {
            if (should_removed.length > 0) {
                let line = should_removed.pop();
                l.id = line.id;
            }
            return l;
        });

        let _client = await this.pool.connect();
        try {
            //start transaction
            await _client.query("BEGIN");
            let order = await super.write(data, { _client });
            for (let line of should_removed) {
                await this.lines.remove([['id', '=', line.id]], { _client });
            }
            for (let line of new_lines) {
                line.order_id = order.id;
                await this.lines.write(line, { _client });
            }
            await _client.query("COMMIT");
            //TODO: add more information to return
            return order;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }
}

module.exports = SaleOrder;
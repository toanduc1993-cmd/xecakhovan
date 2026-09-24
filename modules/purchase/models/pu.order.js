const core = require('template-core');
const {DATATYPES, Model} = core.models;
const utils = core.utils;
const {moneyToText, round} = require('template-core').utils;
const {registerSubqueryTarget} = require('template-core/db/utils');
const moment = require('moment');

// Cho phép IN_SUBQUERY xuống 2 bảng phân quyền dùng trong _search() bên dưới.
registerSubqueryTarget('supplier_user', 'supplier');
registerSubqueryTarget('wh_storer_user', 'storer');


const auth = require('../auth');
const required = true;
const DISCOUNT_PRECISION = 3;
const status = {
    DRAFT: 1,
    CONFIRMED: 10,
    APPROVED: 20,
    ORDERED: 30,
    ARRIVED: 40,
    RECEIVED: 50,
    RECEIVED_PARTLY: 51,
    COMPLETED: 80,
    CANCELED: 90,
    _properties: {
        1:  { text: 'Mới', update: true},
        10: { text: 'Đã xác nhận', update: true, prepaid: true},
        20: { text: 'Đã duyệt', prepaid: true},
        30: { text: 'Đã đặt mua', can_request: true, prepaid: true, can_split: true},
        40: { text: 'Hàng đã về', can_request: true, can_return: true},
        50: { text: 'Đã nhập kho', can_return: true},
        51: { text: 'Đã nhập 1 phần', can_return: true, can_request: true, can_split: true},
        80: { text: 'Hoàn thành', can_return: true},
        90: { text: 'Hủy'},
    }
}
const status_flow = [
    {from: status.DRAFT, to: status.CONFIRMED, perm: auth.ORDER_CONFIRM},
    {from: status.CONFIRMED, to: status.APPROVED, perm: auth.ORDER_APPROVE},
    {from: status.CONFIRMED, to: status.CANCELED, perm: auth.ORDER_CANCEL},
    {from: status.CONFIRMED, to: status.DRAFT, perm: auth.ORDER_CONFIRM},
    {from: status.DRAFT, to: status.CANCELED, perm: auth.ORDER_CANCEL},
    {from: status.APPROVED, to: status.ORDERED, perm: auth.ORDER_COMPLETE},
    {from: status.APPROVED, to: status.CANCELED, perm: auth.ORDER_CANCEL},
    {from: status.APPROVED, to: status.DRAFT, perm: auth.ORDER_APPROVE},
    {from: status.ORDERED, to: status.ARRIVED, perm: auth.ORDER_COMPLETE},
    {from: status.ORDERED, to: status.COMPLETED, perm: auth.ORDER_COMPLETE},
    {from: status.ARRIVED, to: status.COMPLETED, perm: auth.ORDER_COMPLETE},
    {from: status.ORDERED, to: status.RECEIVED, perm: auth.ORDER_RECEIVED},
    {from: status.ORDERED, to: status.RECEIVED_PARTLY, perm: auth.ORDER_RECEIVED},
    {from: status.ORDERED, to: status.CANCELED, perm: auth.ORDER_COMPLETE},
    {from: status.ARRIVED, to: status.RECEIVED, perm: auth.ORDER_RECEIVED},
    {from: status.ARRIVED, to: status.RECEIVED_PARTLY, perm: auth.ORDER_RECEIVED},
    {from: status.RECEIVED_PARTLY, to: status.RECEIVED, perm: auth.ORDER_RECEIVED},
    {from: status.RECEIVED, to: status.COMPLETED, perm: auth.ORDER_COMPLETE},
]
const payment_status = {
    AWAIT: 1,
    PARTIALLY_PAID: 20,
    COMPLETED: 80,
    _properties: {
        1: {text: 'Chưa thanh toán'},
        20: {text: 'Đã thanh toán 1 phần'},
        80: {text: 'Đã thanh toán'},
    }
}
const payment_method = {
    COD: 1,
    TRANSFER: 2,
    DEBT: 3,
    TRANSFER_AFTER: 4,
    _properties: {
        1: {text: 'COD - Thu tiền khi giao hàng'},
        2: {text: 'Chuyển khoản trước'},
        4: {text: 'Chuyển khoản sau khi giao hàng'},
        3: {text: 'Công nợ'},
    }
}
class PurchaseOrder extends Model {
    constructor(db){
        super("pu_order", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            supplier: {datatype: DATATYPES.INTEGER, required, label: 'Nhà cung cấp', relationship: {model: 'product.supplier'}},
            status: {datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái', default: 1},
            code: {datatype: DATATYPES.SHORT_STRING, required, label: 'Mã đơn hàng'},
            expected_delivery: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Giao hàng dự kiến'},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            notes: {datatype: DATATYPES.STRING_LONG, label: 'Ghi chú', default: ''},
            payment_method: {datatype: DATATYPES.SMALLINT, required, label: 'Phương thức thanh toán', default: 0},
            payment_status: {datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái thanh toán', default: 1},
            created_by: {datatype: DATATYPES.STRING, required, label: 'Người tạo'},
            destination: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.warehouse'}, label: 'Kho Nhập'},
            total_cost: {datatype: DATATYPES.FLOAT, label: 'Giá trị', default: 0},
            reference: {datatype: DATATYPES.STRING, label: 'Mã tham chiếu'},
            type: {datatype: DATATYPES.SHORT_STRING, label: "Loại"},
            discount: {datatype: DATATYPES.DECIMAL, label: 'Khuyến mãi', default: 0},
            discount_rate: {datatype: DATATYPES.PERCENT, label: 'Khuyến mãi (%)', default: 0},
            ordered_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày đặt hàng"},
            completed_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày hoàn thành"},
            meta: {datatype: DATATYPES.JSONB, label: "Meta", computed: true},
        }, db);
        this.STATUS = status;
        this.fields.status.options = this.statuses();
        this.fields.payment_method.options = this.payment_methods();
        this.fields.payment_status.options = this.payment_statuses();
        this._query_search_fields = ['code'];
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
            delete: auth.DELETE_ORDER.id,
            set_status: true, //trang thai se duoc check cu the sau
            create_request: auth.CREATE_REQUEST.id,
            cancel_request: auth.CANCEL_REQUEST.id,
            get_price: auth.VIEW_ORDER.id,
            get_unreceived_lines: auth.VIEW_ORDER.id,
            split: 'oem_order_split',
            split_return: 'oem_order_split',
        }
    }

    statuses(){
        return Object.keys(status._properties).map(s => {
            return {
                id: s, text: status._properties[s].text
            }
        })
    }

    payment_methods(){
        return Object.keys(payment_method._properties).map(s => {
            return {
                id: s, text: payment_method._properties[s].text
            }
        })
    }

    payment_statuses(){
        return Object.keys(payment_status._properties).map(s => {
            return {
                id: s, text: payment_status._properties[s].text
            }
        })
    }

    flow(order, target){
        return status_flow.find(s => s.from == order.status && s.to == target);
    }

    /**
     * Lây giá mua của sản phẩm
     * Lấy theo giá lần mua gần nhất. Giá là của 1 đơn vi cơ bản.
     * Khi giá gốc không phải là của đơn vị cơ bản thì factor != 1.
     * @param {*} product 
     * @param {*} supplier 
     * @returns 
     */
    async get_price(product, supplier, owner){
        const Line = this.db.getModel('pu.order.line', this.context);
        const ProductUnit = this.db.getModel('product.units');
        let price = 0;
        let factor = 1;

        //check owner permission.
        if (owner){
            const Storer = this.db.getModel('wh.storer', this.context);
            if (! (await Storer.can_user_view_all(this.user))){
                const StorerUser = this.db.getModel('wh.storer.user', this.context);
                let my_storer = await StorerUser.first([['party', '=', this.user.party_id], ['storer', '=', owner]]);
                if (!my_storer){
                    owner = -1;
                }
            }
        }

        let line = await Line.first([
            ['product', '=', product], 
            ['po.status', 'IN', [status.ORDERED, status.RECEIVED, status.COMPLETED, status.ARRIVED]],
            ['po.supplier', '=', supplier],
            ['po.owner', '=', owner]
        ], {
            joins: [{to: 'pu.order', by: 'order_id', as: 'po'}],
            orderBy: 'pu_order_line.id DESC'
        });
        let units = await ProductUnit.search([['product', '=', product]], {
            includes: ['unit'],
            fields: ['unit.id', 'unit.factor', 'unit.display_name', 'unit.rate', 'unit.precision']
        })
        if (line){
            //check don vi tinh
            const Unit = this.db.getModel('res.unit');
            let unit = await Unit.findById(line.unit);
            if (unit.factor != 1){
                price = round(line.price / unit.factor, 4);
                factor = unit.factor;
            }else{
                price = line.price;
            }
        }else{
            const ProductSup = this.db.getModel('supplier.product', this.context);
            let map = await ProductSup.first([
                ['product', '=', product], ['supplier', '=', supplier], '|', ['owner', '=', owner], ['owner', '=', 'NULL']
            ], {
                orderBy: ['owner', 'asc nulls last']
            });
            if (map){
                price = map.price;
            }
        }
        return {
            price,
            units
        }
    }

    async _map_product_to_supplier(id){
        try {
            const Line = this.db.getModel('pu.order.line', this.context);
            const ProductSup = this.db.getModel('supplier.product', this.context);
            let order = await this.findById(id);
            
            let lines = await Line.search([['order_id', '=', id]]);
            for(let line of lines){
                let map = await ProductSup.first([['product', '=', line.product], ['supplier', '=', order.supplier], ['owner', '=', order.owner]]);
                if (!map){
                    await ProductSup.write({
                        product: line.product,
                        supplier: order.supplier,
                        price: line.price,
                        owner: order.owner
                    })
                }else{
                    await ProductSup.write({
                        id: map.id,
                        supplier: order.supplier,
                        price: line.price,
                        owner: order.owner
                    }) 
                }
            }
        } catch (error) {
            throw error;            
        }
    }
    async _write_note(id, content, client){
        let Notes = this.db.getModel('res.notes', this.context);
        return await Notes.write({
            oid: 'pu.order:' + id,
            content,
        }, {_client: client});
    }
    /**
     * Tự động cập nhật trạng thái đơn hàng
     * @param {int} id 
     * @param {int} target 
     * @returns 
     */
    async _might_set_status(id, target, reason){
        let order = await this.findById(id);
        //this status checking is not 100% guaranted correct because of race condition.
        let flow = status_flow.find(s => s.from == order.status && s.to == target);
        if (flow) {
            let _client = await this.pool.connect();
            let _target = status._properties[target];
            await _client.query("BEGIN");
            try{
                let _update = {
                    id,
                    status: target
                }
                if (target == status.ORDERED){
                    _update.ordered_date = new Date();
                }
                if (target == status.COMPLETED){
                    _update.completed_date = new Date();
                }
                let rs = await this._write(_update, {_client}, {no_db_log: true});
                await this._write_note(id, `Cập nhật trạng thái: ${_target.text}`, _client);
                await _client.query("COMMIT");
                _client.emit('committed');
                await this.db.log('system', reason, 'pu.order.update', {id, from: order.status, to: target}, id);
                if (target == status.ORDERED){
                    this._map_product_to_supplier(id);
                }
                return rs;
            }catch (e) {
                await _client.query("ROLLBACK");
                throw e;
            } finally {
                _client.release();
            }
        }else{
            return false;
        }
    }
    async set_status(id, target){
        let order = await this.findById(id);
        //this status checking is not 100% guaranted correct because of race condition.
        let flow = status_flow.find(s => s.from == order.status && s.to == target);
        if (flow) {
            if (!this._user_can(flow.perm)){
                throw new Error('Bạn không được phép thực hiện');
            }
            const Line = this.db.getModel('pu.order.line');
            if (target == status.CONFIRMED || target == status.APPROVED || target == status.ORDERED) {
                let line = await Line.first([
                    ['order_id', '=', id], ['product.purchasable', '=', false]], {
                    includes: ['product'],
                    fields: ['*', 'product.name', 'product.code']
                });
                if (line){
                    throw new Error(`Sản phẩm ${line.product_code} ${line.product_name} không được phép mua`);
                }
            }

            let _target = status._properties[target];
            let _client = await this.pool.connect();
            try{
                await _client.query("BEGIN");
                let _update = {
                    id,
                    status: target
                }
                if (target == status.ORDERED){
                    _update.ordered_date = new Date();
                }
                if (target == status.COMPLETED){
                    _update.completed_date = new Date();
                }
                let rs = await this._write(_update, {_client}, {no_db_log: true});
                await this._write_note(id, `Cập nhật trạng thái: ${_target.text}`, _client);
                await _client.query("COMMIT");
                _client.emit('committed');
                await this.db.log(this.user.username, 'Cập nhật trạng thái', 'pu.order.update', {id, from: order.status, to: target}, id);
                if (target == status.ORDERED){
                    this._map_product_to_supplier(id);
                }
                if (target == status.APPROVED){
                    // Auto-snapshot bảng kiểm soát rủi ro. Fire-and-forget, KHÔNG chặn
                    // luồng duyệt nếu snapshot fail (đơn không có dòng, MV chưa refresh...).
                    this._snapshot_risk_after_approve(id);
                }
                return rs;
            }catch (e) {
                await _client.query("ROLLBACK");
                throw e;
            } finally {
                _client.release();
            }
        } else {
            throw new Error("Không thể thay đổi trạng thái.")
        }
    }

    async _snapshot_risk_after_approve(order_id){
        try{
            const Risk = this.db.getModel('pu.order.risk', this.context);
            await Risk.snapshot_on_approve(order_id);
        }catch(e){
            this.log.warn({err: e.message, order: order_id},
                'pu.order.risk auto-snapshot khi duyệt thất bại — bỏ qua, không chặn duyệt');
        }
    }

    _write_after_draft(data, options){
        let allow_changes = {
            id: data.id,
            notes: data.notes,
        }
        return super.write(allow_changes, options);
    }

    async write(data, options){
        const Line = this.db.getModel('pu.order.line', this.context);
        const Sequence = this.db.getModel('res.sequence', this.context);
        const Product = this.db.getModel('product');
        let lines = data.lines.filter(l => l.quantity > 0);
        for(let line of lines){
            if (!line.discount){
                line.discount = 0;
            }
            if (line.discount_rate > 0){
                line.discount = utils.round(line.discount_rate * line.price / 100, 2);
            }else{
                line.discount_rate = 0;
            }
            let product = await Product.findById(line.product);
            if (!product.purchasable){
                throw new Error(`Sản phẩm ${product.code}.${product.name} không được phép mua`);
            }
            let unit = await Product.check_unit(line.product, line.unit);
            if (!unit){
                throw new Error(`Sản phẩm ${product.code}.${product.name} chọn sai đơn vị tính`);
            }
        }
        let current_lines = [];

        if (data.id){
            let order = await this.findById(data.id);
            if (status._properties[order.status].update !== true){
                return this._write_after_draft(data, options);
            }
            current_lines = await Line.search([['order_id', '=', data.id]], {});
            delete data.code;
            delete data.status;
        }else{
            let sequence = await Sequence.findById('pu.order');
            data.code = await Sequence.generate(sequence, data);
            data.status = status.DRAFT;
            data.created_by = this.user.username;
        }
        //make sure these dates are not set on creation or update.
        delete data.completed_date;
        delete data.ordered_date;
        
        //prepare lines
        let {to_remove} = utils.prepare_lines(lines, current_lines);
        let new_lines = lines.filter(l => l.quantity > 0);
        

        data.total_cost = new_lines.reduce((prev, item) => { 
            return prev + utils.round(item.quantity * (item.price -item.discount) * ( 1 + item.vat / 100), 2); 
        }, 0);

        if (data.discount_rate && data.discount_rate >= 0){
            data.discount = utils.round(data.discount_rate * data.total_cost / 100, 2);
        }

        if (data.discount > data.total_cost){
            throw new Error("Chiết khấu vượt giá trị đơn hàng");
        }
        
        let _client = await this.pool.connect();
        try{
            let lines_changed = false;
            //start transaction
            await _client.query("BEGIN");
            let order = await super.write(data, {_client});
            for(let line of to_remove){
                await Line.remove([['id', '=', line]], {_client});
            }
            for(let line of new_lines){
                line.order_id = order.id;
                line.owner = data.owner;
                let rs = await Line.write(line, {_client});
                if (rs.meta.row_count > 0){
                    lines_changed = true;
                }
                if (line._source){
                    try {
                        line.id = rs.id;
                        const Source = this.db.getModel(line._source.name);
                        await Source.on_purchase_order_created(_client, line, line._source);
                    } catch (error) {
                        this.db.app.logger.error({err: error.message, source: line._source.name, order_id: order.id, line_id: line.id}, 'on_purchase_order_created hook failed');
                    }
                }
            }

            if (data.spendables){
                const Spendable = this.db.getModel('pu.spendable');
                let db_spendable = await Spendable.search([['order_id', '=', order.id]]);
                //fix loi khi copy. vi khi copy thi receivable co id cua don hang goc.
                for(let r of data.spendables){
                    let indb = db_spendable.find(re => re.id == r.id);
                    if (!indb){
                        delete r.id;
                    }
                }
                for(let r of db_spendable){
                    if (!data.spendables.find(re => re.id == r.id)){
                        await Spendable.remove([['id', '=', r.id]], {_client});
                    }
                }
                for(let r of data.spendables){
                    r.order_id = order.id;
                    await Spendable.write(r, {_client});
                }
            }
            if ((order.meta.row_count > 0 || lines_changed) && data.id){
                //save changes to notes
                let changes = "Cập nhật thông tin:\n";
                const Notes = this.db.getModel('res.notes', {user: this.user});
                if (Array.isArray(order.meta.changed)){
                    for(let c of order.meta.changed){
                        let field = this.fields[c];
                        let value = data[c];
                        if (field.datatype == DATATYPES.TIMESTAMPTZ){
                            value = moment(value).format('DD/MM/YYYY HH:mm')
                        }
                        if (field.relationship){
                            changes += `- ${field.label}\n`
                        }else{
                            changes += `- ${field.label}: ${value}\n`
                        }
                    }
                }
                if (lines_changed){
                    changes += `- Dòng trong đơn hàng`;
                }
                changes += '\n\n';
                await Notes.write({
                    oid: 'pu.order:' + data.id,
                    content: changes,
                }, {_client});
            }

            await _client.query("COMMIT");
            if (order.meta.row_count > 0 || lines_changed){
                //username, action, category, info, objectid
                this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo đơn', 'pu.order', data, order.id);
            }
            return order;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async _search(domain, option, extra){
        let options = Object.assign({joins: []}, option);
        let domains = core.utils.cloneDomains(domain);
        let opt_mod = {
            joins: []
        };
        let search_by_product = domains.find(d => d[0] == 'product');
        if (search_by_product){
            opt_mod.distinct_on = 'pu_order.id';
            opt_mod.joins.push({to: 'pu.order.line', by: 'id', column: 'order_id', as: 'line'});
            opt_mod.joins.push({to: 'product', by: 'line.product', column: 'id', as: 'product'});
            domains.push('|');
            domains.push(['product.code', 'ilike', search_by_product[2]])
            domains.push(['product.name', 'ilike', search_by_product[2]])
            domains.splice(domains.indexOf(search_by_product), 1);
        }
        //Lọc phạm vi NCC/chủ hàng bằng SEMI-JOIN (IN_SUBQUERY), KHÔNG dùng LEFT JOIN.
        //LEFT JOIN nhân dòng: 1 đơn khớp N dòng phân quyền → search trả N bản ghi cùng id.
        //findById yêu cầu đúng 1 bản ghi nên ném "Cannot find pu.order with id N" dù đơn
        //tồn tại và user CÓ quyền — lỗi khi lưu đơn mua, chỉ xảy ra với user bị gán trùng
        //(wh_storer_user chưa có UNIQUE(storer, party)). Semi-join miễn nhiễm với trùng lặp,
        //đồng thời trả đúng số cho count()/phân trang.
        const ProductSupplier = this.db.getModel('product.supplier');
        if (!ProductSupplier.can_user_view_all(this.user)){
            domains.push(['supplier', 'IN_SUBQUERY', {
                table: 'supplier_user', column: 'supplier',
                filter: [['user_id', '=', this.user.id]]
            }]);
        }
        const Storer = this.db.getModel('wh.storer');
        if (!Storer.can_user_view_all(this.user)){
            domains.push(['owner', 'IN_SUBQUERY', {
                table: 'wh_storer_user', column: 'storer',
                filter: [['party', '=', this.user.party_id]]
            }]);
        }
        //TODO: prevent join line or product twice?
        opt_mod.joins = options.joins.concat(opt_mod.joins);
        return super._search(domains, Object.assign({}, options, opt_mod), extra);
    }

    async search(domain, options={}){
        let records = await this._search(domain, options);
        const PuOrderReturn = this.db.getModel('pu.order.return');
        for(let record of records){
            if (record.status){
                record.status_text = status._properties[record.status].text;
                record._status = status._properties[record.status];
            }
            if (record.payment_method){
                record.payment_method_text = payment_method._properties[record.payment_method].text;
            }
            if (record.payment_status){
                record._payment_status = payment_status._properties[record.payment_status] || {};
            }
            if(options.get_return_orders) {
                let orders = await PuOrderReturn.search([['order_id', '=', record.id]], {
                    fields: ['id', 'code']
                });
                record.order_return = orders;
            }
        }
        return records;
    }
    async read(domains, options){
        let records = await this.search(domains, options);
        const Line = this.db.getModel('pu.order.line', this.context);
        const Spendable = this.db.getModel('pu.spendable');
        const PaymentDetail = this.db.getModel('lia.supplier.payment_detail');
        for(let i=0; i<records.length; i++){
            let record = records[i];
            record._editable = status._properties[record.status].update;
            let items = await Line.search([['order_id', '=', record.id]], {
                includes: ['product', 'unit'],
                fields: ['pu_order_line.*', 'product.code', 'product.name', 'unit.display_name', 'unit.factor', 'unit.rate', 'product.cogs', 'product.purchasable']
            });            
            record.total_text = moneyToText(record.total_cost || 0);
            //vì tách đơn, 1 dòng có thể có số lượng = 0. ẩn những dòng này đi.
            //không xóa db vì có thể sẽ được khôi phục.
            record.lines = items.filter(i => i.quantity > 0);
            record.next_status = status_flow.filter(s => s.from == record.status && s.to != status.DRAFT).map(s => {
                return {
                    id: s.to,
                    text: status._properties[s.to].text
                }
            })
            record.spendables = await Spendable.search([['order_id', '=', record.id]], {
                orderBy: 'id ASC'
            });
            record.inventories = await this._get_inventory(record.id);
            record.payments = await PaymentDetail.get_order_payment(record.id);
            record.payment_total = record.payments.reduce((prev, p) => { return prev + p.amount}, 0);

            //tìm các đơn tách từ đơn này ra.
            const splitted = await this.search([['code', 'STARTS', record.code + "-"]]);
            record.splitted_to = splitted.map(i => {
                return {
                    id: i.id, code: i.code
                }
            })
        }
        return records;
    }

    async _update_payment_status(_client, order){
        const Spendable = this.db.getModel('pu.spendable');
        const PaymentDetail = this.db.getModel('lia.supplier.payment_detail');

        let payment_total = await PaymentDetail._sum_payment(_client, order.id);
        let spendable = await Spendable._search([['order_id', '=', order.id]], {_client, order_by: []}, {select: 'SUM(amount) as total'});
        spendable = spendable[0].total || 0;
        if (payment_total >= order.total_cost - order.discount + spendable){
            return this._write({id: order.id, payment_status: payment_status.COMPLETED}, {_client}, {no_db_log: true});
        }else if (payment_total > 0){
            return this._write({id: order.id, payment_status: payment_status.PARTIALLY_PAID}, {_client}, {no_db_log: true});
        }
    }

    async _get_inventory(order){
        const OrderInv = this.db.getModel('pu.order.inventory');
        const Inv = this.db.getModel('wh.inventory', {user: {username: 'system', admin: true}});
        let rs = await this.pool.query({
            text: `SELECT inv.* FROM
            wh_inventory inv 
            JOIN pu_liability lia ON lia.inventory = inv.id
            WHERE lia.purchase_order = $1`,
            values: [order]
        })
        let inv = rs.rows;
        let invmap = await OrderInv.first([['id', '=', order]]);
        if (invmap){
            let more = await Inv.first([['id', '=', invmap.inventory]]);
            if (more){
                inv.push(more);
            }
        }
        for(let i of inv){
            let d = await Inv.get_effective_date(i.id);
            i.status_text = Inv.status_text(i.status);
            i.ship_date = d.ship_date;
            i.receive_date = d.receive_date;
        }
        return inv;
    }

    async _read_for_print(domains, options){
        let records = await this.read(domains, options);
        const Address = this.db.getModel('res.address');
        for(let record of records){
            if (record.supplier_address){
                let address = await Address.findById(record.supplier_address, {});
                record.supplier_address = address.display_text;
            }
        }
        return records;
    }
    async _create_request(id, opts){
        opts = opts || {};
        const Inventory = this.db.getModel('wh.inventory', this.context);
        const TpOrder = this.db.getModel("tp.order", this.context);
        const Warehouse = this.db.getModel("wh.warehouse");
        const OrderInv = this.db.getModel("pu.order.inventory", this.context);
        const Supplier = this.db.getModel('product.supplier', this.context);
        const LiabilityLine = this.db.getModel('pu.liability.line');
        const Liability = this.db.getModel('pu.liability', this.context);
        const Payment = this.db.getModel('lia.supplier.payment_detail');
        const OrderLine = this.db.getModel('pu.order.line', this.context);

        let blackhole = await Warehouse.search([['type', '=', 'blackhole']]);
        if (blackhole.length){
            blackhole = blackhole[0].id;
        }else{
            blackhole = 0;
        }
        const order = (await this.read([['id', '=', id]]))[0];
        let s = status._properties[order.status];
        if (s.can_request !== true){
            throw new Error('Không thể tạo yêu cầu nhập kho ở trạng thái ' + s.text);
        }
        //
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        if (!(await StorerUser.has_access(order.owner))){
            throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
        }
        //van giu doan nay vi compatibility
        let exist = await OrderInv.count([['id', '=', id]]);
        if (exist > 0){
            throw new Error('Đơn hàng đã tạo yêu cầu nhập kho');
        }

        let lines = opts.lines;
        if (!lines || !lines.length){
            throw new Error('Chưa chọn sản phẩm')
        }
        let created = await LiabilityLine.count_created(order.id);
        for(let line of lines){
            //parse number and round to 2 digits
            line.quantity = utils.round(line.quantity, 2);
            let c = created.find(l => l.id == line.order_line_id);
            if ((line.quantity > line.max) || 
                (c && c.quantity + line.quantity > c.qty_max)){
                throw new Error('Số lượng vượt quá số lượng trong đơn hàng');
            }
            let order_line = await OrderLine.findById(line.order_line_id);
            if (!c && line.quantity > order_line.quantity){
                throw new Error('Số lượng vượt quá số lượng trong đơn hàng');
            }
            line._original = order_line;
            if (line.unit_id != order_line.unit){
                throw new Error('Invalid Data'); //should never happen
            }
            if (order_line.price != line.price){
                if (!this._user_can(auth.CHANGE_REQUEST_PRICE)){
                    throw new Error('Bạn không được phép đổi giá')
                }
            }
        }
        let supplier = await Supplier.findById(order.supplier);

        let _client = opts._client;
        try{
            //tach dong trong don mua neu can thiet.
            let need_update_cost = false;
            for(let line of lines){
                if (Math.abs(line._original.price - line.price) > 0.01){
                    if (line.quantity == line._original.quantity){
                        line._original.price = line.price;
                    }else{
                        //just update the quantity
                        line._original.quantity = utils.round(line._original.quantity - line.quantity, 2);

                        //new price will be in new line
                        let new_line = Object.assign({}, line._original);
                        delete new_line.id;
                        new_line.quantity = line.quantity;
                        new_line.price = line.price;
                        let rs = await OrderLine.write(new_line, {_client});
                        line.order_line_id = rs.id;
                    }
                    await OrderLine.write(line._original, {_client});
                    need_update_cost = true;
                }
            }
            if (need_update_cost){
                let order_lines = await OrderLine.search([['order_id', '=', order.id]], {_client});
                let discount = order.discount;
                let total_cost = order_lines.reduce((prev, item) => { 
                    return prev + utils.round(item.quantity * (item.price -item.discount) * ( 1 + item.vat / 100), 2); 
                }, 0);
        
                if (order.discount_rate && order.discount_rate >= 0){
                    discount = utils.round(order.discount_rate * order.total_cost / 100, 2);
                }
                await this._write({
                    id: order.id, total_cost, discount
                }, {_client});
            }
            if (opts.notes) {
                order.notes ? order.notes : order.notes = "";
                order.notes = "" || !order.notes ? order.notes += opts.notes : order.notes += '/ ' + opts.notes;
            }
            let inv = await Inventory.write({
                owner: order.owner,
                reference: order.code,
                notes: order.notes,
                destination: opts.destination,
                source: blackhole,
                supplier: order.supplier,
                lines: lines.map(l => {
                    return {status: 1, 
                        product: l.product, 
                        unit: l.unit_id, 
                        quantity: l.quantity, 
                        price: l.price,
                        vat: l.vat,
                        discount: l.discount,
                        discount_rate: l.discount_rate,
                        order_line_id: l.order_line_id,
                        packing_list: l.packing_list,
                    }
                }),
                //nhap ton kho: 10, nhap thanh pham: 15
                type: order.type == 'OEM' ? 15 : 10,
                carrier:{"driver":"","phone":""},
                buyer:{ "party":"", "phone":"",  customer: ""},
                operation: Inventory.operations.RECEIVE.id,
                planned_date: opts.expected_delivery,
            }, {_client});

            if (order.discount_rate > 0){
                let amount_for_discount = Liability._calc_cost(lines);
                let discount = utils.round(order.discount_rate * amount_for_discount / 100, DISCOUNT_PRECISION);
                lines.push({
                    code: 'CK', name: `Chiết khấu ${order.discount_rate}%`, quantity: 1, unit: '', price: -discount, vat: 0, discount: 0, discount_rate: 0
                });
            }else if (order.discount > 0){
                lines.push({
                    code: 'CK', name: `Chiết khấu`, quantity: 1, unit: '', price: -order.discount, vat: 0, discount: 0, discount_rate: 0
                });
            }

            //neu la phieu dau tien, lay thu khac vao day
            let lcount = await Liability.count([['purchase_order', '=', order.id]], {_client});
            if (lcount < 1){
                for(let r of order.spendables){
                    lines.push({
                        code: r.category, name: r.reason, quantity: 1, unit: '', price: r.amount, vat: 0, discount: 0, discount_rate: 0
                    })
                }
            }
            let lia = await Liability.write({
                owner: order.owner,
                notes: '',
                purchase_order: order.id,
                inventory: inv.id,
                lines,
            }, {_client});

            //tim dat coc.
            let lia_amount = Liability._calc_cost(lines);
            let prepaid = await Payment.get_prepaid(order.id);
            for(let p of prepaid){
                if (lia_amount < p.amount){
                    await Liability._increase_payment(_client, lia.id, lia_amount);
                    await Payment.write({id: p.id, amount: p.amount - lia_amount}, {_client});
                    await Payment.write({
                        order_id: order.id,
                        liability: lia.id,
                        amount: lia_amount,
                        reference: order.code,
                        payment: p.payment,
                        obj_class: 'pu.order',
                        obj_id: order.id,
                    }, {_client});
                    break;
                }else{
                    await Liability._increase_payment(_client, lia.id, p.amount);
                    await Payment.write({id: p.id, liability: lia.id}, {_client});
                    lia_amount -= p.amount;
                    if (lia_amount <= 0){
                        break;
                    }
                }
            }
            
            if (opts.create_tporder){
                const InvLine = this.db.getModel('wh.inventory.line', this.context);
                const SaleTpOrder = this.db.getModel('pu.tp.order');
                const inv_lines = await InvLine.search([['inventory', '=', inv.id]],
                {
                  includes: ['product', 'unit'],
                  fields: ['wh_inventory_line.*', 'product.name', 'product.code', 'id.quantity', 'unit.display_name'],
                  joins: [
                    {to: 'tp.order.wh', by: 'id', column: 'inventory_line'}
                  ],
                  _client,
                });
                const destination = await Warehouse.findById(opts.destination);
                let remove_price = opts.remove_price === true;
                //neu la xuat ban thi lay dia chi o ben khach hang
                let lines = inv_lines.filter(l => l.status == 1).map(l => {
                    return {
                        quantity: l.quantity,
                        price: remove_price ? 0 : l.price,
                        product: l.product_name + ` (${l.unit_display_name})`,
                        product_code: l.product_code,
                        wh_sources: [{id: l.id, quantity: l.quantity}],
                        weight: 0,
                        size_h: 0,
                        size_w: 0,
                        size_d: 0,
                    }
                })
                let tpo = await TpOrder.write({
                    pickup: opts.address, //get supplier address
                    drop_point: destination.address,
                    reference: order.code,
                    planned_date: opts.expected_delivery,
                    planned_time: opts.planned_time,
                    notes: order.notes,
                    receiver_name: supplier.name,
                    receiver_phone: supplier.phone, //so dien thoai lay hang.
                    owner: order.owner,
                    is_cod: false,
                    cod_amount: 0,
                    lines
                }, {_client, for_purchase_order: true});
                //map
                await SaleTpOrder.write({id: tpo.id, purchase_order: order.id}, {_client});
            }
            return {
                order,
                inv
            };
        }catch(e){
            throw e;
        }
    }
    /** Tao yeu cau nhap kho */
    async create_request(id, opts){
        opts = opts || {};
        let _client = await this.pool.connect();
        opts._client = _client;
        try{
            await _client.query("BEGIN");
            let {order} = await this._create_request(id, opts);
            await _client.query("COMMIT");
            _client.emit('committed');
            return order;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            //if the client is from options, do not release.
            _client.release();
        }
    }

    /**
     * Tách đơn hàng để đổi kho nhập
     * @param {number} id 
     * @param {*} opts 
     * @returns 
     */
    async _split(id, opts){
        opts = opts || {};
        const Warehouse = this.db.getModel("wh.warehouse");
        const LiabilityLine = this.db.getModel('pu.liability.line');
        const OrderLine = this.db.getModel('pu.order.line', this.context);
        const Sequence = this.db.getModel('res.sequence', this.context);

        let blackhole = await Warehouse.search([['type', '=', 'blackhole']]);
        if (blackhole.length){
            blackhole = blackhole[0].id;
        }else{
            blackhole = 0;
        }
        const orginal_order = await this.findById(id);

        if (opts.destination == orginal_order.destination){
            throw new Error('Hãy chọn kho khác kho gốc');
        }

        //TODO: check quyền kho đến?

        let s = status._properties[orginal_order.status];
        if (s.can_split !== true){
            throw new Error('Không thể tách đơn ở trạng thái ' + s.text);
        }

        //
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        if (!(await StorerUser.has_access(orginal_order.owner))){
            throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
        }
        

        let lines = opts.lines;
        if (!lines || !lines.length){
            throw new Error('Chưa chọn sản phẩm')
        }
        let created = await LiabilityLine.count_created(orginal_order.id);
        for(let line of lines){
            //parse number and round to 2 digits
            line.quantity = utils.round(line.quantity, 2);
            let c = created.find(l => l.id == line.order_line_id);
            if ((line.quantity > line.max) || 
                (c && c.quantity + line.quantity > c.qty_max)){
                throw new Error('Số lượng vượt quá số lượng trong đơn hàng');
            }
            let order_line = await OrderLine.findById(line.order_line_id, {
                fields: ['*', 'product.code'],
                includes: ['product']
            });
            if (!c && line.quantity > order_line.quantity){
                throw new Error('Số lượng vượt quá số lượng trong đơn hàng');
            }
            line._original = order_line;
            if (line.unit_id != order_line.unit){
                throw new Error('Invalid Data'); //should never happen
            }
            if (order_line.price != line.price){
                if (!this._user_can(auth.CHANGE_REQUEST_PRICE)){
                    throw new Error('Bạn không được phép đổi giá')
                }
            }
        }
        let _client = opts._client;
        try{
            //tạo đơn hàng mới.
            let new_order = Object.assign({}, orginal_order);
            delete new_order.id;
            new_order.code = await Sequence.generate({
                format: orginal_order.code + "-{sequence:0}",
                key: orginal_order.code,
                start: 1,
                step: 1,
                lifetime: 0
            }, new_order);
            new_order.destination = opts.destination;

            new_order.meta = Object.assign({}, new_order.meta, {splitted_from: orginal_order.id});

            let notes = `Tách sản phẩm sang đơn ${new_order.code}:`;
            const new_order_lines = lines.map(l => {
                notes += `\n\n${l._original.product_code}: ${l.quantity}`
                return {
                    order_id: 0,
                    product: l._original.product,
                    quantity: l.quantity,
                    price: l.price,
                    owner: l._original.owner,
                    unit: l._original.unit,
                    discount: l._original.discount,
                    discount_rate: l._original.discount_rate,
                    vat:l._original.vat,
                    meta: {
                        splitted_from: l._original.id
                    }
                }
            });

            new_order.total_cost = new_order_lines.reduce((prev, item) => { 
                return prev + utils.round(item.quantity * (item.price -item.discount) * ( 1 + item.vat / 100), 2); 
            }, 0);
    
            if (new_order.discount_rate && new_order.discount_rate >= 0){
                new_order.discount = utils.round(new_order.discount_rate * new_order.total_cost / 100, 2);
            }
            if (new_order.discount > new_order.total_cost){
                throw new Error("Chiết khấu vượt giá trị đơn hàng");
            }

            const no = await this._write(new_order, {_client});
            new_order.id = no.id;

            for(let line of new_order_lines){
                line.order_id = new_order.id;
                line.owner = new_order.owner;
                let rs = await OrderLine.write(line, {_client});
            }

            //cập nhật đơn hàng cũ.
            for(const line of lines){
                await OrderLine.write({
                    id: line._original.id, 
                    unit: line._original.unit, 
                    quantity: line._original.quantity - line.quantity,
                    vat: line._original.vat,
                }, {_client});
            }
            await this._write_note(orginal_order.id, notes, _client);
            await this._recalculate_order(orginal_order, _client);
            
            return {
                order: orginal_order,
                new_order
            };
        }catch(e){
            this.log.error({err: e.message}, 'pu.order operation failed');
            throw e;
        }
    }

    async split(id, opts){
        opts = opts || {};
        let _client = await this.pool.connect();
        opts._client = _client;
        try{
            await _client.query("BEGIN");
            let {order} = await this._split(id, opts);
            await _client.query("COMMIT");
            _client.emit('committed');
            return order;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            //if the client is from options, do not release.
            _client.release();
        }
    }

    async _recalculate_order(order, client){
        const OrderLine = this.db.getModel('pu.order.line', this.context);
        let order_lines = await OrderLine.search([['order_id', '=', order.id]], {_client: client});
        let discount = order.discount;
        let total_cost = order_lines.reduce((prev, item) => { 
            return prev + utils.round(item.quantity * (item.price -item.discount) * ( 1 + item.vat / 100), 2); 
        }, 0);
        if (order.discount_rate && order.discount_rate >= 0){
            discount = utils.round(order.discount_rate * order.total_cost / 100, 2);
        }
        return await this._write({
            id: order.id, total_cost, discount
        }, {_client: client});
    }
    /**
     * Trả lại đơn đã tách
     * @param {number} id 
     * @param {*} opts 
     * @returns 
     */
    async _split_return(id, opts){
        opts = opts || {};
        const Warehouse = this.db.getModel("wh.warehouse");
        const LiabilityLine = this.db.getModel('pu.liability.line');
        const OrderLine = this.db.getModel('pu.order.line', this.context);

        let blackhole = await Warehouse.search([['type', '=', 'blackhole']]);
        if (blackhole.length){
            blackhole = blackhole[0].id;
        }else{
            blackhole = 0;
        }
        const order = await this.findById(id);

        //TODO: check quyền kho đến?
        let s = status._properties[order.status];
        if (s.can_split !== true){
            throw new Error('Không thể trả lại đơn tách ở trạng thái ' + s.text);
        }

        //
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        if (!(await StorerUser.has_access(order.owner))){
            throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
        }

        let lines = opts.lines;
        if (!lines || !lines.length){
            throw new Error('Chưa chọn sản phẩm')
        }
        let created = await LiabilityLine.count_created(order.id);
        for(let line of lines){
            //parse number and round to 2 digits
            line.quantity = utils.round(line.quantity, 2);
            let c = created.find(l => l.id == line.order_line_id);
            if ((line.quantity > line.max) || 
                (c && c.quantity + line.quantity > c.qty_max)){
                throw new Error('Số lượng vượt quá số lượng trong đơn hàng');
            }
            let order_line = await OrderLine.findById(line.order_line_id, {
                fields: ['*', 'product.code'],
                includes: ['product']
            });
            if (!c && line.quantity > order_line.quantity){
                throw new Error('Số lượng vượt quá số lượng trong đơn hàng');
            }
            line._original = order_line;
            if (line.unit_id != order_line.unit){
                throw new Error('Invalid Data'); //should never happen
            }
        }
        let _client = opts._client;
        let splitting_order_id = order.meta ? order.meta.splitted_from : 0;
        try{
            //cập nhật đơn hàng cũ.
            let notes = "";
            for(const line of lines){
                const splitted_line = line._original;
                if (!splitted_line.meta || !splitted_line.meta.splitted_from){
                    throw new Error("Không thể thu hồi");
                }
                const original_line = await OrderLine.findById(splitted_line.meta.splitted_from, {_client});
                splitting_order_id = original_line.order_id;

                notes += `\n\n${splitted_line.product_code}: ${line.quantity}`

                await OrderLine.write({
                    id: splitted_line.id, 
                    unit: splitted_line.unit, 
                    quantity: splitted_line.quantity - line.quantity,
                    vat: splitted_line.vat,
                }, {_client});
                await OrderLine.write({
                    id: original_line.id, 
                    unit: original_line.unit, 
                    quantity: original_line.quantity + line.quantity,
                    vat: original_line.vat,
                }, {_client});
            }

            await this._write_note(order.id, 'Trả sản phẩm đã tách lại đơn gốc', _client);

            //update splitted order
            await this._recalculate_order(order, _client);
            //update splitting order
            const splitting_order = await this.findById(splitting_order_id);
            await this._recalculate_order(splitting_order, _client);
            
            return {
                order,
                splitting_order
            };
        }catch(e){
            this.log.error({err: e.message}, 'pu.order operation failed');
            throw e;
        }
    }

    async split_return(id, opts){
        opts = opts || {};
        let _client = await this.pool.connect();
        opts._client = _client;
        try{
            await _client.query("BEGIN");
            let {order} = await this._split_return(id, opts);
            await _client.query("COMMIT");
            _client.emit('committed');
            return order;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            //if the client is from options, do not release.
            _client.release();
        }
    }

    async get_unreceived_lines(order){
        let sql = `SELECT line.*, product.name as product_name, product.code as product_code,
            u.display_name as unit_name,
            inv.code as inventory_code
         FROM wh_inventory_line line 
        JOIN pu_liability lia ON line.inventory = lia.inventory
        JOIN product ON line.product = product.id
        JOIN res_unit u ON line.unit = u.id
        JOIN wh_inventory inv ON line.inventory = inv.id
        WHERE lia.purchase_order = $1 AND (line.status = $2 OR line.status = $3 OR line.status = $4)`;

        let rs = await this.pool.query({text: sql, values: [order, 1, 11, 9]});
        return rs.rows;
    }

    /**
     * Hủy yêu cầu nhập kho
     * Yêu cầu: hàng hóa phải chưa nhập kho
     */
     async cancel_request(lines){
        //for each line, find the product in liability and delete
        //update quantity in inventory
        //update quantity in transport order

        const Inv = this.db.getModel('wh.inventory', this.context);
        const InvLine = this.db.getModel('wh.inventory.line');
        const Unit = this.db.getModel('res.unit');
        const LiaLine = this.db.getModel('pu.liability.line');
        const Lia = this.db.getModel('pu.liability', this.context);
        const TpLine = this.db.getModel('tp.order.line');
        const TpMap = this.db.getModel('tp.order.wh');
        const OrderLine = this.db.getModel('pu.order.line');

        const Notes = this.db.getModel('res.notes', this.context);

        let _client = await this.pool.connect();
        try {
            await _client.query("BEGIN");
            let liability_ids = new Set();
            let inv_ids = new Set();
            let order_id = '';
            for(let line of lines){
                let inv_line = await InvLine.findById(line.id, {_client});
                let lia = await Lia.findOne([['inventory', '=', inv_line.inventory]], {_client});
                if (lia.collected_amount > 0){
                    throw new Error('Công nợ đã thanh toán');
                }
                if (!InvLine.can_cancel(inv_line)){
                    throw new Error('Không thể hủy yêu cầu: Trạng thái phiếu nhập không hợp lệ');
                }
                if (inv_line.quantity < line.quantity){
                    throw new Error('Số lượng không hợp lệ');
                }
                order_id = lia.purchase_order;
                let tpmap = await TpMap.first([['inventory_line', '=', line.id]]);
                let lia_line, order_line_id;
                if (inv_line.order_line_id){
                    order_line_id = inv_line.order_line_id;
                }else{
                    let order_line = await OrderLine.first([
                        ['product', '=', inv_line.product], 
                        ['unit', '=', inv_line.unit], 
                        ['price', '=', inv_line.price],
                        ['quantity', '>=', inv_line.quantity]
                    ]);
                    order_line_id = order_line.id;
                }
                lia_line = await LiaLine.first([['liability', '=', lia.id], ['order_line_id', '=', order_line_id]], {_client});
                if (lia_line){
                    liability_ids.add(lia_line.liability);
                    if (lia_line.quantity > line.quantity){
                        await LiaLine._write({id: lia_line.id, quantity: lia_line.quantity - line.quantity}, {_client});
                    }else{
                        await LiaLine.remove([['id', '=', lia_line.id]], {_client});
                    }
                }

                if (tpmap){
                    //COD thay đổi như thế nào?
                    let tpline = await TpLine.findById(tpmap.torder_line, {_client});
                    if (tpline.quantity > line.quantity){
                        await TpLine._write({id: tpmap.torder_line, quantity: tpline.quantity - line.quantity}, {_client});
                    }else{
                        await TpLine.remove([['id', '=', tpmap.torder_line]], {_client});
                    }
                }

                inv_ids.add(inv_line.inventory);
                //xoa trong phieu nhập
                if (inv_line.quantity == line.quantity){
                    await InvLine.remove([['id', '=', line.id]], {_client});
                }else{
                    let unit = await Unit.findById(inv_line.unit);
                    let quantity = core.utils.round(inv_line.quantity - line.quantity, 2);
                    let qty_base = Unit.to_base_quantity(unit, quantity);
                    await InvLine._write({
                        id: line.id,
                        quantity,
                        qty_base,
                    }, {_client});
                }
            }
            //update cost of lia
            for(let l of Array.from(liability_ids)){
                //chi lay cac dong tuong ung voi san pham de tinh lai gia.
                let lines = await LiaLine.search([['liability', '=', l]], {_client});
                let lia = await Lia.findById(l);
                let order = await this.findById(lia.purchase_order);
                //tinh lai chiet khau
                if (order.discount_rate > 0){
                    let product_cost = Lia._calc_cost(lines.filter(l => l.order_line_id > 0));
                    let discount = utils.round(order.discount_rate * product_cost / 100, DISCOUNT_PRECISION);
                    let ck = lines.find(l => l.code == 'CK' && l.name == `Chiết khấu ${order.discount_rate}%`);
                    if (ck){
                        ck.price = -discount;
                        await LiaLine._write(ck, {_client});
                    }
                }
                let cost = Lia._calc_cost(lines);
                await Lia._write({id: l, amount: cost}, {_client});
            }
            for(let id of Array.from(inv_ids)){
                let inv = await Inv.findById(id, {_client});
                let inv_line_count = await InvLine.count([['inventory', '=', id]], {_client});
                if (inv_line_count == 0){
                    await Lia.remove([['inventory', '=', id]], {_client});
                }
                await Inv._update_status(inv, {_client});
            }
            //log
            this.db.log(this.user.username, 'Điều chỉnh yêu cầu nhập kho', 'purchase.order.update-request', {lines});
            await Notes.write({oid: 'pu.order:' + order_id, content: 'Điều chỉnh yêu cầu nhập kho'}, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
            return;
        } catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    /**
     * Xóa đơn mua. Chỉ có thể xóa các đơn mua chưa đặt hàng.
     * Các đơn đã đặt hàng có thể hủy.
     * @param {*} domains 
     * @param {*} options 
     * @returns 
     */
    async remove(domains, options){
        if (domains){
            domains.push(['status', '<', status.ORDERED])
        }else{
            domains = [['status', '<', status.ORDERED]];
        }
        return super.remove(domains, options);
    }
}

module.exports = PurchaseOrder;
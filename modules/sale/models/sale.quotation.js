const core = require('template-core');
const {DATATYPES, Model} = core.models;
const auth = require('../auth');
const { assertCustomerActive } = require('../lib/customer_active');
const required = true;
const utils = core.utils;

const status = {
    DRAFT: 1,
    PRICE_OK: 10,
    APPROVED: 20,
    SENT: 30,
    ORDER_CREATED: 40,
    CANCEL: 90,
    _properties: {
        1:  { text: 'Mới', update: true},
        10: { text: 'Đã chốt giá'},
        20: { text: 'Đã duyệt'},
        30: { text: 'Đã gửi'},
        40: { text: 'Đã tạo đơn hàng'},
        90: { text: 'Hủy'},
    }
}
const status_flow = [
    {from: status.DRAFT, to: status.APPROVED, perm: auth.QUOTE_APPROVE},
    {from: status.DRAFT, to: status.PRICE_OK, perm: auth.QUOTE_CREATE},
    {from: status.DRAFT, to: status.SENT, perm: auth.QUOTE_CREATE},
    {from: status.DRAFT, to: status.CANCEL, perm: auth.QUOTE_CREATE},
    {from: status.PRICE_OK, to: status.SENT, perm: auth.QUOTE_CREATE},
    {from: status.PRICE_OK, to: status.APPROVED, perm: auth.QUOTE_APPROVE},
    {from: status.PRICE_OK, to: status.CANCEL, perm: auth.QUOTE_CREATE},
    {from: status.APPROVED, to: status.SENT, perm: auth.QUOTE_CREATE},
    {from: status.APPROVED, to: status.CANCEL, perm: auth.QUOTE_CREATE},
    {from: status.SENT, to: status.ORDER_CREATED, perm: auth.QUOTE_CREATE},
    {from: status.PRICE_OK, to: status.ORDER_CREATED, perm: auth.QUOTE_CREATE},
    {from: status.APPROVED, to: status.ORDER_CREATED, perm: auth.QUOTE_CREATE},
]

class SaleQuotation extends Model {
    constructor(db){
        super("sale_quotation", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            customer: {datatype: DATATYPES.INTEGER, required, label: 'Khách hàng', relationship: {model: 'wh.customer'}},
            status: {datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái', default: 1},
            code: {datatype: DATATYPES.SHORT_STRING, required, label: 'Số báo giá'},
            created_by: {datatype: DATATYPES.STRING, required, label: 'Người tạo'},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            notes: {datatype: DATATYPES.STRING_LONG, label: 'Ghi chú'},
            effective_days: {datatype: DATATYPES.SMALLINT, label: 'Hiệu lực'},
            sale_price: {datatype: DATATYPES.INTEGER, relationship: {model: 'sale.price'}, required, label: 'Bảng giá'},
            discount: {datatype: DATATYPES.FLOAT, label: 'Khuyến mãi', default: 0},
            discount_rate: {datatype: DATATYPES.PERCENT, label: 'Khuyến mãi (%)', default: 0},
            total_value: {datatype: DATATYPES.FLOAT, label: "Tổng giá trị hàng hóa", default: 0},
            shipping_fee: {datatype: DATATYPES.DECIMAL, label: 'Phí vận chuyển', default: 0},
            meta: {datatype: DATATYPES.JSONB, label: "Meta"},
        }, db);
        this.STATUS = status;
    }

    permissions(){
        return {
            read: auth.QUOTE_VIEW.id,
            write: auth.QUOTE_CREATE.id,
            delete: auth.QUOTE_DELETE.id,
            statuses: auth.QUOTE_VIEW.id,
            set_status: true, //trang thai se duoc check cu the sau
        }
    }

    statuses(){
        return Object.keys(status._properties).map(s => {
            return {
                id: s, text: status._properties[s].text
            }
        })
    }

    status(id){
        if (id){
            return status._properties[id];
        }
        return Object.keys(status._properties).map(s => {
            return {
                id: s, text: status._properties[s].text
            }
        })
    }

    async set_status(id, target){
        let order = await this.findById(id);
        //this status checking is not 100% guaranted correct because of race condition.
        let flow = status_flow.find(s => s.from == order.status && s.to == target);
        if (flow) {
            if (!this._user_can(flow.perm)){
                throw new Error('Bạn không được phép thực hiện');
            }
            const Line = this.db.getModel('sale.quotation.line');
            if (!(order.meta && order.meta.allow_not_salable)){
                let line = await Line.first([
                    ['quotation', '=', id], ['product.salable', '=', false]], {
                    includes: ['product'],
                    fields: ['*', 'product.name', 'product.code']
                });
                if (line){
                    throw new Error(`Sản phẩm ${line.product_code} ${line.product_name} không được phép báo giá`);
                }
            }
            if (target == status.APPROVED){
                let line_count = await Line.count([['quotation', '=', id]]);
                if (line_count <= 0){
                    throw new Error("Báo giá phải có ít nhất 1 sản phẩm");
                }
            }
            const Notes = this.db.getModel('res.notes', this.context);
            let _client = await this.pool.connect();
            try{
                await _client.query("BEGIN");
                let rs = await super.write({
                    id,
                    status: target
                }, {_client});
                //save history in discussion
                await Notes.write({
                    oid: 'sale.quotation:' + order.id,
                    content: 'Cập nhật: ' + status._properties[target].text,
                }, {_client});
                await _client.query("COMMIT");
                _client.emit('committed');
                await this.db.log(this.user.username, 'Cập nhật trạng thái', 'sale.quotation.update', {id, from: order.status, to: target}, id);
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

    _write_after_draft(data, options){
        let allow_changes = {
            id: data.id,
            notes: data.notes,
        }
        return super.write(allow_changes, options);
    }

    async write(data, options={}){
        const Line = this.db.getModel('sale.quotation.line', this.context);
        const Sequence = this.db.getModel('res.sequence', this.context);
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        const Product = this.db.getModel('product');

        let lines = data.lines;
        let current_lines = [];

        if (!data.meta){
            data.meta = {};
        }
        let order;
        //chi lay gia tri bo qua check salable tu options hoac database.
        if (data.id){
            order = await this.findById(data.id);
            // Đổi KH trên báo giá đang sửa = chọn KH mới → chặn KH ngưng. Báo giá cũ giữ nguyên
            // KH thì KHÔNG chặn: vẫn phải sửa/duyệt/gửi cho xong dù KH ngưng sau đó.
            if (data.customer && Number(data.customer) !== Number(order.customer)){
                await assertCustomerActive(this.db, data.customer, 'tạo báo giá');
            }
            if (order.meta){
                data.meta.allow_not_salable = order.meta.allow_not_salable;
            }else{
                data.meta.allow_not_salable = options._allow_not_salable;    
            }
        } else{
            data.meta.allow_not_salable = options._allow_not_salable;
            await assertCustomerActive(this.db, data.customer, 'tạo báo giá');
        }
        //Option cho phep tao bao gia voi san pham khong duoc ban.
        if (data.meta.allow_not_salable !== true){
            for(let line of lines){
                const product = await Product.findById(line.product);
                if(!product.salable){
                    throw new Error(`Sản phẩm ${line.product_code}.${line.product_name} không được phép báo giá`);
                }
            }
        }
        let cost = lines.reduce((prev, item) => { 
            let t = item.quantity * (item.price - item.discount) * (1+item.vat/100);
            return prev + (isNaN(t) ? 0 : t);
          }, 0);
        data.total_value = utils.round(cost, 2);
        if (data.id){
            if (status._properties[order.status].update !== true){
                return this._write_after_draft(data, options);
            }
            current_lines = await Line.search([['quotation', '=', data.id]], {});
            delete data.code;
            delete data.status;
        }else{
            let sequence = await Sequence.findById('sale.quotation.seq');
            data.code = await Sequence.generate(sequence, data);
            data.status = status.DRAFT;
            data.created_by = this.user.username;
        }
        //
        if (!(await StorerUser.has_access(data.owner))){
            throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
        }

        //khong nhan discount neu co discount_rate
        if (data.discount_rate > 0){
            data.discount = 0;
        }
        
        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        let should_removed = new Set(current_lines.map(l => l.id).filter(l => {
            return !unchanged_ids.includes(l);
        }));
        should_removed = Array.from(should_removed);
        let new_lines = lines.filter(l => l.quantity > 0);
        
        let _client = await this.pool.connect();
        try{
            let lines_changed = false;
            //start transaction
            await _client.query("BEGIN");
            let order = await super.write(data, {_client});
            for(let line of should_removed){
                await Line.remove([['id', '=', line]], {_client});
            }
            for(let line of new_lines){
                line.quotation = order.id;
                line.owner = data.owner;
                let rs = await Line.write(line, {_client});
                if (rs.meta.row_count > 0){
                    lines_changed = true;
                }
            }
            await _client.query("COMMIT");
            _client.emit('committed');
            if (order.meta.row_count > 0 || lines_changed){
                //username, action, category, info, objectid
                this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo mới', 'sale.quotation', data, order.id);
            }
            return order;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }
    async search(domains, options){
        if (!this._user_can(auth.ALL_STORER)){
            //dung chung config owner voi module warehouse.
            const StorerUser = this.db.getModel('wh.storer.user', this.context);
            let my_storer = await StorerUser.search([['party', '=', this.user.party_id]]);
            domains = [['owner', 'IN', my_storer.map(s => s.storer)]].concat(domains);
        }
        let records = await super.search(domains, options);
        for(let record of records){
            if (record.status){
                record.status_text = this.status(record.status).text;
            }
            if (record.customer) {
              const customer = this.db.getModel("wh.customer", this.context);
              let current = await customer.findById(record.customer);
              record.customer_code = current.code;
              record.customer_name = current.name;
            }
            if (record.owner) {
                const storer = this.db.getModel("wh.storer", this.context);
                let current = await storer.findById(record.owner);
                record.owner_name = current.name;
              }
            if (record.sale_price) {
                const sale_price = this.db.getModel("sale.price", this.context);
                let current = await sale_price.findById(record.sale_price);
                record.sale_price_name = current.name;
              }
        }
        return records;
    }
    async read(domains, options){
        let records = await this.search(domains, options);
        const Line = this.db.getModel('sale.quotation.line');
        const SaleOrder = this.db.getModel('sale.order.quotation');
        for(let i=0; i<records.length; i++){
            let record = records[i];
            record._editable = this.status(record.status).update;
            let items = await Line.search([['quotation', '=', record.id]], {
                includes: ['product', 'unit'],
                fields: ['sale_quotation_line.*', 
                    'unit.factor', 'unit.rate',
                    'product.code', 'product.name', 'unit.display_name', 'product.salable']
            });
            record.lines = items;
            record.next_status = status_flow.filter(s => s.from == record.status).map(s => {
                return {
                    id: s.to,
                    text: status._properties[s.to].text
                }
            })
            record.orders = await SaleOrder.search([['quotation', '=', record.id]], {
                includes: ['id'],
                fields: ['id.code', 'id.id']
            });
        }
        return records;
    }

    async _read_for_print(domains, opts){
        let records = await this.read(domains, opts);
        const Address = this.db.getModel('res.address');
        for(let r of records){
            if (r.customer_address){
                let address1 = await Address.findById(r.customer_address, {});
                r.customer_address = address1.display_text;
            }
        }
        return records;
    }

    remove(domains, options){
        let d = [['status', '=', status.DRAFT]];
        if (domains){
            d = d.concat(domains);
        }
        return super.remove(d, options);
    }
}

module.exports = SaleQuotation;
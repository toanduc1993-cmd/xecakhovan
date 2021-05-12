const { ControlScrollOrientation } = require('aspose.cells');
const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

const status = {
    DRAFT: 1,
    APPROVED: 20,
    ORDERED: 30,
    ARRIVED: 40,
    COMPLETED: 80,
    CANCELED: 90,
    _properties: {
        1:  { text: 'Mới', update: true},
        20: { text: 'Đã duyệt'},
        30: { text: 'Đã đặt mua'},
        40: { text: 'Hàng đã về'},
        80: { text: 'Hoàn thành'},
        90: { text: 'Hủy'},
    }
}
const status_flow = [
    {from: status.DRAFT, to: status.APPROVED, perm: auth.ORDER_APPROVE},
    {from: status.DRAFT, to: status.CANCELED, perm: auth.ORDER_CANCEL},
    {from: status.APPROVED, to: status.ORDERED, perm: auth.ORDER_COMPLETE},
    {from: status.APPROVED, to: status.CANCELED, perm: auth.ORDER_CANCEL},
    {from: status.ORDERED, to: status.ARRIVED, perm: auth.ORDER_COMPLETE},
    {from: status.ORDERED, to: status.COMPLETED, perm: auth.ORDER_COMPLETE},
    {from: status.ARRIVED, to: status.COMPLETED, perm: auth.ORDER_COMPLETE},
]

class PurchaseOrder extends Model {
    constructor(db){
        super("pu_order", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            supplier: {datatype: DATATYPES.INTEGER, required, label: 'Nhà cung cấp', relationship: {model: 'product.supplier'}},
            status: {datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái', default: 1},
            code: {datatype: DATATYPES.SHORT_STRING, required, label: 'Mã đơn hàng'},
            expected_delivery: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Giao hàng dự kiến'},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            notes: {datatype: DATATYPES.STRING_LONG, label: 'Ghi chú'},
        }, db);
        this.STATUS = status;
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
            delete: auth.DELETE_ORDER.id,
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

    flow(order, target){
        return status_flow.find(s => s.from == order.status && s.to == target);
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
            try{
                _client.query("BEGIN");
                let rs = await super.write({
                    id,
                    status: target
                }, {_client});
                _client.query("COMMIT");
                await this.db.log('system', reason, 'pu.order.update', {id, from: order.status, to: target}, id);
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
            let _client = await this.pool.connect();
            try{
                _client.query("BEGIN");
                let rs = await super.write({
                    id,
                    status: target
                }, {_client});
                _client.query("COMMIT");
                await this.db.log(this.user.username, 'Cập nhật trạng thái', 'pu.order.update', {id, from: order.status, to: target}, id);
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

    async write(data, options){
        const Line = this.db.getModel('pu.order.line', this.context);
        const Sequence = this.db.getModel('res.sequence', this.context);
        let lines = data.lines;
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
                line.order_id = order.id;
                line.owner = data.owner;
                let rs = await Line.write(line, {_client});
                if (rs.meta.row_count > 0){
                    lines_changed = true;
                }
            }
            await _client.query("COMMIT");
            _client.release();
            if (order.meta.row_count > 0 || lines_changed){
                //username, action, category, info, objectid
                this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo đơn', 'pu.order', data, order.id);
            }
            return order;
        }catch(e){
            await _client.query("ROLLBACK");
            _client.release();
            throw e;
        } finally {
        }
    }
    async search(domains, options){
        let records = await super.search(domains, options);
        for(let record of records){
            if (record.status){
                record.status_text = status._properties[record.status].text;
            }
        }
        return records;
    }
    async read(domains, options){
        let records = await this.search(domains, options);
        const Line = this.db.getModel('pu.order.line');
        for(let i=0; i<records.length; i++){
            let record = records[i];
            record._editable = status._properties[record.status].update;
            let items = await Line.search([['order_id', '=', record.id]], {
                includes: ['product', 'unit'],
                fields: ['pu_order_line.*', 'product.code', 'product.name', 'unit.display_name']
            });
            record.lines = items;
            record.next_status = status_flow.filter(s => s.from == record.status).map(s => {
                return {
                    id: s.to,
                    text: status._properties[s.to].text
                }
            })
        }
        return records;
    }

    /** Tao yeu cau xuat kho */
    async create_request(id, opts){
        
    }
}

module.exports = PurchaseOrder;
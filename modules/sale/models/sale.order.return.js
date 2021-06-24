const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

const status = {
    DRAFT: 1,
    PAID: 1,
    CONFIRMED: 20,
    APPROVED: 30,
    SHIPPING: 31,
    ISSUED: 50,
    SHIP_STARTED: 60,
    COMPLETED: 80,
    _properties: {
        1:  { text: 'Chưa hoàn tiền'},
        2:  { text: 'Đã hoàn tiền'},
        20: { text: 'Đã xác nhận'},
        30: { text: 'Đã duyệt'},
        31: { text: 'Đang vận chuyển'},
        50: { text: 'Chờ nhập kho'},
        60: { text: 'Đã nhập kho'},
        80: { text: 'Hoàn thành'}
    }
}

class SaleOrderReturn extends Model {
    constructor(db){
        super("sale_order_return", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            code: {datatype: DATATYPES.SHORT_STRING, required, label: "Mã"},
            order_id: {datatype: DATATYPES.INTEGER, relationship: {model: 'sale.order', ondelete: "CASCADE"}},
            amount: {datatype: DATATYPES.FLOAT, label: 'Giá trị trả lại'},
            order_code: {datatype: DATATYPES.STRING, required, label: 'Mã đơn hàng'},
            created_by: {datatype: DATATYPES.STRING, required, label: 'Người tạo'},
            status: {datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái', default: 1},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
        }
    }

    statuses(){
        return Object.keys(status._properties).map(s => {
            return {
                id: s, text: status._properties[s].text
            }
        })
    }

    async write(data, options){
        const Line = this.db.getModel('sale.order.return.line', this.context);
        const Sequence = this.db.getModel('res.sequence', this.context);

        let lines = data.lines;
        
        let _client = await this.pool.connect();

        if(!lines) {
            try{
                //start transaction
                await _client.query("BEGIN");
                let order = await super.write(data, {_client});
                await _client.query("COMMIT");
                _client.emit('committed');
                _client.release();
                if (order.meta.row_count > 0){
                    this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo mới', 'sale.order.return', data, order.id);
                }
                return order;
            }catch(e){
                await _client.query("ROLLBACK");
                _client.release();
                throw e;
            } finally {
    
            }
        } else {
            try{
                //start transaction
                await _client.query("BEGIN");
    
                let sequence = await Sequence.findById('sale.order.return.seq');
                data.code = await Sequence.generate(sequence, data);
                data.created_by = this.user.username;
                
                let order = await super.write(data, {_client});
    
                for(let line of lines) {
                    delete line.updated_at;
                    delete line.created_at;
                    delete line.id;
                    line.order_return_id = order.id;
                    await Line.write(line, {_client});
                }
                await _client.query("COMMIT");
                _client.emit('committed');
                _client.release();
                if (order.meta.row_count > 0){
                    this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo mới', 'sale.order.return', data, order.id);
                }
                return order;
            }catch(e){
                await _client.query("ROLLBACK");
                _client.release();
                throw e;
            } finally {
    
            }
        }
    }
}

module.exports = SaleOrderReturn;
const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

const status = {
    COMPLETED: 1,
    _properties: {
        1:  { text: 'Đã trả'},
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
            notes: {datatype: DATATYPES.STRING, label: 'Ghi chú'},
            shipping_name: {datatype: DATATYPES.STRING, label: 'Khách hàng'},
            shipping_mobile: {datatype: DATATYPES.STRING, label: 'Điện thoại khách hàng'},
            shipping_notes: {datatype: DATATYPES.STRING, label: 'Ghi chú giá trị'},
            paid: {datatype: DATATYPES.FLOAT, label: 'Giá trị đã trả lại'},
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

                if (data.fee){
                    const Fee = this.db.getModel('sale.order.return.fee');
                    let db_fee = await Receivable.search([['order_return_id', '=', order.id]]);
                    for(let r of db_fee){
                        if (!data.fee.find(re => re.id == r.id)){
                            await Fee.remove([['id', '=', r.id]], {_client});
                        }
                    }

                    for(let r of data.fee){
                        r.order_return_id = order.id;
                        await Fee.write(r, {_client});
                    }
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
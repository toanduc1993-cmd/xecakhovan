const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
const {
    ORDER_STATUSES,
    REGION_ROLES
} = require('./const');


const FLOW = [
    {from: ORDER_STATUSES.SOLD, to: ORDER_STATUSES.CANCELED, perm: auth.CREATE_ORDER}
]

class BtcOrder extends Model {
    constructor(db){
        super("btc_order", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            code: {datatype: DATATYPES.STRING, required, label: 'Mã', unique: true},
            customer_name: {datatype: DATATYPES.TEXT, required, label: 'Tên khách hàng'},
            address_province: {datatype: DATATYPES.INTEGER, required, label: "Tỉnh/Thành phố", relationship: {model: 'res.address.entity'}},
            address_ward: {datatype: DATATYPES.INTEGER, required, label: "Xã/Phường", relationship: {model: 'res.address.entity'}},
            address_line: {datatype: DATATYPES.TEXT, required, label: "Địa chỉ"},
            mobile: {datatype: DATATYPES.TEXT, required, label: "Số điện thoại"},
            no_family_members: {datatype: DATATYPES.INTEGER, label: "Số thành viên trong gia đình"},
            status: {datatype: DATATYPES.SHORT_STRING, required, label: "Trạng thái"},
            notes: {datatype: DATATYPES.TEXT, label: "Ghi chú"},
            pos: {datatype: DATATYPES.INTEGER, required, label: "Điểm bán", relationship: {model: 'user'}},
            total: {datatype: DATATYPES.FLOAT, label: 'Tổng tiền', required},
        }, db);
        this.fields.status.options = Object.values(ORDER_STATUSES._properties);
    }

    permissions(){
        return {
            write: auth.CREATE_ORDER,
            delete: auth.MANAGE,
            read: auth.VIEW,
            set_status: auth.CREATE_ORDER,
        }
    }

    async set_status(id, status){
        const inq = await this.findById(id);
        let flow = FLOW.find(f => f.to == status && f.from == inq.status);
        if (!flow){
            throw new Error('Không thể chuyển trạng thái');
        }
        if (!this._user_can(flow.perm)){
            throw new Error('Bạn không được quyền thực hiện.');
        }
        return this._write({id, status});
    }

    async write(args, opts={}){
        const Line = this.db.getModel('btc.order.line');
        const Product = this.db.getModel('btc.product');

        if (!args.id){
            args.pos = this.user.id; //user are required
            args.status = ORDER_STATUSES.SOLD;
            //generate code
            const Sequence = this.db.getModel('res.sequence', this.context);
            let sequence = await Sequence.findById('btc.order');
            args.code = await Sequence.generate(sequence, args);
        }else{
            delete args.pos;
            let current = await this.findById(args.id);
            let current_status = ORDER_STATUSES._properties[current.status] || {id: current.status};
            if (!current_status.edit){
                throw new Error('Không thể sửa ở trạng thái này');
            }
        }
        let _client = await this.pool.connect();
        try {
            await _client.query('BEGIN');
            opts._client = _client;
            
            args.total = 0;
            for(let line of args.lines){
                //take server price.
                //TODO: co nen chan salable hay khong?
                const product = await Product.findById(line.product);
                line.price = product.price;
                args.total += line.price * line.quantity;
            }
            const record = await this._write(args, opts);
            //handle removed lines
            if (args.id){
                const current_lines = await Line.search([['order_id', '=', record.id]]);
                for(let line of current_lines){
                    if (!args.lines.find(l => l.id == line.id)){
                        await Line.remove([['id', '=', line.id]]);
                    }
                }
            }

            for(let line of args.lines){
                line.order_id = record.id;
                await Line.write(line, {_client});
            }
            await _client.query('COMMIT');
            return record;
        } catch (error) {
            await _client.query('ROLLBACK');
            throw error;
        } finally {
            _client.release();
        }
    }

    async search(domains, opts={}){
        if (!this._user_can(auth.MANAGE)){
            //check if current user is a director.
            const RegionUser = this.db.getModel('btc.region.user');
            const ru = await RegionUser.search([['user_id', '=', this.user.id], ['role', '=', REGION_ROLES.PROVINCE_HEAD]]);
            if (ru.length > 0){
                //user nay la quan ly tinh. duoc quyen xem toan bo diem ban cua tinh do.
                if (!opts.joins){
                    opts.joins = [];
                }
                opts.joins.push({to: 'btc.region.user', as: 'ru', by: 'pos', column: 'user_id'});
                domains.unshift(['ru.region', 'IN', ru.map(r => r.region)]);
            }else{
                domains.unshift(['pos', '=', this.user.id]);
            }
        }
        const records = await this._search(domains, opts);
        for(let record of records){
            record._status = ORDER_STATUSES._properties[record.status] || {text: record.status};
        }
        return records;
    }

    async read(domains, opts){
        const records = await this.search(domains, opts);
        const Line = this.db.getModel('btc.order.line');
        for(let record of records){
            record.lines = await Line.read([['order_id', '=', record.id]], {
                includes: ['product'],
                fields: ['*', 'product.code', 'product.name']
            });
            record.next_status = FLOW.filter(f => f.from == record.status).map(f => ORDER_STATUSES._properties[f.to]);
        }
        return records;
    }
}

module.exports = BtcOrder;
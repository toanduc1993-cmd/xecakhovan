const core = require('template-core');
const {DATATYPES, Model} = core.models;
const utils = core.utils;
const {registerSubqueryTarget} = require('template-core/db/utils');
const auth = require('../auth');
const required = true;

// Cho phép IN_SUBQUERY xuống các bảng phân quyền dùng trong _search() bên dưới.
registerSubqueryTarget('pu_order', 'id');
registerSubqueryTarget('supplier_user', 'supplier');
registerSubqueryTarget('wh_storer_user', 'storer');

const status = {
    UNPAID: 10,
    PAID: 20,
    CANCELED: 90,
    _properties: {
        10: { text: 'Chưa thanh toán', update: true},
        20: { text: 'Đã thanh toán', update: true},
        90: { text: 'Hủy'},
    }
}
const status_flow = [
    {from: status.UNPAID, to: status.PAID, perm: auth.LIA_PAID},
    {from: status.UNPAID, to: status.CANCELED, perm: auth.LIA_CANCEL},
    {from: status.PAID, to: status.CANCELED, perm: auth.LIA_CANCEL},
]

class PurchaseLiability extends Model {
    constructor(db){
        super("pu_liability", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            code: {datatype: DATATYPES.SHORT_STRING, required, label: "Mã"},
            amount: {datatype: DATATYPES.FLOAT, required, label: "Giá trị"},
            paid_amount: {datatype: DATATYPES.FLOAT, required, label: "Đã trả", default: 0},
            status: {datatype: DATATYPES.SMALLINT, required, label: "Trạng thái"},
            notes: {datatype: DATATYPES.TEXT, label: "Ghi chú"},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày chứng từ"},
            purchase_order: {datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: {model: 'pu.order', ondelete: "CASCADE", label: 'code'}},
            inventory: {datatype: DATATYPES.INTEGER, required, label: 'Phiếu xuất/nhập', relationship: {model: 'wh.inventory', ondelete: "CASCADE", label: 'code'}},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
        }, db);
    }

    permissions(){
        return {
            read: auth.LIA_VIEW,
            write: auth.LIA_UPDATE
        }
    }

    statuses(){
        return Object.keys(status._properties).map(s => {
            return {
                id: s, text: status._properties[s].text
            }
        })
    }
    
    async count_created(order){
        let sql = `SELECT line.id, COALESCE(SUM(lia.quantity), 0) as quantity, line.quantity as qty_max
        FROM pu_order_line line
        LEFT JOIN pu_liability_line lia ON line.id = lia.order_line_id
        WHERE line.order_id=$1
        GROUP BY line.id`;
        let rs = await this.pool.query({
            text: sql,
            values: [order]
        })
        return rs.rows;
    }

    _calc_cost(lines){
        let c = lines.reduce((prev, cur) => {
            cur.vat = utils.round(cur.vat, 2);
            if (cur.discount_rate > 0){
                cur.discount = utils.round(cur.discount_rate * cur.price / 100, 2);
            }
            return prev + (cur.price - cur.discount) * cur.quantity * (1 + cur.vat / 100);
        }, 0);
        return utils.round(c, 2);
    }

    /**
     * Increase collected amount, update status if needed.
     * @param {*} client 
     * @param {*} id 
     * @param {*} amount 
     * @returns 
     */
    async _increase_payment(client, id, amount){
        amount = utils.round(amount, 2);
        let rs = await client.query({
            text: `UPDATE ${this.tableName} SET paid_amount=paid_amount+$2 WHERE id=$1 RETURNING paid_amount, amount`,
            values: [id, amount]
        })
        let row = rs.rows[0];
        if (row){
            if (row.paid_amount > row.amount){
                throw new Error('Không thể thanh toán nhiều hơn số còn nợ');
            }else if (row.paid_amount == row.amount){
                await this._write({id, status: status.PAID}, {_client: client});
            }
            if (row.paid_amount < 0){
                throw new Error('Số đã trả nhỏ hơn 0');
            }
            if (amount < 0 && row.paid_amount < row.amount){
                await this._write({id, status: status.UNPAID}, {_client: client});
            }
        }
        return row;
    }

    async write(data, options){
        const Line = this.db.getModel('pu.liability.line', this.context);
        const Sequence = this.db.getModel('res.sequence', this.context);
        const StorerUser = this.db.getModel('wh.storer.user', this.context);

        let lines = data.lines.filter(l => l.quantity > 0);
        let current_lines = [];
        
        if (data.id){
            let order = await this.findById(data.id);
            let _status = status._properties[order.status];
            if (_status.update !== true){
                throw new Error('Không được cập nhật ở trạng thái ' + _status.text);
            }
            current_lines = await Line.search([['liability', '=', data.id]], {});
            delete data.code;
            delete data.status;
        }else{
            data.code = await Sequence.gen('sale.liability', data);
            data.paid_amount = 0;
            data.amount = 0;
            data.status = status.UNPAID;
        }
        //
        if (!(await StorerUser.has_access(data.owner))){
            throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
        }
        //before discount
        data.amount = this._calc_cost(lines);

        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        let should_removed = new Set(current_lines.map(l => l.id).filter(l => {
            return !unchanged_ids.includes(l);
        }));
        should_removed = Array.from(should_removed);
        let new_lines = lines.filter(l => l.quantity > 0);
        
        if (options && options._client){
            let lines_changed = false;
            let _client = options._client;
            let order = await super.write(data, {_client});
            for(let line of should_removed){
                await Line.remove([['id', '=', line]], {_client});
            }
            for(let line of new_lines){
                line.liability = order.id;
                line.owner = data.owner;
                let rs = await Line.write(line, {_client});
                if (rs.meta.row_count > 0){
                    lines_changed = true;
                }
            }
            if (order.meta.row_count > 0 || lines_changed){
                //username, action, category, info, objectid
                this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo phiếu', 'pu.liability', data, order.id);
            }
            return order;
        }else{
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
                    line.liability = order.id;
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
                    this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo phiếu', 'pu.liability', data, order.id);
                }
                return order;
            }catch(e){
                await _client.query("ROLLBACK");
                throw e;
            } finally {
                _client.release();
            }
        }
    }
    async _search(domains, opts={}, extra){
        let _domains = core.utils.cloneDomains(domains);
        if (!opts.joins){ opts.joins = []; }
        //Semi-join (IN_SUBQUERY) thay cho LEFT JOIN — xem chú thích ở pu.order._search:
        //join phân quyền nhân dòng khi user bị gán trùng chủ hàng, làm findById ném
        //"Cannot find pu.liability with id N" ở luồng nhập kho / thanh toán đơn mua.
        const ProductSupplier = this.db.getModel('product.supplier');
        if (!ProductSupplier.can_user_view_all(this.user)){
            _domains.push(['purchase_order', 'IN_SUBQUERY', {
                table: 'pu_order', column: 'id',
                filter: [['supplier', 'IN_SUBQUERY', {
                    table: 'supplier_user', column: 'supplier',
                    filter: [['user_id', '=', this.user.id]]
                }]]
            }]);
        }
        const Storer = this.db.getModel('wh.storer');
        if (!Storer.can_user_view_all(this.user)){
            _domains.push(['owner', 'IN_SUBQUERY', {
                table: 'wh_storer_user', column: 'storer',
                filter: [['party', '=', this.user.party_id]]
            }]);
        }
        return super._search(_domains, opts, extra);
    }
    async search(domains, opts={}){
        let rs = await super.search(domains, opts);
        for(let r of rs){
            r._status = status._properties[r.status] || {};
        }
        return rs;
    }

    async search_effective(domains, opts){
        if (!domains){
            domains = [];
        }
        domains.push(['status', '<>', status.CANCELED]);
        return this.search(domains, opts);
    }
}

module.exports = PurchaseLiability;
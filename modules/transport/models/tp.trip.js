const Model = require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
const moment = require('moment');

class TpTrip extends Model {
    constructor(db) {
        super("tp_trip", {
            id: { pk: true, datatype: "serial", label: 'ID' },
            vehicle: { datatype: DATATYPES.INTEGER, required: true, relationship: { model: 'tp.vehicle' }, label: 'Xe' },
            driver: { datatype: DATATYPES.INTEGER, required: true, relationship: { model: 'tp.driver' }, label: 'Lái xe' },
            assistant: { datatype: DATATYPES.INTEGER, relationship: { model: 'res.party' }, label: 'Phụ xe' },
            planned_date: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày xuất phát' },
            planned_time: { datatype: DATATYPES.STRING, label: 'Thời gian' },
            status: { datatype: DATATYPES.SMALLINT, label: 'Trạng thái', required: true },
            notes: { datatype: DATATYPES.STRING, label: 'Ghi chú' },
            weight: {datatype: DATATYPES.FLOAT, label: 'Trọng lượng', default: 0},
        }, db);

        this.statuses = {
            DRAFT: { id: 1, text: 'Mới' },
            ON_ROAD: { id: 20, text: 'Đang đi' },
            COMPLETED: { id: 80, text: 'Hoàn thành' },
            CANCELED: { id: 99, text: 'Hủy' },
        }
        this.fields.status.options = Object.values(this.statuses);
    }

    lines(){
        return this.db.getModel('tp.trip.line');
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.TRIP.id,
            delete: auth.TRIP.id,
            pick: auth.TRIP_PICK.id,
            deliver: auth.TRIP_DROP.id,
            delivery_failed: auth.TRIP_DROP.id,
            reappoint: auth.TRIP_DROP.id,
            complete: auth.TRIP_COMPLETE.id,
        }
    }

    async _update_status(id, pre, target) {
        let order = await this.findById(id);
        //this status checking is not 100% guaranted
        if ((Array.isArray(pre) && pre.includes(order.status)) ||
            order.status == pre) {
            let _client = await this.pool.connect();
            try {
                await _client.query("BEGIN");
                let rs = await super.write({
                    id,
                    status: target
                }, { _client });
                await _client.query("COMMIT");
                _client.emit('committed');
                await this.db.log(this.user.username, 'Cập nhật trạng thái chuyến', 'tp.trip.update', { id, from: order.status, to: target }, id);
                return rs;
            } catch (e) {
                await _client.query("ROLLBACK");
                throw e;
            } finally {
                _client.release();
            }
        } else {
            throw new Error("Không thể thay đổi trạng thái.")
        }
    }

    async complete(id) {
        //all order must be delivered
        const Line = this.db.getModel('tp.trip.line');
        let pending = await Line.count([['trip', '=', id], ['status', '<', 30]]);
        if (pending > 0){
            throw new Error('Chuyến có đơn chưa hoàn thành');
        }

        return this._update_status(id, [
            this.statuses.ON_ROAD.id,
            this.statuses.DRAFT.id], this.statuses.COMPLETED.id);
    }

    async pick(id) {
        let line = await this.lines().findById(id);
        if (line.status != this.lines().statuses.DRAFT.id) {
            throw new Error("Trạng thái không được phép thực hiện");
        }
        const Order = this.db.getModel("tp.order", this.context);
        const History = this.db.getModel('tp.order.history');
        let trip;
        if (!this._user_can(auth.TRIP_VIEW_ALL.id)){
            trip = await this.findById(line.trip);
            if (trip.driver != this.user.party_id && trip.assistant != this.user.party_id){
                throw new Error('Bạn không phải là lái hoặc phụ xe');
            }
        }
        //make sure all line are issued
        const TpOrderLine = this.db.getModel('tp.order.line');
        const Setting = this.db.getModel('res.setting');
        let check_inventory = await Setting.readBool('transport.force_pick_inventory_shipped');
        if (check_inventory){
            //2 = da xuat kho
            //khong kiem tra doi voi don nhap kho.
            let unissued = await TpOrderLine.count([
                    ['tporder', '=', line.tporder], ['inv.operation', '<>', 1], ['l.status', 'IN', [1,9,11]]], {
                joins: [
                    {to: 'tp.order.wh', by: 'id', column: 'torder_line', as: 'wh'},
                    {to: 'wh.inventory.line', by: 'wh.inventory_line', column: 'id', as: 'l'},
                    {to: 'wh.inventory', by: 'l.inventory', column: 'id', as: 'inv'},
                ]
            });
            if (unissued > 0){
                throw new Error('Hàng chưa xuất kho');
            }
        }

        let _client = await this.pool.connect();
        try {
            _client.query("BEGIN");
            //
            line.status = this.lines().statuses.PICKED.id;
            await this.lines().write(line, { _client });
            let order = await Order.findById(line.tporder);
            if (order.status == Order.statuses.READY.id) {
                if (!trip){
                    trip = await this.findById(line.trip);
                }
                //get assistant name and mobile
                let opts = {_client}
                try {
                    const Party = this.db.getModel('res.party');
                    opts.shipper =  await Party.findById(trip.assistant);    
                } catch (error) {
                }
                await Order._update_status_forced(line.tporder, Order.statuses.PICKED.id, opts);
            }
            //set history
            await History.write({
                tporder: order.id,
                category: 'pick',
                action: 'Đã lấy hàng',
                who: this.user.username,
                info: { trip: line.trip }
            }, { _client });

            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Cập nhật trạng thái: lấy hàng', 'tp.trip.update', { tporder: order.code, trip: line.trip }, id);
            return {
                line,
                order
            };
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async _attachDeliveryPhotos(orderId, urls, label, opts) {
        if (!Array.isArray(urls) || urls.length === 0) return;
        const Notes = this.db.getModel('res.notes', this.context);
        const body = urls.map(u => `![](${u})`).join('\n\n');
        const content = `**${label}:**\n\n${body}`;
        await Notes.write({
            oid: 'tp.order:' + orderId,
            content,
        }, opts);
    }

    async deliver(id, address, opts = {}) {
        let line = await this.lines().findById(id);
        if (line.status != this.lines().statuses.PICKED.id) {
            throw new Error("Trạng thái không được phép thực hiện");
        }
        const Order = this.db.getModel("tp.order", this.context);
        const History = this.db.getModel('tp.order.history');
        if (!this._user_can(auth.TRIP_VIEW_ALL.id)){
            let trip = await this.findById(line.trip);
            if (trip.driver != this.user.party_id && trip.assistant != this.user.party_id){
                throw new Error('Bạn không phải là lái hoặc phụ xe');
            }
        }
        let _client = await this.pool.connect();
        try {
            _client.query("BEGIN");
            //
            line.status = this.lines().statuses.DELIVERED.id;
            line.delivered_time = new Date();
            await this.lines().write(line, { _client });
            //update status of order if it the final destination.
            let order = await Order.findById(line.tporder);
            if (order.drop_point == address || address === undefined) {
                await Order._update_status_forced(line.tporder, Order.statuses.DELIVERED.id, { _client });
            }
            await History.write({
                tporder: order.id,
                category: 'drop',
                action: 'Đã giao hàng',
                who: this.user.username,
                info: { trip: line.trip }
            }, { _client });

            await this._attachDeliveryPhotos(order.id, opts.images, 'Ảnh giao hàng', { _client });

            //tu dong chuyen trang thai
            let c = await this.lines().count([['trip', '=', line.trip],
                '|', ['status', '=', this.lines().statuses.DRAFT.id],
            ['status', '=', this.lines().statuses.PICKED.id]], { _client });
            if (c == 0) {
                await super.write({ id: line.trip, status: this.statuses.COMPLETED.id })
            }

            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Cập nhật trạng thái: đã giao', 'tp.trip.update', { trip: line.trip, tporder: order.code }, id);
            return {
                line,
                order
            };
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async delivery_failed(id, address, opts={}) {
        let line = await this.lines().findById(id);
        if (line.status != this.lines().statuses.PICKED.id) {
            throw new Error("Trạng thái không được phép thực hiện");
        }
        const Order = this.db.getModel("tp.order", this.context);
        const History = this.db.getModel('tp.order.history');
        if (!this._user_can(auth.TRIP_VIEW_ALL.id)){
            let trip = await this.findById(line.trip);
            if (trip.driver != this.user.party_id && trip.assistant != this.user.party_id){
                throw new Error('Bạn không phải là lái hoặc phụ xe');
            }
        }
        let _client = await this.pool.connect();
        try {
            _client.query("BEGIN");
            //
            line.status = this.lines().statuses.DELIVERY_FAILED.id;
            await this.lines().write(line, { _client });
            //update status of order if it the final destination.
            let order = await Order.findById(line.tporder);
            if (order.drop_point == address || address === undefined) {
                await Order._update_status_forced(line.tporder, Order.statuses.DELIVERY_FAILED.id, { _client });
            }
            await History.write({
                tporder: order.id,
                category: 'delivery_failed',
                action: 'Giao không thành công',
                who: this.user.username,
                info: { trip: line.trip, notes: opts.notes }
            }, { _client });

            await this._attachDeliveryPhotos(order.id, opts.images, 'Ảnh giao không thành công', { _client });

            //tu dong chuyen trang thai
            let c = await this.lines().count([['trip', '=', line.trip],
                '|', ['status', '=', this.lines().statuses.DRAFT.id],
            ['status', '=', this.lines().statuses.PICKED.id]], { _client });
            if (c == 0) {
                await super.write({ id: line.trip, status: this.statuses.COMPLETED.id })
            }

            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Cập nhật trạng thái: giao không thành công', 'tp.trip.update', { trip: line.trip, tporder: order.code }, id);
            return {
                line,
                order
            };
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async reappoint(id, data) {
        let line = await this.lines().findById(id);
        if (line.status != this.lines().statuses.PICKED.id) {
            throw new Error("Trạng thái không được phép thực hiện");
        }
        const Order = this.db.getModel("tp.order", this.context);
        const History = this.db.getModel('tp.order.history');
        if (!this._user_can(auth.TRIP_VIEW_ALL.id)){
            let trip = await this.findById(line.trip);
            if (trip.driver != this.user.party_id && trip.assistant != this.user.party_id){
                throw new Error('Bạn không phải là lái hoặc phụ xe');
            }
        }
        let _client = await this.pool.connect();
        try {
            _client.query("BEGIN");
            //
            line.status = this.lines().statuses.REAPPOINTED.id;
            await this.lines().write(line, { _client });
            //update status of order if it the final destination.
            let order = await Order.findById(line.tporder);
            //set status back to ready
            //set date and time for this order
            await Order._write({
                id: line.tporder,
                status: Order.statuses.READY.id,
                planned_date: data.date,
                planned_time: data.time,
                notes: [order.notes, data.notes].filter(n => !!n).join('\n'),
            }, { _client })
            await History.write({
                tporder: order.id,
                category: 'reappoint',
                action: `Hẹn giao lại vào ${data.time} ngày ${moment(data.date).format('DD/MM/YYYY')}`,
                who: this.user.username,
                info: data
            }, { _client });
            await _client.query("COMMIT");
            _client.emit('committed');
            return {};
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async search(domains, opts) {
        if (!this._user_can(auth.TRIP_VIEW_ALL)){
            domains = ['|',['driver', '=', this.user.party_id],['assistant', '=', this.user.party_id]].concat(domains);
        }
        let results = [];
        if (opts && opts.mode == 'detail') {
            results = await this.read(domains, opts);
        } else {
            results = await super.search(domains, opts);
        };
        let status_map = {};
        Object.values(this.statuses).map(s => {
            status_map[s.id] = s;
        })
        for (let r of results) {
            r.status_text = status_map[r.status] ? status_map[r.status].text : '-';
        }
        return results;
    }

    async write(data, options) {
        let lines = data.lines;
        //TODO: save history
        let current_lines = [];
        if (data.id) {
            //TODO: check trang thai.
            let inv = await this.findById(data.id);
            if (inv.status != this.statuses.DRAFT.id) {
                throw new Error('Không thể cập nhật ở trạng thái này');
            }
            current_lines = await this.lines().search([['trip', '=', data.id]]);
            delete data.code;
            delete data.status;
        } else {
            data.status = this.statuses.DRAFT.id;
        }
        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        //chi co the xoa don chua lay.
        let should_removed = current_lines.filter(l => {
            return l.status == 1 && !unchanged_ids.includes(l.id);
        });
        //re-use line id. be carefull when map line with order.
        let new_lines = lines.map(l => {
            if (!l.id && should_removed.length > 0) {
                let line = should_removed.pop();
                l.id = line.id;
            }
            return l;
        });
        const OrderLine = this.db.getModel('tp.order.line');
        data.weight = 0;
        for (let line of new_lines) {
            let cond = [['tporder', '=', line.tporder], ['status', '=', this.lines().statuses.DRAFT.id]];
            if (line.id) {
                cond.push(['id', '<>', line.id]);
            }
            let exist = await this.lines().count(cond);
            if (exist > 0) {
                throw new Error(`Vận đơn ${line.order.code} đã được thêm vào chuyến khác`);
            }
            //tinh toán trọng lượng.
            let w = await OrderLine._search([['tporder', '=', line.tporder]], {orderBy: []}, {select: "SUM(weight) as weight"});
            line.weight = w[0].weight;
            data.weight += line.weight;
        }

        const OrderHistory = this.db.getModel('tp.order.history');

        let _client = await this.pool.connect();
        try {
            //start transaction
            await _client.query("BEGIN");
            let rs = await super.write(data, { _client });
            let line_changes = false;
            for (let line of should_removed) {
                await this.lines().remove([['id', '=', line.id]], { _client });
                line_changes = true;
                await OrderHistory.write({
                    tporder: line.tporder,
                    category: 'remove-from-trip',
                    action: 'Bỏ khỏi chuyến: ' + rs.id,
                    who: this.user.username,
                    info: {}
                })
            }
            for (let line of new_lines) {
                line.trip = rs.id;
                let lr = await this.lines().write(line, { _client });
                if (lr.meta.row_count > 0) {
                    line_changes = true;
                    let current_line = current_lines.find(l => l.id == line.id);
                    if (!current_line || current_line.tporder != line.tporder){
                        await OrderHistory.write({
                            tporder: line.tporder,
                            category: 'add-from-trip',
                            action: 'Thêm vào chuyến: ' + rs.id,
                            who: this.user.username,
                            info: {}
                        })
                    }
                }
            }
            await _client.query("COMMIT");
            _client.emit('committed');

            //the order itself does not changes but its' lines
            if (rs.meta.row_count == 0 && line_changes){
                this._publish_change({id: rs.id, meta: { is_update: true, row_count: 1, changed: ['lines']}});
            }

            return rs;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async read(domains, options={}) {
        try {
            let records = await super.search(domains, options);
            const Order = this.db.getModel('tp.order');
            for (let i = 0; i < records.length; i++) {
                let record = records[i];
                let items = await this.lines().search([['trip', '=', record.id]]);
                record.lines = items;
                for (let line of items) {
                    line.order = (await Order.read([['id', '=', line.tporder]], {
                        includes: ['pickup', 'drop_point', 'owner'],
                        fields: ['tp_order.*', 'pickup.line1', 'pickup.province', 'pickup.district', 'pickup.ward'
                            , 'drop_point.line1', 'drop_point.province', 'drop_point.district', 'drop_point.ward',
                            'owner.name',
                        ]
                    }))[0];
                }
                //combined mode
                if (options.combine){
                    let products = {};
                    for(let line of record.lines){
                        for(let oline of line.order.lines){
                            if (products[oline.product]){
                                products[oline.product].quantity += oline.quantity;
                                products[oline.product].weight += oline.weight;
                            }else{
                                products[oline.product] = {
                                    quantity: oline.quantity,
                                    weight: oline.weight,
                                    product: oline.product,
                                    product_code: oline.product_code,
                                    orders: '',
                                    _orders: []
                                }
                            }
                            products[oline.product]._orders.push(line.order.code);
                            products[oline.product].orders = products[oline.product]._orders.join(", ");
                        }
                    }
                    record.combined_lines = Object.values(products);
                }
            }
            return records;
        } catch (error) {
            throw error;
        }
    }
}

module.exports = TpTrip;
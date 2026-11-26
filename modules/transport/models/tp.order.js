const {Model, DATATYPES} = require('template-core').models;
const {moneyToText, round} = require('template-core').utils;
const moment = require('moment');
const auth = require('../auth');

class TpOrder extends Model {
    constructor(db){
        super("tp_order", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            code: {datatype: DATATYPES.SHORT_STRING, required: true, unique: true, label: 'Mã'},
            pickup: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.address'}, required: true, label: 'Địa chỉ lấy hàng'},
            drop_point: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.address'}, required: true, label: 'Địa chỉ giao hàng'},
            reference: {datatype: DATATYPES.SHORT_STRING, label: 'Tham chiếu'},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày thực hiện'},
            completed_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày hoàn thành'},
            planned_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày dự kiến'},
            planned_time: {datatype: DATATYPES.STRING, label: 'Thời gian dự kiến'},
            status: {datatype: DATATYPES.INTEGER, required: true, label: 'Trạng thái'},
            notes: {datatype: DATATYPES.STRING_LONG, label: 'Ghi chú'},
            is_express: {datatype: DATATYPES.BOOLEAN, label: 'Giao gấp', required: false, default: false},
            is_cod: {datatype: DATATYPES.BOOLEAN, label: 'COD', required: true, default: false},
            cod_amount: {datatype: DATATYPES.INTEGER, label: 'Thu hộ', default: 0},
            cod_collected: {datatype: DATATYPES.INTEGER, label: 'Đã thu', default: 0},
            deliver_time: {datatype: DATATYPES.STRING, label: 'Thời gian giao'},
            receiver_name: {datatype: DATATYPES.STRING, label: 'Tên người nhận', required: true},
            receiver_phone: {datatype: DATATYPES.SHORT_STRING, label: 'SĐT người nhận', required: true},
            owner: {datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            product_value: {datatype: DATATYPES.FLOAT, label: "Giá trị hàng hóa", default: 0},
            carrier: {datatype: DATATYPES.INTEGER, label:'Đơn vị vận chuyển', relationship: {model: 'tp.carrier'}},
            carrier_info: {datatype: DATATYPES.JSONB, label: 'Thông tin vận chuyển'},
            customer: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.customer'}, label: 'Khách hàng'},
        }, db)

        //update completed date from history
        //update tp_order set completed_date = sub.created_at FROM (select created_at, tporder FROM tp_order_history where action='Xác nhận: Hoàn thành') as sub where tp_order.status = 80 and tp_order.completed_date is null and tp_order.id = sub.tporder;
        //Update thời gian giao hàng từ lịch sử
        //update tp_order set deliver_time = sub.created_at FROM (select created_at, tporder FROM tp_order_history where action='Đã giao hàng') as sub where tp_order.status IN (35, 80) and tp_order.deliver_time is null and tp_order.id = sub.tporder;
        this.statuses = {
            DRAFT: {id: 1, text: "Mới", change_carrier: true},
            READY: {id: 20, text: "Sẵn sàng", change_carrier: true},
            PICKED: {id: 30, text: "Đang vận chuyển"},
            DELIVERED: {id: 35, text: "Đã giao"},
            DELIVERY_FAILED: {id: 36, text: "Giao không thành công"},
            COMPLETED: {id: 80, text: "Hoàn thành"},
            CANCELLED: {id: 99, text: "Hủy"},
        };
        this.fields.status.options = Object.values(this.statuses);
        this.sequence = db.getModel("res.sequence");
    }

    lines(){
        return this.db.getModel("tp.order.line");
    }

    status(id){
        return Object.values(this.statuses).find(s => s.id == id) || {text: id};
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            fetch: auth.VIEW.id,
            delete: auth.DELETE.id,
            write: auth.CREATE_ORDER.id,
            ready: auth.STATUS_READY.id,
            pick: auth.STATUS_READY.id,
            delivery_failed: auth.STATUS_READY.id,
            complete: auth.STATUS_COMPLETED.id,
            cancel: auth.STATUS_CANCEL.id,
            reset_status: auth.MANAGE.id,
            status_list: true,
            update_carrier_info: auth.UPDATE_ORDER_CARRIER,
            arrange_by_route: auth.VIEW.id,
        }
    }

    /**
     * Phân các vận đơn vào các tuyến giao hàng dựa trên VÙNG ĐỊA CHỈ (tp.route.area).
     * - Lấy province_id/ward_id từ drop_point của vận đơn
     * - Match tp_route_area: ưu tiên khớp ward, fallback lên province (ward_id NULL)
     * - 0 tuyến khớp -> waiting
     * - 1 tuyến khớp -> gán tuyến đó
     * - >=2 tuyến khớp -> conflict=true, gán tạm tuyến đầu, kèm conflict_routes để UI cho user chọn
     * @param {number[]} ids danh sách id vận đơn cần sắp xếp
     */
    async arrange_by_route(ids){
        if (!Array.isArray(ids) || ids.length === 0){
            return {routes: [], waiting: []};
        }
        const Route = this.db.getModel('tp.route');
        const RouteArea = this.db.getModel('tp.route.area');
        const Address = this.db.getModel('res.address');
        const OrderLine = this.db.getModel('tp.order.line');
        const TripLine = this.db.getModel('tp.trip.line');

        const orders = await this.read([['id', 'IN', ids]]);

        // Nạp toàn bộ area đang active -> index theo (province_id, ward_id)
        const areas = await RouteArea.search([['active', '=', true]]);
        const areaByWard = {};    // key: `${province_id}:${ward_id}` -> Set(route_id)
        const areaByProvince = {}; // key: province_id -> Set(route_id)
        for(const a of areas){
            if (a.ward_id){
                const k = `${a.province_id}:${a.ward_id}`;
                (areaByWard[k] = areaByWard[k] || new Set()).add(a.route);
            }else{
                (areaByProvince[a.province_id] = areaByProvince[a.province_id] || new Set()).add(a.route);
            }
        }

        const routesMap = {}; // route_id -> {route, total_weight, orders:[]}
        const waiting = [];

        const ensureRoute = async (routeId) => {
            if (routesMap[routeId]) return routesMap[routeId];
            const r = await Route.findById(routeId);
            if (!r) return null;
            routesMap[routeId] = {
                route_id: r.id,
                route_code: r.code,
                route_name: r.name,
                default_vehicle: r.default_vehicle,
                total_weight: 0,
                orders: [],
            };
            return routesMap[routeId];
        };

        const routeSummary = async (routeId) => {
            const r = await Route.findById(routeId);
            return r ? {id: r.id, code: r.code, name: r.name} : null;
        };

        for(let order of orders){
            if (order.status != this.statuses.READY.id && order.status != this.statuses.DRAFT.id){
                continue;
            }
            const inTrip = await TripLine.count([['tporder', '=', order.id]]);
            if (inTrip > 0){
                continue;
            }
            const lines = await OrderLine.search([['tporder', '=', order.id]]);
            const weight = lines.reduce((p, l) => p + (l.weight || 0), 0);

            // Lấy địa chỉ giao hàng (drop_point) — nguồn duy nhất để match tuyến
            let address_raw = '';
            let province_id = null, ward_id = null;
            if (order.drop_point){
                const addr = await Address.findById(order.drop_point);
                if (addr){
                    province_id = addr.province_id;
                    ward_id = addr.ward_id;
                    address_raw = [addr.line1, addr.ward, addr.province].filter(x => x && String(x).trim()).join(', ');
                }
            }

            const card = {
                id: order.id,
                code: order.code,
                sale_order_code: order.sale_order_code || '',
                weight,
                receiver_name: order.receiver_name,
                receiver_phone: order.receiver_phone,
                drop_point_address: address_raw,
                planned_date: order.planned_date,
                planned_time: order.planned_time,
                conflict: false,
                conflict_routes: [],
            };

            if (!province_id){
                waiting.push(card);
                continue;
            }

            // Match: ưu tiên ward, fallback lên province
            let matched = new Set();
            if (ward_id){
                const bw = areaByWard[`${province_id}:${ward_id}`];
                if (bw) bw.forEach(id => matched.add(id));
            }
            if (matched.size === 0){
                const bp = areaByProvince[province_id];
                if (bp) bp.forEach(id => matched.add(id));
            }

            if (matched.size === 0){
                waiting.push(card);
                continue;
            }

            const matchedIds = Array.from(matched);
            const primaryId = matchedIds[0];
            const target = await ensureRoute(primaryId);
            if (!target){
                waiting.push(card);
                continue;
            }

            if (matchedIds.length > 1){
                card.conflict = true;
                const summaries = [];
                for(const rid of matchedIds){
                    const s = await routeSummary(rid);
                    if (s) summaries.push(s);
                }
                card.conflict_routes = summaries;
                // Đảm bảo mọi tuyến conflict đều có mặt trong output (kể cả khi rỗng)
                for(const rid of matchedIds){
                    await ensureRoute(rid);
                }
            }

            target.orders.push(card);
            target.total_weight += weight;
        }

        return {
            routes: Object.values(routesMap),
            waiting,
        };
    }

    status_list(){
        return Object.values(this.statuses);
    }

    async init(){
        await super.init();
    }
    async sync(){
        await super.sync();
    }

    async _update_liability_delivery_time(id, time, options){
        const TPOrderWh = this.db.getModel('tp.order.wh');
        let inventories = await TPOrderWh.search([
            ['tl.tporder', '=', id]
        ], {
            fields: ['il.inventory'],
            distrinct: true,
            joins: [
                {to: 'tp.order.line', by: 'torder_line', column: 'id', as: 'tl'},
                {to: 'wh.inventory.line', by: 'inventory_line', column: 'id', as: 'il'}
            ]
        });
        // Module sale có thể không được nạp (vd bản clone XECA Kho vận) -> không có công nợ để cập nhật.
        if (!this.db.hasModel('sale.liability')) return;
        const Lia = this.db.getModel('sale.liability');
        for(let id of inventories){
            let lia = await Lia.search([['inventory', '=', id.il_inventory]]);
            for(let l of lia){
                await Lia._write({id: l.id, first_deliver_time: time}, options);
            }
        }
    }

    async _update_status_forced(id, target, options){
        let _update = {
            id,
            status: target
        }
        if (target == this.statuses.DELIVERED.id){
            _update.deliver_time = new Date();
            await this._update_liability_delivery_time(id, _update.deliver_time, options);
        }else if (target == this.statuses.COMPLETED.id){
            _update.completed_date = new Date();
        }
        if (options.shipper){
            const order = await this.findById(id);
            _update.carrier_info = Object.assign({}, order.carrier_info, {
                shipper_name: options.shipper.name,
                shipper_mobile: options.shipper.mobile,
            });
        }
        return super.write(_update, options);
    }
    async _update_status(id, pre, target, info){
        let order = await this.findById(id);
        //Jira LILOG-125
        if (target == this.statuses.READY.id && !order.carrier){
            this.log.info({id, pre, target}, "Chuyen trang thai ma chua chon don vi van chuyen");
            throw new Error('Chưa chọn đơn vị vận chuyển');
        }
        //this status checking is not 100% guaranted
        if ((Array.isArray(pre) && pre.includes(order.status)) ||
            order.status == pre) {
            let _client = await this.pool.connect();
            try{
                await _client.query("BEGIN");
                let _update = {
                    id,
                    status: target
                }
                if (target == this.statuses.DELIVERED.id){
                    _update.deliver_time = new Date();
                    await this._update_liability_delivery_time(id, _update.deliver_time, {_client});
                }else if (target == this.statuses.COMPLETED.id){
                    _update.completed_date = new Date();
                }

                let rs = await super.write(_update, {_client});
                const History = this.db.getModel('tp.order.history');
                let status = this.status(target);
                await History.write({
                    tporder: id,
                    category: 'update-status',
                    action: 'Xác nhận: ' + status.text,
                    who: this.user.username,
                    info: info || {}
                }, {_client});

                if (target == this.statuses.READY.id){
                    const TpOrderWh = this.db.getModel('tp.order.wh');
                    const InvLine = this.db.getModel('wh.inventory.line');
                    const OrderLine = this.db.getModel('tp.order.line');
                    //bat buoc phai nhap sp.
                    let line_count = await OrderLine.count([['tporder', '=', id]]);
                    if (line_count == 0){
                        throw new Error('Vận đơn phải có ít nhất một sản phẩm');
                    }
                    let lines = await TpOrderWh.search([['torder_line.tporder', '=', id]], {
                        includes: ['torder_line'],
                        fields: ['inventory_line', 'tp_order_wh.quantity', 'torder_line.quantity']
                    }, {_client});
                    if (lines.length > 0){
                        let inventories = new Set();
                        const Inventory = this.db.getModel('wh.inventory', {user: this.user});
                        const Unit = this.db.getModel('res.unit');
                        let firstline = await InvLine.findById(lines[0].inventory_line, {_client});
                        let inv = await Inventory.findById(firstline.inventory);
                        if (inv.operation == Inventory.operations.SHIP.id){
                            for(let line of lines){
                                //update status
                                let invline = await InvLine.findById(line.inventory_line, {_client});
                                let unit = await Unit.findById(invline.unit);
                                //lam tron tranh loi.
                                //19.3.2022 Dùng số lượng ở vận đơn thay vì số lượng ở bảng map
                                //lỗi xảy ra khi có thu hổi yêu cầu xk
                                //khi thu hồi thì chưa điều chỉnh ở bảng map. có thể k cần điều chỉnh.
                                //số lượng ở vận đơn không phải số lượng cơ bản.
                                line.quantity = round(line.torder_line_quantity, 2);
                                if (invline.status == InvLine.statuses.NEW.id){
                                    inventories.add(invline.inventory);
                                    if (invline.quantity == line.quantity){
                                        await InvLine.write({id: invline.id, status: InvLine.statuses.SHIPPABLE.id}, {_client});
                                    }else if (invline.quantity > line.quantity){
                                        //split line
                                        let qty_base = Unit.to_base_quantity(unit, line.quantity);
                                        let qty_new = invline.quantity - line.quantity;
                                        let qty_new_base = invline.qty_base - qty_base ;
                                        invline.quantity = line.quantity;
                                        invline.qty_base = qty_base;
                                        invline.status = InvLine.statuses.SHIPPABLE.id;
                                        await InvLine.write(invline, {_client});
                                        invline.status = InvLine.statuses.NEW.id;
                                        invline.quantity = qty_new;
                                        invline.qty_base = qty_new_base;
                                        delete invline.id;
                                        await InvLine.write(invline, {_client});
                                    }else{
                                        this.log.info({invline, line}, 'số lượng vận chuyển nhiều hơn sl xuất kho');
                                        throw new Error('Số lượng vận chuyển lớn hơn số dự kiến xuất kho');
                                    }
                                }
                            }
        
                            for(let id of inventories){
                                let inv = await Inventory.findById(id, {_client});
                                if (inv.status == Inventory.statuses.DRAFT.id){
                                    await Inventory._force_status(id, Inventory.statuses.SHIPPABLE.id, {_client});
                                }
                            }
                        } 
                    }
                }
                await _client.query("COMMIT");
                _client.emit('committed');
                await this.db.log(this.user.username, 'Cập nhật trạng thái vận đơn', 'tp.order.update', {id, from: order.status, to: target}, id);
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
    async ready(id){
        return this._update_status(id, this.statuses.DRAFT.id, this.statuses.READY.id);
    }
    delivery_failed(id){
        return this._update_status(id, this.statuses.PICKED.id, this.statuses.DELIVERY_FAILED.id);
    }
    async pick(id, data){
        await this._update_status(id, this.statuses.READY.id, this.statuses.PICKED.id);
        await this._write({
            id,
            carrier_info: data
        });
        return true;
    }
    async update_carrier_info(id, data){
        await this._write({
            id,
            carrier_info: data
        });
        return true;
    }

    async complete(id, extra){
        let info = {
            unplanned_fee: extra.unplanned_fee,
            notes: extra.notes,
            has_doc: extra.has_doc,
        }
        let res = await this._update_status(id, this.statuses.DELIVERED.id, this.statuses.COMPLETED.id, info);
        if (extra && extra.amount){
            await super.write({
                id,
                cod_collected: parseInt(extra.amount)
            });
        }
        return res;
    }
    async cancel(id){
        return this._update_status(id, this.statuses.DRAFT.id, this.statuses.CANCELLED.id);
    }

    /**
     * Số vận đơn CHƯA HUỶ đang gắn dòng phiếu kho (kiểm trùng khi thêm wh_sources).
     * cancel() không gỡ tp_order_wh (sự kiện huỷ của integ-xeca còn đọc phiếu qua liên kết này), nên đếm cả vận đơn
     * đã huỷ thì dòng phiếu bị khoá vĩnh viễn — không tạo lại được vận đơn từ cùng phiếu (XECA chặng 2, 19/11/2026,
     * SPEC-lilog-btcom-tich-hop §7.7 D-D).
     */
    async _count_active_wh_links(invLineId, _client){
        const rs = await (_client || this.pool).query(
            `SELECT count(*)::int AS n FROM tp_order_wh m
             JOIN tp_order_line tl ON tl.id = m.torder_line JOIN tp_order o ON o.id = tl.tporder
             WHERE m.inventory_line = $1 AND o.status <> $2`, [invLineId, this.statuses.CANCELLED.id]);
        return rs.rows[0].n;
    }
    async reset_status(id){
        return this._update_status(id, [
            this.statuses.READY.id,
            this.statuses.PICKED.id,
        ], this.statuses.DRAFT.id);
    }
    /**
     * Cho phep chinh sua mot so thong tin nhat dinh o tat ca cac trang thai
     * @param {*} org 
     * @param {*} options 
     * @returns 
     */
    async _write_after_draft(org, options){
        let data = {
            id: org.id,
            notes: org.notes,
        }
        if (!data.id){
            throw new Error('Invalid call')
        }
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        if (!(await StorerUser.has_access(org.owner))){
            throw new Error('E002: Bạn không có quyền thực hiện với chủ hàng này');
        }

        let _client = await this.pool.connect();
        try{
            //start transaction
            await _client.query("BEGIN");
            let order = await super.write(data, {_client});
            //write changes to notes
            let changes = '';
            if (order.meta.is_update && order.meta.row_count == 1){
                changes = 'Cập nhật:  \n';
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
                changes += '\n\n';
                let Notes = this.db.getModel('res.notes', {user: this.user});
                await Notes.write({
                    oid: 'tp.order:' + order.id,
                    content: changes,
                }, {
                    _client,
                    url: {name: 'tp-orders-form', params: {id: order.id}}
                });
            }
            await _client.query("COMMIT");
            _client.emit('committed');
            return order;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async update_carrier(id, carrier, opts){
        //should use transaction too
        const order = await this.findById(id);
        let status = this.status(order.status);
        if (status && status.change_carrier){
            await this._write({id, carrier}, opts);
            return true;
        }
        throw new Error('Không thể cập nhật đơn vị vận chuyển');
    }

    async write(data, options){
        let lines = data.lines;
        options = options || {};
        //TODO: save history
        let current_lines = [];
        if (data.id){
            //TODO: check trang thai.
            let inv = await this.findById(data.id);
            if (inv.status != this.statuses.DRAFT.id){
                data.owner = inv.owner;
                return this._write_after_draft(data, options);
            }
            current_lines = await this.lines().search([['tporder', '=', data.id]], {
                joins: [{to: 'tp.order.wh', by: 'id', column: 'torder_line'}],
                fields: ['tp_order_line.*', 'id.inventory_line']
            });
            delete data.code;
            delete data.status;
            //effective_date?
            //can be update if status is draft
            //delete data.source;
            //delete data.destination;
        }else{
            let sequence = await this.sequence.findById('tp.order.seq');
            data.code = await this.sequence.generate(sequence, data);
            data.status = this.statuses.DRAFT.id;
            delete data.effective_date;
        }
        //round
        for(let line of lines){
            line.quantity = round(line.quantity, 2);
            line.price = round(line.price, 2);
        }
        data.product_value = lines.reduce((prev, item) => { return prev + (item.quantity * item.price) }, 0);

        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        if (!(await StorerUser.has_access(data.owner))){
            throw new Error('E002: Bạn không có quyền thực hiện với chủ hàng này');
        }

        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        let should_removed = new Set(current_lines.map(l => l.id).filter(l => {
            return !unchanged_ids.includes(l);
        }));
        should_removed = Array.from(should_removed);
        let new_lines = lines.filter(l => l.quantity > 0);
        const TpOrderWh = this.db.getModel('tp.order.wh');
        const InvLine = this.db.getModel('wh.inventory.line');
        // Module sale có thể không được nạp -> bỏ qua ánh xạ vận đơn ↔ đơn bán.
        const has_sale = this.db.hasModel('sale.tp.order');
        const SOLine = has_sale ? this.db.getModel('sale.order.line') : null;
        const SO_TP_Map = has_sale ? this.db.getModel('sale.tp.order') : null;
        let _client = options._client;
        let should_commit = true;
        if (options._client){
            should_commit = false;
        }else{
            _client = await this.pool.connect();
        }
        let order;
        try{
            //start transaction
            let lines_changes = '';

            let inv_lines = new Set(current_lines.map(l => l.id_inventory_line));
            if (should_commit){
                await _client.query("BEGIN");
            }
            order = await super.write(data, {_client});
            for(let line of should_removed){
                await this.lines().remove([['id', '=', line]], {_client});
            }
            for(let line of new_lines){
                line.tporder = order.id;
                let rs = await this.lines().write(line, {_client});
                if (rs.meta.row_count == 1){
                    if (rs.meta.is_update){
                        lines_changes += 'Cập nhật dòng #' + rs.id + ': ';
                        lines_changes += rs.meta.changed.map(c => this.lines().fields[c].label + ': ' + line[c]).join(', ');
                        lines_changes += '  \n';
                    }else{
                        lines_changes += 'Thêm dòng #' + rs.id + '  \n';
                    }
                }

                if (line.wh_sources){
                    for(let sl of line.wh_sources){
                        //check if it dupplicate
                        let c = await this._count_active_wh_links(sl.id, _client);
                        //TODO: if quantity is less than the quantity of the source line
                        // it is still possible to add.
                        // however, to keep it simple, just check if is exist 
                        if (c > 0){
                            throw new Error(`Dòng "${line.product}" đã được thêm vào vận đơn khác.`)
                        }
                        let invline = await InvLine.findById(sl.id, {_client});
                        let quantity = sl.quantity * invline.qty_base / invline.quantity;
                        await TpOrderWh.write({
                            inventory_line: sl.id,
                            torder_line: rs.id,
                            quantity,
                        }, {_client});
                        inv_lines.add(sl.id);

                        //map to sale order
                        if (has_sale && invline.order_line_id > 0 && options.for_purchase_order !== true){
                            let soline = await SOLine.findById(invline.order_line_id);
                            //avoid dupplicate
                            let exist = await SO_TP_Map.count([['tp_order', '=', order.id], ['sale_order', '=', soline.order_id]], {_client});
                            if (exist < 1){
                                await SO_TP_Map.write({tp_order: order.id, sale_order: soline.order_id}, {_client});
                            }
                        }
                    }    
                }else if (rs && rs.meta.row_count > 0){
                    //if something changed
                    //neu mot dong nay la cong tu nhieu don xuat, khong co cach nao
                    //de cap nhat so luong
                    let ref = await TpOrderWh.search([['torder_line', '=', rs.id]]);
                    if (ref.length == 1){
                        ref = ref[0];
                        let invline = await InvLine.findById(ref.inventory_line);
                        ref.quantity = line.quantity * invline.qty_base / invline.quantity;
                        ref._update = true;
                        await TpOrderWh.write(ref, {_client});
                        inv_lines.add(ref.inventory_line);
                    }
                }
            }

            //write changes to notes
            let changes = '';
            if (order.meta.is_update && order.meta.row_count == 1){
                //nếu có cập nhật carrier thì update ở đơn hàng.
                if (has_sale && order.meta.changed.includes('carrier')){
                    const Map = this.db.getModel('sale.tp.order');
                    let map = await Map.first([['tp_order', '=', order.id]]);
                    if (map){
                        const SaleOrder = this.db.getModel('sale.order');
                        await SaleOrder._write({
                            id: map.sale_order,
                            shipping_carrier: data.carrier
                        }, {_client});
                    }
                }

                changes = 'Cập nhật:  \n';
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
                changes += '\n\n';
            }else if (order.meta.row_count == 1){
                changes = 'Khởi tạo  \n';
            }
            if (should_removed.length > 0){
                changes += 'Xóa dòng: #' + should_removed.join(", #") + '  \n';
            }
            changes += lines_changes;
            if (changes){
                let Notes = this.db.getModel('res.notes', {user: this.user});
                await Notes.write({
                    oid: 'tp.order:' + order.id,
                    content: changes,
                }, {_client, 
                    url: {name: 'tp-orders-form', params: {id: order.id}}
                });
            }
            if (should_commit){
                await _client.query("COMMIT");
                _client.emit('committed');
            }
            
            //TODO: sometime, we can safely skip this, if there is no changes in lines, or quantity
            this._update_inv_status(Array.from(inv_lines));
            return order;
        }catch(e){
            if (should_commit){
                await _client.query("ROLLBACK");
            }
            throw e;
        } finally {
            //if the client is from options, do not release.
            if (should_commit){
                _client.release();
            }
        }
    }

    async _update_inv_status(lines){
        if (!lines || lines.length < 1){
            return;
        }
        const InvLine = this.db.getModel('wh.inventory.line');
        const TpInventory = this.db.getModel('tp.inventory');

        let invlines = await InvLine.search([['id', 'IN', lines]], {_select: 'DISTINCT inventory', orderBy: 'inventory'});
        for(let line of invlines){
            //khong lay dong da bi huy (status = 8)
            let _lines = await InvLine.search([['inventory', '=', line.inventory], ['status', '<>', 8]], {
                fields: ['wh_inventory_line.*', 'id.quantity'],
                joins: [
                    {to: 'tp.order.wh', by: 'id', column: 'inventory_line'}
                ]
            })
            //to change the status to "Transport order created":
            // + all items must be exported
            // + all exported must be in tp order
            if (_lines.find(l => l.status == 1)){
                continue;
            }
            let pending = _lines.reduce((total, line) => {
                if (line.status != 2) {
                    return total;
                }
                let t = total + line.qty_approved - line.id_quantity;
                return t;
            }, 0);
            if (pending <= 0){
                //update status
                await TpInventory.write({id: line.inventory, status: TpInventory.status.TP_CREATED.id});
            }else{
                await TpInventory.write({id: line.inventory, status: TpInventory.status.TP_SEMI_CREATED.id});
            }
        }
    }

    async search(domains, options){
        if (!this._user_can(auth.ALL_STORER)){
            if (!domains){
                domains = [];
            }
            //dung chung config owner voi module warehouse.
            const StorerUser = this.db.getModel('wh.storer.user', this.context);
            let my_storer = await StorerUser.search([['party', '=', this.user.party_id]]);
            domains.push(['owner', 'IN', my_storer.map(s => s.storer)]);
        }
        if (options && options.read){
            return this.read(domains, options);
        }
        let rows = await super.search(domains, options);
        const TripLine = this.db.getModel('tp.trip.line');
        for(let row of rows){
            row.status_text = this.status(row.status).text;
            row.trips = await TripLine.search([['tporder', '=', row.id]]);
        }
        return rows;
    }
    async read(domains, options){
        let records = await super.search(domains, options);
        const TripLine = this.db.getModel('tp.trip.line');
        const Carrier = this.db.getModel('tp.carrier');
        const providers = require('../providers');

        for(let i=0; i<records.length; i++){
            let record = records[i];
            record.status_text = this.status(record.status).text;
            record.trips = await TripLine.search([['tporder', '=', record.id]]);
            let items = await this.lines().search([['tporder', '=', record.id]]);
            record.lines = items;
            record.product_desc = items.map(item => {
                return item.product + ' SL: ' + item.quantity
            }).join('\n');
            record.pickup_address = [record.pickup_line1, record.pickup_ward, record.pickup_district, record.pickup_province].join(', ');
            record.drop_point_address = [record.drop_point_line1, record.drop_point_ward, record.drop_point_district, record.drop_point_province].join(', ');
            record.weight = record.lines.reduce((prev, line) => prev + line.weight, 0);
            //get carrier config
            if (record.carrier && record.carrier > 0){
                const carrier_db = await Carrier.findById(record.carrier);
                const carrier = providers.create(carrier_db);
                record.carrier_config = carrier.config();
                record.carrier_name = carrier_db.name;
            }else{
                record.carrier_config = {};
            }
        }
        if (records.length > 0) {
            try {
                const allIds = records.map(r => r.id);
                const saleRows = await this.pool.query(
                    `SELECT DISTINCT tol.tporder, wi.reference AS sale_order_code
                     FROM tp_order_wh tow
                     JOIN tp_order_line tol ON tow.torder_line = tol.id
                     JOIN wh_inventory_line wil ON tow.inventory_line = wil.id
                     JOIN wh_inventory wi ON wil.inventory = wi.id
                     WHERE tol.tporder = ANY($1::int[])
                       AND wi.reference IS NOT NULL AND wi.reference <> ''`,
                    [allIds]
                );
                const saleCodeMap = {};
                for (const row of saleRows.rows) {
                    if (!saleCodeMap[row.tporder]) saleCodeMap[row.tporder] = [];
                    if (!saleCodeMap[row.tporder].includes(row.sale_order_code)) {
                        saleCodeMap[row.tporder].push(row.sale_order_code);
                    }
                }
                for (const record of records) {
                    record.sale_order_code = (saleCodeMap[record.id] || []).join(', ');
                }
            } catch(e) {
                this.log.error({err: e.message}, 'tp.order.read: failed to fetch sale_order_code');
                for (const record of records) { record.sale_order_code = ''; }
            }
        }
        return records;
    }
    async history(id){
        const History = this.db.getModel('tp.order.history');
        return History.search([['tporder', '=', id]]);
    }
    async fetch(id, options){
        let record = await this.findById(id);
        let items = await this.lines().search([['tporder', '=', record.id]]);
        record.lines = items;
        // record.pickup_address = [record.pickup_line1, record.pickup_ward, record.pickup_district, record.pickup_province].join(', ');
        // record.drop_point_address = [record.drop_point_line1, record.drop_point_ward, record.drop_point_district, record.drop_point_province].join(', ');
        record.history = await this.history(id);
        let hist_drop = record.history.filter(h => h.category == 'drop');
        record.trip = null;
        if (hist_drop.length > 0){
            hist_drop = hist_drop.pop();//get the last one
            const Trip = this.db.getModel('tp.trip', this.context);
            record.trip = await Trip.findById(hist_drop.info.trip);
            record.hist_drop = hist_drop;
        }
        return record;
    }
    async remove(domains, options){
        if (domains){
            domains.push(['status', '=', this.statuses.DRAFT.id])
        }else{
            domains = [['status', '=', this.statuses.DRAFT.id]];
        }
        return super.remove(domains, options);
    }
    async _read_for_print(domains, options, req){
        let records = await super.search(domains, options);
        for(let i=0; i<records.length; i++){
            let record = records[i];
            let items = await this.lines().search([['tporder', '=', records[i].id]], {
                orderBy: 'id ASC',
            });
            record.lines = items;
        }
        return records;
    }
}

module.exports = TpOrder;
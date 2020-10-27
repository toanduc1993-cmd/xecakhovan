const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class WhInventory extends Model {
    constructor(db){
        super("wh_inventory", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            source: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.warehouse'}, required: true, label: 'Kho Nguồn'},
            destination: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.warehouse'}, required: true, label: 'Kho Đích'},
            code: {datatype: DATATYPES.SHORT_STRING, required: true, unique: true, label: 'Mã'},
            reference: {datatype: DATATYPES.SHORT_STRING, label: 'Tham chiếu'},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày thực hiện'},
            planned_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày dự kiến'},
            status: {datatype: DATATYPES.INTEGER, required: true, label: 'Trạng thái'},
            notes: {datatype: DATATYPES.STRING, label: 'Ghi chú'},
            operation: {datatype: DATATYPES.INTEGER, required: true, label: 'Hành động'},
            state: {datatype: DATATYPES.SMALLINT, required: true, label: 'Tiến trình'},
            owner: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'wh.storer'}, label: 'Chủ hàng'},
            createdby: {datatype: DATATYPES.SHORT_STRING, label: 'Người lập', required: true},
        }, db)

        let product = db.getModel('product');
        this.lines = new Model("wh_inventory_line", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            status: {datatype: DATATYPES.INTEGER, required: true, label: 'Trạng thái', default: 1},
            inventory: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: this, ondelete: "CASCADE"}, label: 'Chứng từ'},
            product: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: product}, label: 'Sản phẩm'},
            quantity: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng dự kiến'},
            unit: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'res.unit'}, label: 'Đơn vị'},
            qty_base: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng dự kiến (đơn vị cơ bản)'},
            qty_approved: {datatype: DATATYPES.FLOAT, required: true, label: 'Xác nhận'}, //so luong thuc nhan, tinh theo don vi co ban
            ship_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày chuyển hàng'},
            receive_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày nhận'},
            best_before_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Best before'},
            expired_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Hạn sử dụng'},
            location: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.location'}, label: 'Vị trí'}, //vi tri den
            container_box: {datatype: DATATYPES.SHORT_STRING, label: 'Mã Thùng'}, //don vi chua cap 1
            container_pallet: {datatype: DATATYPES.SHORT_STRING, label: 'Mã Pallet'},
            price: {datatype: DATATYPES.INTEGER, required: true, label: 'Giá'} //gia 1 don vi co ban
        }, db);

        this.carrier = new Model('wh_inventory_carrier', {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: this, ondelete: 'CASCADE'}, label: 'ID'},
            driver: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.party'}, label: 'Lái xe'}
        }, db);

        this.buyer = new Model('wh_inventory_buyer', {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: this, ondelete: 'CASCADE'}, label: 'ID'},
            party: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'res.party'}, label: 'Khách'},
            shipto: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'res.address'}, label: 'Ship đến'},
            phone: {datatype: DATATYPES.SHORT_STRING, required: true, label: 'Số điện thoại'},
        }, db);
        
        const warehouse = db.getModel('wh.warehouse');
        this.statuses = {
            DRAFT: {id: 1, text: "Mới"},
            PROPOSAL: {id: 10, text: "_Proposal"},
            IN_RECEIVING: {id: 20, text: "Đang Nhập"},
            COMPLETED: {id: 30, text: "Hoàn thành"},
            CANCELLED: {id: 99, text: "Hủy"},
        }
        this.line_status = {
            NEW: {id: 1, text: 'Mới'},
            SHIPPED: {id: 2, text: 'Đã chuyển'},
            RECEIVED: {id: 3, text: 'Đã nhận'},
        }

        this.operations = {
            RECEIVE: {
                id: 1, text: "Nhập kho", key: 'receive', permission: auth.INV_INBOUND.id,
                sequence: "wh.inventory.in",
                states: [
                    {source: [["type", "=", warehouse.Types.SUPPLIER.id]], action: "complete_in", action_text: "Hoàn thành"},
                    {destination: [["type", "=", warehouse.Types.WAREHOUSE.id]]},
                ]
            },
            SHIP_TO_SUPPLIER: {
                id: 2, text: "Xuất trả NCC", key: 'ship_to_supplier',
                sequence: "wh.inventory.out.supplier",
                states: [
                    {source: [["type", "=", warehouse.Types.WAREHOUSE.id]], action: "complete_in_return", action_text: "Hoàn thành"},
                    {destination: [["type", "=", warehouse.Types.SUPPLIER.id]]},
                ]
            },
            SHIP_TO_CUSTOMER: {
                id: 3, text: "Xuất bán hàng",
                sequence: "wh.inventory.out.customer",
                states: [
                    {source: [["type", "=", warehouse.Types.WAREHOUSE.id]], action: "to_customer", action_text: "Hoàn thành"},
                    {destination: [["type", "=", warehouse.Types.CUSTOMER.id]]},
                ]
            },
            RECEIVE_FROM_CUSTOMER: {
                id: 4, text: "Nhập hàng trả lại",
                sequence: "wh.inventory.in.customer",
                states: [
                    {source: [["type", "=", warehouse.Types.CUSTOMER.id]], action: "from_customer", action_text: "Hoàn thành"},
                    {destination: [["type", "=", warehouse.Types.WAREHOUSE.id]]},
                ]
            },
            INTERNAL_SHIP: {
                id: 5, 
                text: "Chuyển kho nội bộ",
                sequence: "wh.inventory",
                states: [
                    {source: [["type", "=", warehouse.Types.WAREHOUSE.id]], action: "to_transfer", action_text: "Xuất kho"},
                    //{destination: [["type", "=", warehouse.Types.TRANSFER.id]], action: "to_transfer", action_text: "Hoàn thành"},
                    {destination: [["type", "=", warehouse.Types.WAREHOUSE.id]],}
                ]
            },
        }

        this.sequence = db.getModel("res.sequence");
        db.register_instance("wh.inventory.line", this.lines);
        db.register_instance("wh.inventory.carrier", this.carrier);
        db.register_instance("wh.inventory.buyer", this.buyer);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id,
            receive: auth.INV_INBOUND.id,
        }
    }
    async sync(){
        await super.sync();
        const Enum = this.db.getModel('res.enum');
        await Enum.write({
            id: 'wh.inventory.in',
            name: 'Warehouse Inbound',
            module: 'warehouse',
            category: Enum.categories.SEQUENCE,
            evalue: 'wh.inventory.in',
            description: "",
        })
        await Enum.write({
            id: 'wh.inventory.out',
            name: 'Warehouse Outbound',
            module: 'warehouse',
            category: Enum.categories.SEQUENCE,
            evalue: 'wh.inventory.out',
            description: "",
        })
    }
    
    async receive(id, lines){
        //receive one or more lines.
        let inv = await this.findById(id);
        //validate each line
        let new_lines = [];
        const Unit = this.db.getModel('res.unit');
        for(let line of lines){
            if (!line.location){
                throw new Error('Chưa chọn vị trí trong kho');
            }
            let _line = await this.lines.findById(line.id);
            if (_line.inventory != id){
                throw new Error('Invalid operation data');
            }
            if (_line.status != this.line_status.NEW.id){
                throw new Error('Không thể cập nhật dòng trạng thái không phải: ' + this.line_status.NEW.text);
            }
            if (!line.qty_approved || line.qty_approved == _line.qty_base){
                line.qty_approved = _line.qty_base;
                if (!line.receive_date){
                    line.receive_date = new Date();
                }
                line.status = this.line_status.RECEIVED.id;
            }else if (line.qty_approved < _line.qty_base){
                let unit = await Unit.findById(line.unit);
                let remain = line.qty_base - line.qty_approved;
                new_lines.push({id: line.id, qty_base: remain, quantity: Unit.to_unit_quantity(unit, remain)});
                delete line.id;
                line.qty_base = line.qty_approved;
                line.quantity = Unit.to_unit_quantity(unit, line.qty_base);
                line.status = this.line_status.RECEIVED.id;
                if (!line.receive_date){
                    line.receive_date = new Date();
                }
            }else if (line.qty_approved > _line.qty_base){
                throw new Error('Số lượng duyệt vượt quá dự kiến');
            }
        }
        let status = this.statuses.IN_RECEIVING;
        let _client = await this.pool.connect();
        try{
            //update all or none
            await _client.query("BEGIN");
            for(let line of lines){
                await this.lines.write(line, {_client});
            }
            for(let line of new_lines){
                await this.lines.write(line, {_client});
            }
            let in_progress = await this.lines.count([['inventory', '=', id], ['status', '<>', this.line_status.RECEIVED.id]], {_client});
            if (in_progress == 0){
                status = this.statuses.COMPLETED;
            }
            //update status if needed
            await super.write({id, status: status.id});
            await _client.query("COMMIT");
            return true;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async write(data, options){
        //TODO: apply business logic here
        if (data.source == data.destination){
            throw new Error("Source is destination");
        }
        let lines = data.lines;
        //TODO: save history

        let current_lines = [];
        if (data.id){
            //TODO: check trang thai.
            let inv = await this.findById(data.id);
            if (inv.status != this.statuses.DRAFT.id && inv.status != this.statuses.IN_RECEIVING.id){
                throw new Error('Không thể cập nhật ở trạng thái này');
            }
            current_lines = await this.lines.search([['inventory', '=', data.id]]);
            delete data.code;
            delete data.status;
            delete data.state;
            //effective_date?
            //can be update if status is draft
            //delete data.source;
            //delete data.destination;
        }else{
            let operations = Object.values(this.operations);
            let operation = operations.find(o => o.id == data.operation);
            let sequence = await this.sequence.findById(operation.sequence);
            data.code = await this.sequence.generate(sequence, data);
            data.status = this.statuses.DRAFT.id;
            delete data.effective_date;
            data.state = 0;
            data.createdby = this.user.username;
        }
        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        let protected_ids = current_lines.filter(l => l.status != this.line_status.NEW.id).map(l => l.id);
        let should_removed = current_lines.filter(l => {
            return l.status == this.line_status.NEW.id && !unchanged_ids.includes(l.id);
        });
        
        let new_lines = lines.filter(l => l.quantity > 0 && !protected_ids.includes(l.id)).map(l => {
            if (!l.id && should_removed.length > 0){
                let line = should_removed.pop();
                l.id = line.id;
            }
            return l;
        });
        const Unit = this.db.getModel("res.unit");
        for(let line of new_lines){
            let unit = await Unit.findById(line.unit);
            line.qty_base = Unit.to_base_quantity(unit, line.quantity);
            line.status = this.line_status.NEW.id;
            line.qty_approved = 0;
        }
        let _client = await this.pool.connect();
        try{
            //start transaction
            await _client.query("BEGIN");
            let inventories = await super.write(data, {_client});
            for(let line of should_removed){
                await this.lines.remove([['id', '=', line.id]], {_client});
            }
            for(let line of new_lines){
                line.inventory = inventories.id;
                await this.lines.write(line, {_client});
            }
            if (data.carrier && data.carrier.driver){
                data.carrier.id = inventories.id;
                await this.carrier.write(data.carrier, {_client});
            }
            if (data.buyer && data.buyer.party){
                data.buyer.id = inventories.id;
                await this.buyer.write(data.buyer, {_client});
            }
            await _client.query("COMMIT");
            //TODO: add more information to return
            return inventories;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async read(domains, options){
        let records = await super.search(domains, options);
        for(let i=0; i<records.length; i++){
            let record = records[i];
            let items = await this.lines.search([['inventory', '=', records[i].id]], {
                orderBy: 'id ASC',
                includes: ['product', 'unit', 'location'],
                fields: ['wh_inventory_line.*', 'product.name', 'unit.display_name', 'location.name']
            });
            record.lines = items;
            let carrier = await this.carrier.search([['wh_inventory_carrier.id', '=', record.id]], {includes: ['driver'], fields: ['wh_inventory_carrier.*', 'driver.mobile']});
            let buyer = await this.buyer.search([['id', '=', record.id]]);
            if (carrier.length > 0){
                record.carrier = carrier[0];
                record.carrier.phone = carrier[0].driver_mobile;
            }else{
                record.carrier = {driver: '', phone: ''}
            }
            if (buyer.length > 0){
                record.buyer = buyer[0];
            }else{
                record.buyer = {party: '', shipto: '', phone: ''}
            }
        }
        return records;
    }
}

module.exports = WhInventory;
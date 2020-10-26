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
            state: {datatype: DATATYPES.SMALLINT, required: true, label: 'Tiến trình'}
        }, db)

        let product = db.getModel('product');
        this.lines = new Model("wh_inventory_line", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            inventory: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: this, ondelete: "CASCADE"}, label: 'Chứng từ'},
            product: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: product}, label: 'Sản phẩm'},
            quantity: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng dự kiến'},
            unit: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'res.unit'}, label: 'Đơn vị'},
            qty_base: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng dự kiến (đơn vị cơ bản)'},
            qty_approved: {datatype: DATATYPES.FLOAT, required: true, label: 'Xác nhận'}, //so luong thuc nhan, tinh theo don vi co ban
            ship_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày chuyển hàng'},
            receive_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày nhận'},
            best_before_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Best before date'},
            location: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.location'}, label: 'Vị trí'}, //vi tri den
            container_box: {datatype: DATATYPES.SHORT_STRING, label: 'Mã Thùng'}, //don vi chua cap 1
            container_pallet: {datatype: DATATYPES.SHORT_STRING, label: 'Mã Pallet'},
            price: {datatype: DATATYPES.INTEGER, required: true, label: 'Giá'} //gia 1 don vi co ban
        }, db);
        
        const warehouse = db.getModel('wh.warehouse');
        this.statuses = {
            DRAFT: {id: 1, text: "Mới"},
            PROPOSAL: {id: 10, text: "_Proposal"},
            PROCESSING: {id: 20, text: "_Processing"},
            COMPLETED: {id: 30, text: "Hoàn thành"},
            CANCELLED: {id: 99, text: "Hủy"},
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
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id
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
    operation(id){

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
            current_lines = await this.lines.search([['inventory_id', '=', data.id]]);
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
        }
        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        let should_removed = current_lines.filter(l => {
            return !unchanged_ids.includes(l.id);
        })
        let new_lines = lines.filter(l => !l.id && l.quantity > 0).map(l => {
            if (should_removed.length > 0){
                let line = should_removed.pop();
                l.id = line.id;
            }
            return l;
        });
        const Unit = this.db.getModel("res.unit");
        for(let line of new_lines){
            let unit = await Unit.findById(line.unit);
            line.qty_base = Unit.to_base_quantity(unit, line.quantity);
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
}

module.exports = WhInventory;
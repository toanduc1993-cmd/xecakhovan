const {Model, DATATYPES} = require('template-core').models;
const Report = require('./stock.inventory.report');

class Inventory extends Model {
    constructor(db){
        let stockLocation = db.getModel("stock.location");
        super("stock_inventory", {
            id: {pk: true, datatype: "serial"},
            source: {datatype: DATATYPES.INTEGER, relationship: {model: stockLocation}, required: true},
            destination: {datatype: DATATYPES.INTEGER, relationship: {model: stockLocation}, required: true},
            code: {datatype: DATATYPES.SHORT_STRING, required: true, unique: true},
            reference: {datatype: DATATYPES.SHORT_STRING},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ},
            planned_date: {datatype: DATATYPES.TIMESTAMPTZ},
            status: {datatype: DATATYPES.INTEGER, required: true},
            state: {datatype: DATATYPES.INTEGER, required: true},
            notes: {datatype: "VARCHAR(500)"},
            operation: {datatype: DATATYPES.INTEGER, required: true}
        }, db)

        let product = db.getModel('product');
        this.lines = new Model("stock_inventory_line", {
            id: {pk: true, datatype: "serial"},
            inventory_id: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: this, ondelete: "CASCADE"}},
            product_id: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: product}},
            quantity: {datatype: DATATYPES.FLOAT, required: true},
            unit: {datatype: DATATYPES.SHORT_STRING, required: true},
            quantity_base: {datatype: DATATYPES.FLOAT, required: true},
            report_status: {datatype: DATATYPES.SMALLINT, required: true},
            price: {datatype: DATATYPES.INTEGER, required: true} //gia 1 don vi co ban
        }, db)

        this.subtransaction = new Model("stock_inventory_subtransaction", {
            id: {pk: true, datatype: "serial"},
            inventory_id: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: this, ondelete: "CASCADE"}},
            sub_id: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: this, ondelete: "CASCADE"}},
        }, db)
        
        this.statuses = {
            DRAFT: {id: 1, text: "Draft"},
            PROPOSAL: {id: 10, text: "_Proposal"},
            PROCESSING: {id: 20, text: "Processing"},
            COMPLETED: {id: 30, text: "Completed"},
            CANCELLED: {id: 99, text: "Cancelled"},
        }

        this.operations = {
            RECEIVE_FROM_SUPPLIER: {
                id: 1, text: "Nhập từ NCC",
                sequence: "stock.inventory.in",
                states: [
                    {source: [["type", "=", stockLocation.Types.SUPPLIER.id]], action: "complete_in", action_text: "Hoàn thành"},
                    {destination: [["type", "=", stockLocation.Types.WAREHOUSE.id]]},
                ]
            },
            SHIP_TO_SUPPLIER: {
                id: 2, text: "Xuất trả NCC",
                sequence: "stock.inventory.out.supplier",
                states: [
                    {source: [["type", "=", stockLocation.Types.WAREHOUSE.id]], action: "complete_in_return", action_text: "Hoàn thành"},
                    {destination: [["type", "=", stockLocation.Types.SUPPLIER.id]]},
                ]
            },
            SHIP_TO_CUSTOMER: {
                id: 3, text: "Xuất bán hàng",
                sequence: "stock.inventory.out.customer",
                states: [
                    {source: [["type", "=", stockLocation.Types.WAREHOUSE.id]], action: "to_customer", action_text: "Hoàn thành"},
                    {destination: [["type", "=", stockLocation.Types.CUSTOMER.id]]},
                ]
            },
            RECEIVE_FROM_CUSTOMER: {
                id: 4, text: "Nhập hàng trả lại",
                sequence: "stock.inventory.in.customer",
                states: [
                    {source: [["type", "=", stockLocation.Types.CUSTOMER.id]], action: "from_customer", action_text: "Hoàn thành"},
                    {destination: [["type", "=", stockLocation.Types.WAREHOUSE.id]]},
                ]
            },
            INTERNAL_SHIP: {
                id: 5, 
                text: "Chuyển kho nội bộ",
                sequence: "stock.inventory",
                states: [
                    {source: [["type", "=", stockLocation.Types.WAREHOUSE.id]], action: "to_transfer", action_text: "Xuất kho"},
                    //{destination: [["type", "=", stockLocation.Types.TRANSFER.id]], action: "to_transfer", action_text: "Hoàn thành"},
                    {destination: [["type", "=", stockLocation.Types.WAREHOUSE.id]],}
                ]
            },
        }

        this.locations = stockLocation;
        this.sequence = db.getModel("res.sequence");
        this.report = new Report(db);
        db.register_instance("stock.inventory.report", this.report);
        db.register_instance("stock.inventory.subtransaction", this.subtransaction);
    }
    async init(){
        await this.lines._drop();
        await this.subtransaction._drop();
        await super.init();
        await this.lines.init();
    }
    async sync(){
        await super.sync();
        await this.lines.sync();
    }
    beforeUpdate(args, model){
        super.beforeUpdate(args, model);
        if (model.status != this.statuses.DRAFT.id){
            throw new Error("Không được phép cập nhật ở trạng thái này");
        }
    }
    get_operation(id){
        let operations = Object.values(this.operations);
        return operations.find(o => o.id == id);
    }
    to_transfer(domains, options){
        return this._move(domains.id, {
            target: domains.target,
            destination: domains.destination,
            operation: this.operations.INTERNAL_SHIP
        });
    }
    complete_in(domains, options){
        return this._move(domains.id, {
            target: 1,
            destination: domains.destination,
            operation: this.operations.RECEIVE_FROM_SUPPLIER
        });
    }
    complete_in_return(domains, options){
        return this._move(domains.id, {
            target: 1,
            destination: domains.destination,
            operation: this.operations.SHIP_TO_SUPPLIER
        });
    }

    complete_ship2customer(domains){
        return this._move(domains.id, {
            target: 1, destination: domains.destination, operation: this.operations.SHIP_TO_CUSTOMER
        })
    }

    async _countInstock(location, product, opts){
        let sql = `SELECT SUM(CASE WHEN t2.destination=$1 THEN t3.quantity_base END) as in_quantity,
        SUM(CASE WHEN t2.source=$1 THEN t3.quantity_base END) as out_quantity
        FROM stock_inventory t2
        JOIN stock_inventory_line t3 on t2.id = t3.inventory_id
        WHERE 
        t3.product_id=$2 AND (
            (t2.status = ${this.statuses.COMPLETED.id} AND t2.destination=$1) OR 
            (t2.source=$1 AND (t2.status = ${this.statuses.COMPLETED.id} OR t2.status=${this.statuses.PROPOSAL.id}))
        )`;
        if (opts && opts._client){
            let result = await opts._client.query({text: sql, values: [location, product]});
            return result.rows[0].in_quantity - result.rows[0].out_quantity;
        }else{
            let result = await this.pool.query({text: sql, values: [location, product]});
            return result.rows[0].in_quantity - result.rows[0].out_quantity;
        }
    }
    _remove(domains, opts){
        return super.remove(domains, opts);
    }

    async _try_update_status(id, target, condition){
        let result = await this.pool.query({
            text: `UPDATE ${this.tableName} SET status=$2 WHERE id=$1 AND status=$3`,
            values: [id, target, condition]
        });
        return result.rowCount == 1;
    }
    async _try_update_state(id, target, condition){
        let result = await this.pool.query({
            text: `UPDATE ${this.tableName} SET state=$2 WHERE id=$1 AND state=$3`,
            values: [id, target, condition]
        });
        return result.rowCount == 1;
    }

    /**
     * target from 1 to states.length-1
     * 
     * @param {*} original_id 
     * @param {*} order {target, operation, source, destination}
     */
    async _move(original_id, order){
        let operation = order.operation;
        let target = order.target;
        let tableName = this.tableName;
        let that = this;
        async function directMove(){
            let result = {};
            try{
                //do we need to check whether source and destination are valid?
                
                //cannot use postgres transaction because other will not see this order status changes
                //until it is commited making check for inventories incorrect.
                let claimed = await that._try_update_status(original_id, that.statuses.PROPOSAL.id, that.statuses.DRAFT.id);
                if (!claimed){
                    result.success = false;
                    result.message = "Không thể thực hiện vì trạng thái không đúng";
                }else{
                    let original = await that.findById(original_id)
                    //check inventories. 
                    let source_location = await that.locations.findById(original.source);
                    switch(source_location.type){
                        case that.locations.Types.WAREHOUSE.id:
                        case that.locations.Types.TRANSFER.id:
                            //attention This might take very long time.
                            let lines = await that.lines().search([['inventory_id', '=', original_id]]);
                            for(let line of lines){
                                let inventories = await that._countInstock(original.source, line.product_id);
                                if (inventories < 0){
                                    throw new Error("Tồn kho không đủ");
                                }
                            }
                            break;
                        default:
                            break;
                    }
                    //change status to complete
                    let _client = await this.pool.connect();
                    try{
                        await _client.query("BEGIN");
                        await _client.query({
                            text: `UPDATE ${tableName} SET status=$2, effective_date=$3, updated_at=$3, state=1 WHERE id=$1`,
                            values: [original_id, that.statuses.COMPLETED.id, new Date()]
                        });
                        //mark lines for report
                        await _client.query({
                            text: `UPDATE stock_inventory_line SET report_status=1 WHERE inventory_id=$1`,
                            values: [original_id]
                        });
                        await _client.query("COMMIT");
                        _client.emit('committed');
                        //trigger report update
                        that._update_report(original_id);

                    }catch(e){
                        await _client.query("ROLLBACK");
                        throw e;
                    }finally{
                        _client.release();
                    }
                    result.success = true;
                    result.message = "Thành công";
                }
            }catch(e){
                result.success = false;
                result.message = e.message;
                that._try_update_status(original_id, that.statuses.DRAFT.id, that.statuses.PROPOSAL.id);
            }
            return result;
        }
        async function move(){
            let result = {};
            try{
                if (target < 1 || target >= operation.states.length){
                    throw new Error("Invalid target");
                }
                let state = operation.states[target];
                let domains = state.destination.slice(0);
                domains.unshift(["id", "=", order.destination]);
                let dest_location = await that.locations.search(domains);
                if (dest_location.length != 1){
                    throw new Error("Invalid destination location");
                }
                let transactions = await that.subtransaction.search(
                    [['inventory_id', '=', original_id]],
                    {
                        orderBy: "id desc",
                        includes: ['sub_id'],
                        fields: ['stock_inventory_subtransaction.*', 'sub_id.destination', 'sub_id.status']
                    });
                if (target != transactions.length + 1){
                    throw new Error("Invalid target");
                }
                
                await that._try_update_status(original_id, that.statuses.PROCESSING.id, that.statuses.DRAFT.id);
                let original = await that.findById(original_id);
                if (original.status != that.statuses.PROCESSING.id){
                    throw new Error("Invalid status");
                }
                let claimed = await that._try_update_state(original_id, target, target-1);
                if (claimed){
                    try{
                        let lines = await that.lines().search([['inventory_id', '=', original_id]]);
                        let source = original.source;
                        let transaction_id = 0;
                        //previous state must be completed.
                        if (target > 1){
                            let tran = transactions[0];
                            if (tran.sub_id_status != that.statuses.COMPLETED.id){
                                throw new Error("Invalid state");
                            }
                            source = tran.sub_id_destination;
                        }
                        //create sub transaction
                        let _client = await this.pool.connect();

                        try{
                            await _client.query("BEGIN");
                            let inventories = await that._write({
                                source: source,
                                destination: order.destination,
                                reference: original.code,
                                status: that.statuses.PROPOSAL.id,
                                operation: 0-operation.id,
                                state: target,
                                code: `${original_id}-${source}-${order.destination}-${target}`
                            }, {_client});
                            transaction_id = inventories.id;
                            await that.subtransaction.write({inventory_id: original_id, sub_id: inventories.id}, {_client});
                            for(let line of lines){
                                delete line.id;
                                line.inventory_id = inventories.id;
                                await that.lines().write(line, {_client});
                            }
                            await _client.query("COMMIT");
                            _client.emit('committed');
                        }catch(e){
                            await _client.query("ROLLBACK");
                            throw new Error("Cannot create sub transaction");
                        }finally{
                            _client.release();
                        }
    
                        for(let line of lines){
                            let inventories = await that._countInstock(source, line.product_id);
                            if (inventories < 0){
                                await that._remove([['id', '=', transaction_id]]);
                                throw new Error("Tồn kho không đủ");
                            }
                        }
                        _client = await this.pool.connect();
                        try{
                            await _client.query("BEGIN");
                            await _client.query({
                                text: `UPDATE ${tableName} SET status=$2, effective_date=$3, updated_at=$3 WHERE id=$1`,
                                values: [transaction_id, that.statuses.COMPLETED.id, new Date()]
                            });
                            await _client.query({
                                text: `UPDATE stock_inventory_line SET report_status=1 WHERE inventory_id=$1`,
                                values: [transaction_id]
                            });
                            //trigger report update
                            that._update_report(transaction_id);

                            if (target == operation.states.length-1){
                                await _client.query({
                                    text: `UPDATE ${tableName} SET status=$2, updated_at=$3 WHERE id=$1`,
                                    values: [original_id, that.statuses.COMPLETED.id, new Date()]
                                });
                            }
                            await _client.query("COMMIT");
                            _client.emit('committed');
                        }catch(e){
                            await _client.query("ROLLBACK");
                        }finally{
                            _client.release();
                        }
                        result.success = true;
                        result.message = "Thành công";
                    }catch(e){
                        result.success = false;
                        result.message = e.message;
                        that._try_update_state(original_id, target-1, target);

                    }
                }else{
                    result.success = false;
                    result.message = "Trạng thái không hợp lệ.";
                }
            }catch(e){
                result.success = false;
                result.message = e.message;
            }
            
            return result;
        }
        if(operation.states.length == 2){
            return directMove();
        }else{
            return move();
        }
    }

    async search(domains, options){
        if (options && options.include_relation){
            options.includes = ['source', 'destination'];
            options.fields = ['stock_inventory.*', 'source.name', 'destination.name']
        }
        return super.search(domains, options);
    }

    async read(domains, options){
        let records = await super.search(domains, options);
        for(let i=0; i<records.length; i++){
            let record = records[i];
            let items = await this.lines.search([['inventory_id', '=', records[i].id]], 
                {
                    includes: ['product_id'],
                    fields: ['inventory_id', 'report_status', 'price', 'quantity', 'quantity_base', 'unit', 'product_id.name', 'product_id.code', 'product_id.id']
                });
            records[i].lines = items.map(item => {
                item.product_name = item.product_id_code + "." + item.product_id_name;
                return item;
            });
            let transaction_ids = await this.subtransaction.search([['inventory_id', '=', records[i].id]]);
            let transactions = await this.search([['stock_inventory.id', 'IN', transaction_ids.map(t => t.sub_id)]], {
                includes: ['source', 'destination'],
                fields: ['stock_inventory.*', 'source.name', 'destination.name']
            });
            records[i].transactions = transactions;
            //check if record is complete but does not applied in report
            if (record.status == this.statuses.COMPLETED.id && record.effective_date){
                this._regen_report(record);
            }
        }
        return records;
    }

    async write(data, options){
        //TODO: apply business logic here
        if (data.source == data.destination){
            throw new Error("Source is destination");
        }
        if (data.status != this.statuses.DRAFT.id){
            throw new Error("Không thể cập nhật ở trạng thái hiện tại.");
        }
        let lines = data.lines;
        //save history
        let current_lines = [];
        if (data.id){
            current_lines = await this.lines().search([['inventory_id', '=', data.id]]);
            delete data.code;
            delete data.status;
            delete data.state;
            //effective_date?
            //can be update if status is draft
            //delete data.source;
            //delete data.destination;
        }else{
            //TODO: generate code by user defined formula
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
        let new_lines = lines.filter(l => !l.id && l.quantity_base > 0).map(l => {
            if (should_removed.length > 0){
                let line = should_removed.pop();
                l.id = line.id;
            }
            l.report_status = 0;
            return l;
        });
        let _client = await this.pool.connect();
        try{
            //start transaction
            await _client.query("BEGIN");
            let inventories = await super.write(data, {_client});
            for(let line of should_removed){
                await this.lines().remove([['id', '=', line.id]], {_client});
            }
            for(let line of new_lines){
                line.inventory_id = inventories.id;
                await this.lines().write(line, {_client});
            }
            await _client.query("COMMIT");
            _client.emit('committed');
            //TODO: add more information to return
            return inventories;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async _regen_report(record){
        let trigger = false;
        for(let line of record.lines){
            if (line.report_status == 0){
                this.pool.query({
                    text: `UPDATE stock_inventory_line SET report_status=1 WHERE inventory_id=$1`,
                    values: [record.id]
                });
                trigger = true;
                break;
            }else if (line.report_status == 1){
                trigger = true;
                break;
            }
        }
        let that = this;
        if (trigger){
            setTimeout(function(){
                that._update_report(record.id);
            }, 2000)
        }
    }

    async _maintain_report(){
        let lines = await this.pool.query({
            text: `SELECT DISTINCT i.id FROM ${this.tableName} i JOIN stock_inventory_line l ON i.id = l.inventory_id
            WHERE i.status = ${this.statuses.COMPLETED.id} AND i.effective_date IS NOT NULL AND l.report_status <> 2`,
            values: []
        });
        if (lines.rowCount > 1){
            let that = this;
            let i=0;
            for(let row of lines.rows){
                i++;
                let id = row.id;
                this.pool.query({
                    text: `UPDATE stock_inventory_line SET report_status=1 WHERE report_status=0 AND inventory_id=$1`,
                    values: [row.id]
                });
                setTimeout(function(){
                    that._update_report(id)
                }, 2000 * i);
            }
        }
    }

    async _update_report(id){
        try{
            let lines = await this.pool.query({
                text: `SELECT l.id, l.product_id, l.quantity_base, l.price, i.source, i.destination, i.effective_date
                FROM stock_inventory_line l JOIN stock_inventory i ON l.inventory_id = i.id 
                WHERE l.inventory_id=$1 AND l.report_status=1 AND i.effective_date IS NOT NULL`,
                values: [id]
            });
            if (lines.rowCount < 1){
                return;
            }
            lines = lines.rows;
            let _client = await this.pool.connect();
            try{
                //check source and destination
                //some source, and destination type does not need inventories tracking
                let source = await this.locations.findById(lines[0].source);
                let destination = await this.locations.findById(lines[0].destination);

                let write_source = source.type == this.locations.Types.WAREHOUSE.id || source.type == this.locations.Types.TRANSFER.id;
                let write_destination = destination.type == this.locations.Types.WAREHOUSE.id || destination.type == this.locations.Types.TRANSFER.id;
                await _client.query("BEGIN");
                for(let line of lines){
                    let result = await _client.query({
                        text: `UPDATE stock_inventory_line SET report_status=2 WHERE id=$1 AND report_status=1`,
                        values: [line.id]
                    })
                    if (result.rowCount == 1){
                        //skip source and destination type.
                        if (write_source){
                            await this.report.change({
                                location: line.source,
                                product: line.product_id,
                                date: line.effective_date,
                                quantity: -line.quantity_base,
                                cost: line.quantity_base * line.price
                            }, {_client})
                        }
                        if (write_destination){
                            await this.report.change({
                                location: line.destination,
                                product: line.product_id,
                                date: line.effective_date,
                                quantity: line.quantity_base,
                                cost: line.quantity_base * line.price
                            }, {_client})
                        }
                    }
                }
                await _client.query("COMMIT");
                _client.emit('committed');
            }catch(e){
                await _client.query("ROLLBACK");
            }finally{
                _client.release();
            }
        }catch(e){
        }
    }
}

module.exports = Inventory;
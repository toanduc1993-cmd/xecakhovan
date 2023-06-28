var ctrl = {};
const _actions = require('./auth');

ctrl.list = async function (req, res, next){
    try{
        req.required(_actions.VIEW);
        const Inventory = req.db.getModel("wh.inventory", {user: req.user});
        let operation_key = req.params.operation.toUpperCase();
        const operation = Inventory.operations[operation_key];
        if (!operation){
            let err = new Error('Not Found');
            err.code = 404;
            throw err;
        }
      
        let domains = [];
        let status = {};
        for(let s of Object.values(Inventory.statuses)){
            status[s.id] = s;
        }
        
        let title = operation.text;
        domains = [['operation', '=', operation.id]];
        let view = 'warehouse:inventories/list';
        if (operation.id == Inventory.operations.SHIP.id){
            view = 'warehouse:inventories/list_ship';
        }else if (operation.id == Inventory.operations.RECEIVE.id){
            view = 'warehouse:inventories/list_receive';
        }

        res.render(view, {
            domains,
            operation,
            title,
            status,
        })
    }catch(e){
        next(e)
    }
}

ctrl.form = async function (req, res, next){
    try{
        const Inventory = req.db.getModel("wh.inventory", {user: req.user});
        let inventory = null;
        if (req.query.id){
            inventory = await Inventory.findById(req.query.id);
        }
        let operation_key = req.params.operation.toUpperCase();
        if (operation_key == 'AUTO' && inventory != null){
            let op = Inventory.get_operation(inventory.operation);
            req.params.operation = op.key;
            operation_key = op.key.toUpperCase();
        }
        const operation = Inventory.operations[operation_key];
        if (!operation){
            let err = new Error('Not Found');
            err.code = 404;
            throw err;
        }
        req.required(operation.permission);

        let state = operation.states[0];
        state.id = 0;
        if (inventory != null){
            state = operation.states[inventory.state];
            state.id = inventory.state;
        }
        let line_status = {};
        for(let s of Object.values(Inventory.line_status)){
            line_status[s.id] = s;
        }
        const Warehouse = req.db.getModel("wh.warehouse");
        let blackhole = await Warehouse.search([['type', '=', 'blackhole']]);
        if (blackhole.length){
            blackhole = blackhole[0].id;
        }else{
            blackhole = 0;
        }
        let view = 'warehouse:inventories/form';
        switch(operation.id){
            case Inventory.operations.SHIP.id: 
                view = 'warehouse:inventories/form_ship';
                break;
            case Inventory.operations.RECEIVE.id: 
                view = 'warehouse:inventories/form_receive';
                break;
            case Inventory.operations.INTERNAL.id: 
                view = 'warehouse:inventories/form_internal';
                break;
            default:
                break;
        }

        const Enum = req.db.getModel('res.enum');
        const enums = await Enum.search([
            ['category', '=', 'sale.issue-types'], 
            ['module', 'FLAT_ARRAY_CONTAINS', 'warehouse'],
        ]);
        const issue_types = enums.map(e => {
            return {
                id: parseInt(e.evalue),
                text: e.name,
            }
        }).sort((a, b) => a.id - b.id);

        res.render(view, {
            operation,
            issue_types,
            statuses: Object.values(Inventory.statuses),
            line_status,
            state,
            record: req.query.id,
            blackhole
        })
    }catch(e){
        next(e)
    }
}

ctrl.check_pre_execute = async function(req, res, next){
    try{
        req.required(_actions.MANAGE_INVENTORIES);
        if (req.body.target < 0){
            return res.json({});
        }

        let stockInventories = req.db.getModel('stock.inventory');
        let stockLocation = req.db.getModel('stock.location');
        let operation = stockInventories.get_operation(req.body.operation);
        if (req.body.target >= operation.states.length){
            return res.json({});
        }

        if (req.body.target == operation.states.length - 1){
            if (req.body.inventory_id){
                let inventory = await stockInventories.findById(req.body.inventory_id);
                res.json({
                    locations: [{id: inventory.destination}]
                })
            }else{
                res.json({
                    locations: []
                })
            }
        }else{
            let state = operation.states[req.body.target];
            let locations = await stockLocation.search(state.destination);
            res.json({
                locations
            })
        }
        
    }catch(e){
        console.log(e);
        res.status(500).json({})
    }
}

ctrl.view = async function (req, res, next){
    try{
        req.required(_actions.MANAGE_INVENTORIES);
        let stockInventories = req.db.getModel('stock.inventory');
        let inventory = await stockInventories.findById(req.query.id);
        let operation = stockInventories.get_operation(inventory.operation);
        let state = operation.states[0];
        state.id = 0;
        if (req.query.id){
            state = operation.states[inventory.state] || operation.states[operation.states.length-1];
            state.id = inventory.state;
        }
        let status_map = {};
        for(let s in stockInventories.statuses){
            status_map[stockInventories.statuses[s].id] = stockInventories.statuses[s].text;
        }
        res.render('stock:inventories/form', {
            statuses: stockInventories.statuses,
            status_map,
            operation,
            recordId: req.query.id,
            state
        })
    }catch(e){
        next(e)
    }
}

ctrl.save =  async function (req, res, next){
    try{
        req.required(_actions.MANAGE_INVENTORIES);
        let stockInventories = req.db.getModel("stock.inventory");
        let result = await stockInventories.write(req.body);
        res.json({ok: true, message: 'Thành công', result});
    }catch(e){
        res.status(500).json({ok: false, message: e.message});
    }
}

module.exports = ctrl;

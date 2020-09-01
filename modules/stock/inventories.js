const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

ctrl.list = async function (req, res, next){
    try{
        req.required(_actions.MANAGE_INVENTORIES);
        let domains = [];
        let title = "Xuất/Nhập kho";
        let model = req.db.getModel("stock.inventory");
        //thao tac nay co the rat ton tai nguyen.
        //nen co api rieng
        //model._maintain_report();

        if (req.params.operation){
            domains = [['operation', '=', req.params.operation]];
            let operation = model.get_operation(req.params.operation);
            title = operation.text;
        }
        let status_map = {};
        for(let s in model.statuses){
            status_map[model.statuses[s].id] = model.statuses[s].text;
        }
        res.render('stock:inventories/list', {
            domains,
            status_map,
            operation_id: req.params.operation,
            title
        })
    }catch(e){
        next(e)
    }
}

ctrl.create = async function (req, res, next){
    try{
        req.required(_actions.MANAGE_INVENTORIES);
        let stockInventories = req.db.getModel('stock.inventory');
        let operation = stockInventories.get_operation(req.params.operation);
        if (!operation){
            throw new Error("Not found");
        }
        let state = operation.states[0];
        state.id = 0;
        if (req.query.id){
            let inventory = await stockInventories.findById(req.query.id);
            state = operation.states[inventory.state];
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
            state,
            recordId: req.query.id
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

ctrl.report =  async function (req, res, next){
    try{
        req.required(_actions.MANAGE_INVENTORIES);
        res.render('stock:inventories/report');
    }catch(e){
        next(e);
    }
}

module.exports = ctrl;

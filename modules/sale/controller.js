const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

ctrl.startpage = async function (req, res, next) {
    try {
        req.required(_actions.VIEW_ORDER);
        res.render('sale:order/list');
    } catch (e) {
        next(e)
    }
}

ctrl.orders = async function (req, res, next) {
    try {
        req.required(_actions.VIEW_ORDER);
        res.render('sale:order/list', {
        });
    } catch (e) {
        next(e)
    }
}


ctrl.order_form = async function (req, res, next){
    try{
        req.required(_actions.VIEW_ORDER);
        const Order = req.db.getModel("sale.order", {user: req.user});
        const Receivables = req.db.getModel('sale.receivable');
        const Setting = req.db.getModel("res.setting");
        let settings = await Setting.read_to_object('sale.default');
        const Enum = req.db.getModel('res.enum');
        const enums = await Enum.search([
            ['category', '=', 'sale.issue-types'], 
            ['module', 'FLAT_ARRAY_CONTAINS', 'sale'],
        ]);
        const issue_types = enums.map(e => {
            return {
                id: parseInt(e.evalue),
                text: e.name,
            }
        }).sort((a, b) => a.id - b.id);

        res.render('sale:order/form', {
            statuses: Order.statuses(),
            issue_types,
            payment_methods: Order.payment_methods(),
            record: req.query.id,
            copy: req.query.copy,
            settings,
            receivable_categories: await Receivables.categories(),
            can_spend_points: req.allowTo('loyalty_spend'),
        })
    }catch(e){
        next(e)
    }
}

ctrl.quotations = async function (req, res, next) {
    try {
        req.required(_actions.QUOTE_VIEW);
        res.render('sale:quotation/list', {
        });
    } catch (e) {
        next(e)
    }
}


ctrl.quotation_form = async function (req, res, next){
    try{
        req.required(_actions.QUOTE_VIEW);
        const Order = req.db.getModel("sale.quotation", {user: req.user});
        let order = null;
        if (req.query.id){
            order = await Order.findById(req.query.id);
        }
        res.render('sale:quotation/form', {
            statuses: Order.status(),
            record: req.query.id,
            copy: req.query.copy,
        })
    }catch(e){
        next(e)
    }
}

ctrl.customers = async function(req, res, next){
    try{
        return res.render('warehouse:customers', {});
    }catch(e){
        next(e);
    }
}

ctrl.price = async function(req, res, next){
    try {
        const Price = req.db.getModel('sale.price');
        res.render('sale:price/list', {
            opt_exclusive: Price.opt_exclusive(),
            opt_change_price: Price.opt_change_price(),
        })
    } catch (error) {
        next(error);
    }
}
ctrl.price_item = async function(req, res, next){
    try {
        const Price = req.db.getModel('sale.price');
        let list = await Price.findById(req.query.id);
        res.render('sale:price/form', {
            sale_price: list,
        })
    } catch (error) {
        next(error);
    }
}
ctrl.import = async function(req, res, next){
    try{
        let Model = req.db.getModel(req.query.model);
        if (!fs.existsSync('/tmp/multer')){
            fs.mkdir('/tmp/multer', () => {});
        }
        return res.render('system:import', {
            model: req.query.model,
            columns: Model.importable_fields()
        })
    }catch(e){
        next(e);
    }
}

ctrl.orders_return = async function (req, res, next) {
    try {
        const OrderReturn = req.db.getModel("sale.order.return", {user: req.user});
        req.required(_actions.VIEW_ORDER);
        res.render('sale:order_return/list', {
            statuses: OrderReturn.statuses(),
        });
    } catch (e) {
        next(e)
    }
}


ctrl.order_return_form = async function (req, res, next){
    try{
        req.required(_actions.VIEW_ORDER);
        const Order = req.db.getModel("sale.order", {user: req.user});
        const OrderReturn = req.db.getModel("sale.order.return", {user: req.user});
        const Fee = req.db.getModel('sale.order.return.fee');
        const Setting = req.db.getModel("res.setting");
        const Inventory = req.db.getModel("wh.inventory", {user: req.user});
        let settings = await Setting.read_to_object('sale.default');
        const operation = Inventory.operations['SHIP'];

        let oid = req.query.order;
        if(req.query.order) {
            try {
                let rs = await Order.findById(req.query.order);
                if (!rs._status.can_return){
                    oid = 0;
                }
            } catch (e) {
                oid = 0;
            }
        }

        const Enum = req.db.getModel('res.enum');
        const enums = await Enum.search([
            ['category', '=', 'sale.issue-types'], 
            ['module', 'FLAT_ARRAY_CONTAINS', 'sale'],
        ]);
        const issue_types = enums.map(e => {
            return {
                id: parseInt(e.evalue),
                text: e.name,
            }
        }).sort((a, b) => a.id - b.id);

        let view = 'sale:order_return/form';
        if (req.query.id){
            view = 'sale:order_return/view';
        }
        res.render(view, {
            statuses: OrderReturn.statuses(),
            issue_types,
            record: req.query.id,
            order_id: oid,
            settings,
            fee_categories: await Fee.categories(),
            operation: operation
        })
    }catch(e){
        next(e)
    }
}
module.exports = ctrl;

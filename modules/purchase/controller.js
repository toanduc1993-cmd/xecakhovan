const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

ctrl.startpage = async function (req, res, next) {
    try {
        req.required(_actions.VIEW_ORDER);
        res.render('purchase:order/list');
    } catch (e) {
        next(e)
    }
}

ctrl.orders = async function (req, res, next) {
    try {
        req.required(_actions.VIEW_ORDER);
        res.render('purchase:order/list', {
        });
    } catch (e) {
        next(e)
    }
}


ctrl.order_form = async function (req, res, next){
    try{
        req.required(_actions.VIEW_ORDER);
        const Order = req.db.getModel("pu.order", {user: req.user});
        const Spendable = req.db.getModel('pu.spendable');
        const Setting = req.db.getModel("res.setting");
        let settings = await Setting.read_to_object('pu.default');
        res.render('purchase:order/form', {
            statuses: Order.statuses(),
            record: req.query.id,
            copy: req.query.copy,
            spendable_categories: await Spendable.categories(),
            payment_methods: Order.payment_methods(),
            settings,
        })
    }catch(e){
        next(e)
    }
}

ctrl.source_sale = async function (req, res, next) {
    try {
        req.required(_actions.VIEW_ORDER);
        res.render('purchase:source/sale', {
        });
    } catch (e) {
        next(e)
    }
}

ctrl.product = async function (req, res, next) {
    try {
        req.required(_actions.VIEW_ORDER);
        res.render('purchase:product', {
        });
    } catch (e) {
        next(e)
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
module.exports = ctrl;

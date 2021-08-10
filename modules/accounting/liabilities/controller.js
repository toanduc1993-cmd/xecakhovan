var ctrl = {};
const _actions = require('./auth');

ctrl.startpage = async function (req, res, next) {
    try {
        //req.required(_actions.VIEW_ORDER);
        res.render('accounting/liabilities:start');
    } catch (e) {
        next(e)
    }
}

ctrl.customers = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        res.render('accounting/liabilities:customers');
    } catch (e) {
        next(e)
    }
}

ctrl.payments = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        res.render('accounting/liabilities:payments');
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
        res.render('sale:order/form', {
            statuses: Order.statuses(),
            payment_methods: Order.payment_methods(),
            record: req.query.id,
            copy: req.query.copy,
            settings,
            receivable_categories: await Receivables.categories(),
        })
    }catch(e){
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

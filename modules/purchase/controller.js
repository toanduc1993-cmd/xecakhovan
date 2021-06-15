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
        res.render('purchase:order/form', {
            statuses: Order.statuses(),
            record: req.query.id,
            copy: req.query.copy,
            spendable_categories: await Spendable.categories(),
            payment_methods: Order.payment_methods(),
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

module.exports = ctrl;

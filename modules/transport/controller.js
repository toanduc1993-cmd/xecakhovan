const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

ctrl.startpage = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        res.render('transport:startpage');
    } catch (e) {
        next(e)
    }
}

ctrl.orders = async function (req, res, next) {
    try {
        req.required(_actions.CREATE_ORDER);
        const Order = req.db.getModel("tp.order");
        let status = {};
        for(let s of Object.values(Order.statuses)){
            status[s.id] = s;
        }
        res.render('transport:order/list', {
            status
        });
    } catch (e) {
        next(e)
    }
}


ctrl.order_form = async function (req, res, next){
    try{
        req.required(_actions.CREATE_ORDER);
        const Order = req.db.getModel("tp.order", {user: req.user});
        let order = null;
        if (req.query.id){
            order = await Order.findById(req.query.id);
        }
        res.render('transport:order/form', {
            statuses: Object.values(Order.statuses),
            record: req.query.id,
            copy: req.query.copy,
        })
    }catch(e){
        next(e)
    }
}

module.exports = ctrl;

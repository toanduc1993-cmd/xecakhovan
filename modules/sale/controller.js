const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

ctrl.settings = async function (req, res, next) {
    try {
        req.required(_actions.MANAGE);
        res.render('sale:settings');
    } catch (e) {
        next(e)
    }
}

ctrl.sales = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        let model = req.db.getModel('sale.order');
        let keys = Object.keys(model.statuses);
        let map = {};
        for (let k of keys){
            let s = model.statuses[k];
            map[s.id] = s;
        }
        res.render('sale:list', {
            status: map
        });
    } catch (e) {
        next(e)
    }
}

ctrl.confirm1 = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        let model = req.db.getModel('sale.order');
        let keys = Object.keys(model.statuses);
        let map = {};
        for (let k of keys){
            let s = model.statuses[k];
            map[s.id] = s;
        }
        res.render('sale:list', {
            status: map
        });
    } catch (e) {
        next(e)
    }
}

ctrl.saleorder = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        let sale = req.db.getModel("sale.order");

        let Setting = req.db.getModel("res.setting");
        let default_customer = await Setting.readInt("sale.default_customer");
        let default_store = await Setting.readInt("sale.webstore");

        res.render('sale:order', {
            statuses: Object.values(sale.statuses),
            recordId: req.query.id,
            cloneId: req.query.clone || 0,
            default_customer,
            default_store,
        });
    } catch (e) {
        next(e)
    }
}

ctrl.stores = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        res.render('sale:stores', {
        });
    } catch (e) {
        next(e)
    }
}

ctrl.promotions = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        let model = req.db.getModel("sale.promotion");
        res.render('sale:promotion', {
            applytypes: model.applyOn
        });
    } catch (e) {
        next(e)
    }
}

ctrl.promotions_active = async function(req, res, next){
    try {
        req.required(_actions.VIEW);
        let model = req.db.getModel("sale.promotion");
        let domains = [['start_date', '<=', new Date()], ['end_date', '>', new Date()]];
        if (req.query.apply_for){
            domains.push(['apply_for', '=', parseInt(req.query.apply_for)]);
        }
        let promotions = await model.read(domains);
        res.json({
            promotions
        })
    } catch (e) {
        console.log(e);
        res.json({
            promotions: []
        });
    }
}

ctrl.pos = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        let default_customer = await req.db.get("res.setting", "sale.pos.default_customer");
        let default_customer_id = 0;
        if (default_customer){
            default_customer_id = parseInt(default_customer._value)
        }
        res.render('sale:pos', {
            default_customer_id
        });
    } catch (e) {
        next(e)
    }
}
module.exports = ctrl;

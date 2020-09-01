const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

ctrl.startpage = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        res.render('stock:startpage');
    } catch (e) {
        next(e)
    }
}

ctrl.locations = async function (req, res, next){
    try{
        req.required(_actions.MANAGE_LOCATION);
        let model = req.db.getModel('stock.location');
        res.render('stock:locations', {
            types: model.Types
        })
    }catch(e){
        next(e)
    }
}

ctrl.suppliers = async function (req, res, next){
    try{
        req.required(_actions.MANAGE_SUPPLIERS);
        res.render('stock:suppliers');
    }catch(e){
        next(e)
    }
}

module.exports = ctrl;

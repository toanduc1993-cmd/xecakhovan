const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

ctrl.startpage = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        res.render('warehouse:startpage');
    } catch (e) {
        next(e)
    }
}

ctrl.warehouse = async function (req, res, next){
    try{
        req.required(_actions.VIEW);
        let model = req.db.getModel('wh.warehouse');
        res.render('warehouse:warehouse', {
            types: model.Types
        })
    }catch(e){
        next(e)
    }
}
ctrl.location = async function (req, res, next){
    try{
        req.required(_actions.VIEW);
        res.render('warehouse:location')
    }catch(e){
        next(e)
    }
}
ctrl.storer = async function (req, res, next){
    try{
        req.required(_actions.VIEW);
        res.render('warehouse:storer')
    }catch(e){
        next(e)
    }
}
module.exports = ctrl;

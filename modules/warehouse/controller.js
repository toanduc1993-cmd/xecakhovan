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
ctrl.setting = async function (req, res, next){
    try{
        req.required(_actions.MANAGE);
        res.render('warehouse:setting')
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
ctrl.customers = async function(req, res, next){
    try{
        return res.render('warehouse:customers', {
        })
    }catch(e){
        next(e);
    }
}
module.exports = ctrl;

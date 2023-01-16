const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

ctrl.mro = async function(req, res, next){
    try{
        const Setting = req.db.getModel('res.setting');
        let sale_price = await Setting.readInt('product.api.mro.default_sale_price', 1);
        return res.render('product:mro', {
            mro_sale_price: sale_price
        })
    }catch(e){
        next(e);
    }
}

ctrl.categories = async function(req, res, next){
    try{
        return res.render('integ-mro:categories')
    }catch(e){
        next(e);
    }
}

module.exports = ctrl;

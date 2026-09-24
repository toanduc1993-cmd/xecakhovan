const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');
const GooglePlacesAPI = require('./lib/google_places');
const customer_merge = require('./lib/customer-merge');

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

/**
 * Màn gộp khách hàng trùng. Chặn quyền ngay tại route (CUST_MERGE) — trang này chỉ dựng
 * UI, mọi thao tác nặng đi qua wh.customer.merge_preview / merge_execute và được chặn
 * lại lần nữa bằng cùng quyền này.
 */
ctrl.customer_merge = async function(req, res, next){
    try{
        req.required(_actions.CUST_MERGE);
        return res.render('warehouse:customer_merge', {max_pairs: customer_merge.MAX_PAIRS});
    }catch(e){
        next(e);
    }
}

ctrl.find_place = async function(req, res, next){
    try{
        const Setting = req.db.getModel('res.setting');
        const Client = new GooglePlacesAPI();
        let API_KEY = await Setting.readStr('sys.google.api_key');
        if (API_KEY){
            let places = await Client.find_place(API_KEY, req.query.text);
            if (places.candidates[0]){
                let place = await Client.place_detail(API_KEY, places.candidates[0].place_id);
                return res.json(place);
            }
        }
        res.json(false);
    }catch(e){
        next(e);
    }
}

module.exports = ctrl;

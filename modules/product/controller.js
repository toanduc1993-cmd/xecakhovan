const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

ctrl.list = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        let unit_category = await req.db.search('res.unit.category', [['code', '=', 'unit']]);
        unit_category = unit_category[0] || {id: 0};
        if (req.query.id){
            res.render('product:product-detail', {
                recordId: req.query.id,
            });
        }else{
            res.render('product:products', {
                unit_category: unit_category.id
            });
        }
    } catch (e) {
        next(e)
    }
}

ctrl.view = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);
        res.render('product:product', {
            view_purchase_price: req.allowTo("pu_view_price")
        });
    } catch (e) {
        next(e)
    }
}

ctrl.price_history = async function (req, res, next){
    try{
        req.required(_actions.VIEW_PRICE_HISTORY);
        res.render('product:price-history', {
        })
    }catch(e){
        next(e)
    }
}

ctrl.unit = async function (req, res, next){
    try{
        req.required(_actions.VIEW_UNIT);
        let units = await req.db.search('res.unit', [])
        res.render('system:resources/unit', {
            units
        })
    }catch(e){
        next(e)
    }
}

ctrl.unit_category = async function (req, res, next){
    try{
        req.required(_actions.VIEW_UNIT);
        res.render('system:resources/unit_category')
    }catch(e){
        next(e)
    }
}

ctrl.manufacturer = async function (req, res, next){
    try{
        req.required(_actions.VIEW_MANUFACTURER);
        res.render('product:manufacturer', {
        })
    }catch(e){
        next(e)
    }
}

ctrl.category = async function (req, res, next){
    try{
        req.required(_actions.VIEW_CATEGORY);
        let units = await req.db.search('product.category', [], {fields: ['id', 'code', 'name', 'parent_id']})
        res.render('product:category', {
            units
        })
    }catch(e){
        next(e)
    }
}

ctrl.attributes = async function (req, res, next){
    try{
        req.required(_actions.VIEW_CATEGORY);
        let units = await req.db.search('product.attribute', [], {fields: ['id', 'code', 'display_name', 'datatype']})
        res.render('product:attribute', {
            units
        })
    }catch(e){
        next(e)
    }
}
ctrl.product_units = async function(req, res, next){
    try{
        if (req.query.import){
            let model = req.db.getModel('product.units');
            return res.render('system:import', {
                model: 'product.units',
                columns: model.importable_fields()
            });
        }
        res.render('product:product-units');
    }catch(e){
        next(e);
    }
}
ctrl.suppliers = async function(req, res, next){
    try{
        if (req.query.import){
            let model = req.db.getModel('product.supplier');
            return res.render('system/import', {
                model: 'product.supplier',
                columns: model.importable_fields()
            });
        }
        res.render('product:supplier');
    }catch(e){
        next(e);
    }
}
ctrl.supplier_products = async function(req, res, next){
    try{
        if (req.query.import){
            let model = req.db.getModel('supplier.product', this.context);
            return res.render('system:import', {
                model: 'supplier.product',
                columns: model.importable_fields()
            });
        }

        let model = req.db.getModel('product.supplier', {user: req.user});
        let sup = await model.findById(req.params.supplier);
        res.render('product:supplier.product.pug', {
            supplier: req.params.supplier,
            title: `Sản phẩm của: ${sup.name}`
        });
    }catch(e){
        next(new Error('Error'));
    }
}
ctrl.supplier_users = async function(req, res, next){
    try{
        if (req.query.import){
            let model = req.db.getModel('supplier.user');
            return res.render('system:import', {
                model: 'supplier.user',
                columns: model.importable_fields()
            });
        }
        res.render('product:supplier.user.pug', {});
    }catch(e){
        next(e);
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
module.exports = ctrl;

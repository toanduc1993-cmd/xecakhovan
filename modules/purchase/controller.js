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
        const Setting = req.db.getModel("res.setting");
        let settings = await Setting.read_to_object('pu.default');
        res.render('purchase:order/form', {
            statuses: Order.statuses(),
            record: req.query.id,
            copy: req.query.copy,
            spendable_categories: await Spendable.categories(),
            payment_methods: Order.payment_methods(),
            settings,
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

/**
 * Bảng kiểm soát rủi ro tồn kho của một đơn mua (?order=<id>).
 * Thin adapter: check quyền → nạp tham số chính sách → render. Số liệu do Vue gọi
 * pu.order.risk.analyze() lấy về.
 */
ctrl.order_risk = async function (req, res, next) {
    try {
        req.required(_actions.RISK_VIEW);
        const Risk = req.db.getModel('pu.order.risk', {user: req.user});
        res.render('purchase:order/risk', {
            order: req.query.order || 0,
            params: await Risk.read_params(),
            rules: require('./lib/risk-flags').RULES,
            can_save: req.allowTo(_actions.RISK_SAVE),
            can_view_price: req.allowTo(_actions.VIEW_PRICE),
        });
    } catch (e) {
        next(e)
    }
}

/**
 * Danh sách kế hoạch đặt hàng đã lưu (chủ hàng × kho × tháng).
 * Từng dòng có link mở trang form để xem/sửa.
 */
ctrl.order_plan_list = async function (req, res, next) {
    try {
        req.required(_actions.PLAN_VIEW);
        res.render('purchase:order/plan_list', {
            can_save: req.allowTo(_actions.PLAN_SAVE),
        });
    } catch (e) {
        next(e)
    }
}

/**
 * Trang form kế hoạch đặt hàng của một (chủ hàng × kho × tháng). Nhận qua query params
 * ?owner=&warehouse=&month=YYYY-MM để prefill bộ lọc. Không có params → mở trắng.
 */
ctrl.order_plan = async function (req, res, next) {
    try {
        req.required(_actions.PLAN_VIEW);
        res.render('purchase:order/plan', {
            can_save: req.allowTo(_actions.PLAN_SAVE),
            can_history: req.allowTo(_actions.PLAN_HISTORY),
            preset: {
                owner: parseInt(req.query.owner, 10) || 0,
                warehouse: parseInt(req.query.warehouse, 10) || 0,
                month: req.query.month || '',
            },
        });
    } catch (e) {
        next(e)
    }
}

/**
 * Trang so sánh kế hoạch với thực tế mua trong tháng. Nhận ?owner=&warehouse=&month=YYYY-MM.
 * Dữ liệu do Vue gọi pu.order.plan.compare()/save_notes().
 */
ctrl.order_plan_compare = async function (req, res, next) {
    try {
        req.required(_actions.PLAN_VIEW);
        res.render('purchase:order/plan_compare', {
            can_save: req.allowTo(_actions.PLAN_SAVE),
            can_history: req.allowTo(_actions.PLAN_HISTORY),
            preset: {
                owner: parseInt(req.query.owner, 10) || 0,
                warehouse: parseInt(req.query.warehouse, 10) || 0,
                month: req.query.month || '',
            },
        });
    } catch (e) {
        next(e)
    }
}

ctrl.orders_return = async function (req, res, next) {
    try {
        const OrderReturn = req.db.getModel("pu.order.return", {user: req.user});
        req.required(_actions.VIEW_ORDER);
        res.render('purchase:order_return/list', {
            statuses: OrderReturn.statuses(),
        });
    } catch (e) {
        next(e)
    }
}


ctrl.order_return_form = async function (req, res, next){
    try{
        req.required(_actions.VIEW_ORDER);
        const Order = req.db.getModel("pu.order", {user: req.user});
        const OrderReturn = req.db.getModel("pu.order.return", {user: req.user});
        const Fee = req.db.getModel('pu.order.return.fee');
        const Setting = req.db.getModel("res.setting");
        let settings = await Setting.read_to_object('pu.default');

        let status_allow = [40, 50, 80];
        let oid = req.query.order;
        if(req.query.order) {
            try {
                let rs = await Order.findById(req.query.order);
                if(rs) {
                    if(status_allow.indexOf(rs.status) < 0) {
                        oid = 0;
                    }
                }
            } catch (e) {
                oid = 0;
            }
        }

        res.render('purchase:order_return/form', {
            statuses: OrderReturn.statuses(),
            record: req.query.id,
            order_id: oid,
            settings,
            fee_categories: await Fee.categories(),
        })
    }catch(e){
        next(e)
    }
}
module.exports = ctrl;

const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

ctrl.xnt = async function (req, res, next) {
    try {
        req.required(_actions.REPORT_XNT);
        res.render('warehouse:report/xnt');
    } catch (e) {
        next(e)
    }
}
ctrl.stock_card = async function (req, res, next) {
    try {
        req.required(_actions.REPORT_CARD);
        res.render('warehouse:report/stock_card');
    } catch (e) {
        next(e)
    }
}
ctrl.by_expires = async function (req, res, next) {
    try {
        req.required(_actions.REPORT_CARD);
        res.render('warehouse:report/by_expires');
    } catch (e) {
        next(e)
    }
}
ctrl.by_location = async function (req, res, next) {
    try {
        req.required(_actions.REPORT_CARD);
        res.render('warehouse:report/by_location');
    } catch (e) {
        next(e)
    }
}
ctrl.expiring = async function (req, res, next) {
    try {
        req.required(_actions.REPORT_CARD);
        res.render('warehouse:report/expiring');
    } catch (e) {
        next(e)
    }
}
module.exports = ctrl;

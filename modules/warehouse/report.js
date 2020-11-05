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

module.exports = ctrl;

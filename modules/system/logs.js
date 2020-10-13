const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

ctrl.list = async function (req, res, next) {
    try {
        req.required(_actions.MANAGER);
        res.render('system:logs');
    } catch (e) {
        next(e)
    }
}

module.exports = ctrl;

const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

/**
 * Quản lý danh sách các cấp (vnpost/tỉnh/huyện)
 * @param {*} req 
 * @param {*} res 
 * @param {*} next 
 */
ctrl.agency = async function (req, res, next) {
    try {
        req.required(_actions.MANAGE)
        //todo
    } catch (e) {
        next(e)
    }
}


module.exports = ctrl;

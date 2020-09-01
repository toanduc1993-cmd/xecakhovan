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

/**
 * Quản lý chính sách hoa hồng.
 * @param {*} req 
 * @param {*} res 
 * @param {*} next 
 */
ctrl.policy = async function (req, res, next) {
    try {
        req.required(_actions.MANAGE_COMMISSION_POLICY)
        //todo
    } catch (e) {
        next(e)
    }
}

ctrl.home = async function (req, res, next){
    try{
        //todo
    }catch(e){
        next(e);
    }
}

module.exports = ctrl;

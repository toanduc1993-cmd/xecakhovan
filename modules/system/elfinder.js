// const saga = require('../../saga'),
//     auth = saga.auth,
//     db = saga.db;

var ctrl = {};
const _actions = require('./auth');
ctrl.fm = function (req, res, next) {
    try {
        req.required(_actions.UPLOAD_FILES);
        res.render('system:fileman/elfinder')
    } catch (e) {
        next(e)
    }
}

ctrl.fm_mce = function (req, res, next) {
    try {
        req.required(_actions.UPLOAD_FILES);
        res.render('system:fileman/elfinder_mce')
    } catch (e) {
        next(e)
    }
}

module.exports = ctrl;

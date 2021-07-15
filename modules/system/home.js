// const saga = require('../../saga'),
//     config = saga.config;
const passport = require('passport');

var ctrl = {};

ctrl.login = function (req, res, next) {
    if (req.user) {
        return res.redirect(req._url('admin-dashboard'))
    }
    var error = '';
    if(req.session.error) {
        error = req.session.error;
        req.session.error = null;
    }
    res.render('login', { title: config.app_name, error: error });
}

ctrl.processLogin = function (req, res, next) {
    passport.authenticate('local', function (err, user, info) {
        if (err) { return next(err); }
        if (!user) {
            if (req.query.noredirect == 'true'){
                return res.json({ok: false, message: 'Sai tên hoặc mật khẩu'});
            }else{
                req.session.error = 'Sai tên hoặc mật khẩu';
                return res.redirect(req._url('login'));
            }
        }
        req.logIn(user, function (err) {
            if (err) { return next(err); }
            let _redirect = user.is_external ? req._url("portal-home") : req._url("admin-dashboard");
            if (req.session.return_url){
                _redirect = req.session.return_url;
                delete req.session.return_url;
            }
            if (req.query.noredirect=='true'){
                return res.json({ok: true, url: _redirect});
            }else{
                //TODO: redirect to user-specific url
                return res.redirect(_redirect);
            }
        });
    })(req, res, next);
}

ctrl.logout = function (req, res, next) {
    req.session.destroy(function () {
        res.redirect(req._url('login'));
    });
}

module.exports = ctrl;

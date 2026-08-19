// const saga = require('../../saga'),
//     config = saga.config;
const passport = require('passport');
const {ACCOUNT_TYPE} = require('./models/user');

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
    // `config` chưa bao giờ được khai báo trong file này (dòng require ở đầu file bị comment
    // từ commit đầu tiên) — GET /system/login ném ReferenceError. Lấy từ req.core, là chỗ
    // auth.middleware() gắn app vào request.
    res.render('login', { title: req.core.config.app_name, error: error });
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
        // Tài khoản App BTNET Member KHÔNG có phiên web quản trị: chặn TRƯỚC req.logIn để
        // không tạo session. Đã xác thực đúng mật khẩu nên không báo "sai mật khẩu" —
        // báo đúng lý do: sai kênh đăng nhập.
        if (user.account_type === ACCOUNT_TYPE.MEMBER) {
            const message = 'Tài khoản thành viên chỉ đăng nhập trên ứng dụng BTNET Member';
            if (req.query.noredirect == 'true'){
                return res.json({ok: false, message});
            }
            req.session.error = message;
            return res.redirect(req._url('login'));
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

const core = require('template-core');
var ctrl = {};
const _actions = require('./auth'), fs = require('fs');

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

ctrl.list = async function (req, res, next) {
    try {
        req.required(_actions.MANAGE_USER);
        res.render('system:users', {users: [], roles: []});
    } catch (e) {
        next(e)
    }
}

ctrl.roles = async function (req, res, next) {
    try {
        req.required(_actions.MANAGE_USER);
        if (req.query.id){
            let permissions = core.currentApp.auth.permissions;
            let keys = Object.keys(core.currentApp.auth.permissionKey);
            res.render('system:role-detail', {recordId: req.query.id, permissions, keys});
        }else{
            res.render('system:roles');
        }
    } catch (e) {
        next(e)
    }
}

ctrl.aclChanged = async function(req, res, next){
    try {
        req.required(_actions.MANAGE_USER);
        core.currentApp.sessionStore.all((err, sessions)  => {
            if (err){
                return;
            }
            for(let i=0; i<sessions.length; i++){
                if (req.body.user){
                    if (sessions[i].password.user == req.body.user){
                        sessions[i].permissionfp = '';
                        core.currentApp.sessionStore.set(sessions[i].id, sessions[i], () => {

                        })
                        break;
                    }
                }else{
                    //force all session to update
                    sessions[i].permissionfp = '';
                    core.currentApp.sessionStore.set(sessions[i].id, sessions[i], () => {

                    })
                }
            }
        })
        res.json({});
    } catch (e) {
        next(e)
    }
}

ctrl.profile = async function (req, res, next) {
    try {
        res.render('system:profile');
    } catch (e) {
        next(e)
    }
}

ctrl.myprofile = async function (req, res, next) {
    try {
        const User = req.db.getModel('user');
        let user = await User.findById(req.user.id, {
            includes: ['party_id'],
            fields: [
                'account.id', 
                'account.name', 
                'account.username', 
                'account.email', 
                'account.active', 
                'party_id.avatar', 'party_id.mobile']
        });
        user.avatar = user.party_id_avatar;
        user.mobile = user.party_id_mobile;

        const Preference = req.db.getModel('user.preference');
        let pref = await Preference.search([['userid', '=', req.user.id]]);
        let preference = {
            'telegram_id': 0,
            'notify_telegram': false,
            'telegram_registering': '0',
        };
        for(let p of pref){
            preference[p.pkey] = p.pvalue;
        }
        preference.notify_telegram = preference.notify_telegram == 'true';
        res.json({user, preference});
    } catch (e) {
        next(e)
    }
}

ctrl.updateProfile = async function(req, res, next){
    try {
        let args = {
            id: req.user.id,
            name: req.body.name,
            email: req.body.email,
            avatar: req.body.avatar,
            mobile: req.body.mobile,
        }
        let result = await core.currentApp.db.write("user", args);
        res.json({ok: true, message: "Thành công!"});
    } catch (error) {
        req.core.logger.error({err: error.message}, 'request error');
        res.status(500).json({ok: false, message: error.message});
    }
}

ctrl.updateMyPassword = async function(req, res, next){
    try {
        let data = req.body;
        let args = {
            id: req.user.id,
            password: data.password,
            force_change_password: false,
        }
        const User = req.db.getModel('user');
        await User.check_password_policy(data.password);
        const currentUser = await User.findForAuth(req.user.username);
        if (!currentUser || currentUser.id !== req.user.id) {
            return res.status(400).json({ok: false, message: "Mật khẩu cũ không chính xác!"});
        }
        const isValid = await core.currentApp.auth.verify(currentUser.password, data.currentPassword);
        if (!isValid){
            return res.status(400).json({ok: false, message: "Mật khẩu cũ không chính xác!"})
        }
        await req.db.write("user", args);
        res.json({ok: true, message: "Thành công!"});
    } catch (error) {
        req.core.logger.error({err: error.message}, 'request error');
        res.status(500).json({ok: false, message: error.message});
    }
}

module.exports = ctrl;

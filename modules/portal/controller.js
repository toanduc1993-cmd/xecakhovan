const core = require('template-core');
var ctrl = {};

ctrl.home = async function (req, res, next) {
    try {
        res.render('portal/home');
    } catch (e) {
        next(e)
    }
}

ctrl.module = async function(req, res, next){
    res.render(`${req.params.module}:portal/${req.params.page}`, (err, html) => {
       if (err){
           res.render('portal/home')
       }else{
           res.send(html);
       }
    });
}

ctrl.profile = async function (req, res, next) {
    try {
        let user = await core.currentApp.db.get('user', req.user.id);
        res.render('portal/profile', {user});
    } catch (e) {
        next(e)
    }
}

ctrl.updateProfile = async function(req, res, next){
    try {
        let args = {
            id: req.user.id,
            name: req.body.name,
            email: req.body.email
        }
        let result = await req.db.write("user", args);
        res.json({ok: true, message: "Thành công!"});
    } catch (error) {
        req.core.logger.error({err: error.message}, 'portal error');
        res.status(500).json({ok: false, message: error.message});
    }
}

ctrl.updateMyPassword = async function(req, res, next){
    try {
        let data = req.body;
        let args = {
            id: req.user.id,
            password: data.password
        }
        const User = req.db.getModel('user');
        const currentUser = await User.findById(req.user.id);
        const isValid = await req.db.app.auth.verify(currentUser.password, data.currentPassword);
        if (!isValid){
            return res.status(400).json({ok: false, message: "Mật khẩu cũ không chính xác!"})
        }
        await req.db.write("user", args);
        res.json({ok: true, message: "Thành công!"});
    } catch (error) {
        req.core.logger.error({err: error.message}, 'portal error');
        res.status(500).json({ok: false, message: error.message});
    }
}

ctrl.my_address = async function(req, res, next){
    try{
        let address = req.db.getModel('res.address');
        let my = await address.search([['party', '=', req.user.party_id]], {});
        res.json({
            data: my,
            meta: {
                page: 1, pages: 1, perpage: 1, total: my.length
            }
        });
    }catch(e){
        req.core.logger.error({err: e.message}, 'portal error');
        res.status(500).json({message: e.message})
    }
}

module.exports = ctrl;

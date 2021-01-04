const jwt = require('jsonwebtoken');
var ctrl = {
    async login(req, res, next){
        const {username, password} = req.body;
        const User = req.db.getModel('user');
        let pass = req.core.auth.hash(password);
        try{
            let user = await User.findOne([['username', '=', username], ['password', '=', pass], ['active', '=', true]]);
            let token = jwt.sign({sub: user.id, permission: ''}, req.core.config.security.secret);//safe?
            res.json({
                token
            })
        }catch(e){
            res.status(401).json({});
        }
    }
}

module.exports = ctrl;
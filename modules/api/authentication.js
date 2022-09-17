const jwt = require('jsonwebtoken');
const moment = require('moment');

var ctrl = {
    async login(req, res, next){
        const {username, password} = req.body;
        const User = req.db.getModel('user');
        try{
            let pass = req.core.auth.hash(password);
            let user = await User.findOne([['username', '=', username], ['password', '=', pass], ['active', '=', true]]);
            let exp = moment().add(15, 'minutes').unix();
            let token = jwt.sign({
                sub: user.id, 
                permission: '',
                exp,
            }, req.core.config.security.secret);//safe?
            res.json({
                token,
                exp, 
            })
        }catch(e){
            res.status(401).json({});
        }
    }
}

module.exports = ctrl;
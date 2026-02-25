const jwt = require('jsonwebtoken');
const moment = require('moment');
const crypto = require('crypto');

async function create_refresh_token(userId, device, redis){
    const hash = crypto.randomBytes(64).toString('hex');
    const refreshToken = `${userId}.${hash}`;
    await redis.set(`refresh_token:${userId}:${device}`, refreshToken, 'EX', 60 * 60 * 24 * 30);
    return refreshToken;
}
var ctrl = {
    async login(req, res, next){
        const {username, password, device} = req.body;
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

            if (device && device.length > 5 && device.length < 100){
                const refreshToken = await create_refresh_token(user.id, device, req.db.redis);
                return res.json({
                    token,
                    exp, 
                    refreshToken,
                })
            }
            res.json({
                token,
                exp, 
                refreshToken: null,
            })
        }catch(e){
            res.status(401).json({});
        }
    },
    
    async refreshToken(req, res, next){
        const {refreshToken, device} = req.body;
        const User = req.db.getModel('user');
        try{
            if (!refreshToken || !device || device.length <= 5 || device.length >= 100){
                return res.status(401).json({message: "Unauthenticated"});
            }
            let userId = refreshToken.split(".")[0];
            let storedToken = await req.db.redis.get(`refresh_token:${userId}:${device}`);
            if (storedToken !== refreshToken){
                return res.status(401).json({message: "Unauthenticated"});
            }
            const user = await User.findById(userId);
            if (!user || !user.active){
                return res.status(401).json({message: "Unauthenticated"});
            }
            storedToken = await create_refresh_token(userId, device, req.db.redis);
            let exp = moment().add(15, 'minutes').unix();
            let token = jwt.sign({
                sub: userId, 
                permission: '',
                exp,
            }, req.core.config.security.secret);
            res.json({
                token,
                exp, 
                refreshToken: storedToken,
            })
        }catch(e){
            req.core.logger.error({msg: e.message, stack: e.stack}, "Failed to refresh token");
            res.status(401).json({message: "Unauthenticated"});
        }
    }
}

module.exports = ctrl;
const jwt = require('jsonwebtoken');
const moment = require('moment');
const crypto = require('crypto');
const { ok, fail } = require('template-core/lib/response');

async function create_refresh_token(userId, device, redis){
    const hash = crypto.randomBytes(64).toString('hex');
    const refreshToken = `${userId}.${hash}`;
    await redis.set(`refresh_token:${userId}:${device}`, refreshToken, 'EX', 60 * 60 * 24 * 30);
    return refreshToken;
}
const ctrl = {
    async login(req, res, next){
        const {username, password, device} = req.body;
        if (typeof username !== 'string' || typeof password !== 'string') {
            return res.status(401).json(fail('INVALID_REQUEST', 'username/password must be strings', {request_id: req.id}));
        }
        const User = req.db.getModel('user');
        try{
            const user = await User.findForAuth(username);
            if (!user || !(await req.core.auth.verify(user.password, password))) throw new Error('Invalid credentials');
            if (!user.password.startsWith('$argon2')) {
                req.core.auth.hashAsync(password)
                    .then(newHash => User._write({ id: user.id, password: newHash }, {}, { no_db_log: true }))
                    .catch(e => req.core.logger.warn({err: e.message, user_id: user.id}, 'login rehash failed'));
            }
            const exp = moment().add(15, 'minutes').unix();
            const token = jwt.sign({
                sub: user.id,
                permission: '',
                exp,
            }, req.core.config.security.secret);

            let refreshToken = null;
            if (device && device.length > 5 && device.length < 100){
                refreshToken = await create_refresh_token(user.id, device, req.db.redis);
            }
            res.json(ok({token, exp, refreshToken}));
        }catch(e){
            res.status(401).json(fail('UNAUTHENTICATED', 'Invalid credentials', {request_id: req.id}));
        }
    },

    async refreshToken(req, res, next){
        const {refreshToken, device} = req.body;
        const User = req.db.getModel('user');
        try{
            if (!refreshToken || !device || device.length <= 5 || device.length >= 100){
                return res.status(401).json(fail('UNAUTHENTICATED', 'Unauthenticated', {request_id: req.id}));
            }
            const userId = refreshToken.split(".")[0];
            let storedToken = await req.db.redis.get(`refresh_token:${userId}:${device}`);
            if (storedToken !== refreshToken){
                return res.status(401).json(fail('UNAUTHENTICATED', 'Unauthenticated', {request_id: req.id}));
            }
            const user = await User.findById(userId);
            if (!user || !user.active){
                return res.status(401).json(fail('UNAUTHENTICATED', 'Unauthenticated', {request_id: req.id}));
            }
            storedToken = await create_refresh_token(userId, device, req.db.redis);
            const exp = moment().add(15, 'minutes').unix();
            const token = jwt.sign({
                sub: userId,
                permission: '',
                exp,
            }, req.core.config.security.secret);
            res.json(ok({token, exp, refreshToken: storedToken}));
        }catch(e){
            req.core.logger.error({msg: e.message, stack: e.stack, request_id: req.id}, "Failed to refresh token");
            res.status(401).json(fail('UNAUTHENTICATED', 'Unauthenticated', {request_id: req.id}));
        }
    },

    /**
     * XECA (SPEC app tài xế B3): huỷ refresh token của đúng cặp user + device. Chỉ xoá khi token khớp;
     * luôn trả ok để không lộ phiên nào đang tồn tại. Access token (15 phút) tự hết hạn.
     */
    async logout(req, res, next){
        const {refreshToken, device} = req.body;
        try{
            const userId = refreshToken.split(".")[0];
            const key = `refresh_token:${userId}:${device}`;
            if (await req.db.redis.get(key) === refreshToken) await req.db.redis.del(key);
            res.json(ok({logged_out: true}));
        }catch(e){
            req.core.logger.error({msg: e.message, stack: e.stack, request_id: req.id}, "Failed to logout");
            next(e);
        }
    }
}

module.exports = ctrl;
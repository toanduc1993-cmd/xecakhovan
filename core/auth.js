var BitArray = require('bit-array'),
    crypto = require('crypto'),
    _ = require("lodash");
const argon2 = require('argon2');
const { AccessError } = require('./errors')

function Auth(app, args){
    this.app = app;
    this.config = args;
    this.permissions = [];
    this.permissionCount = 0;
    this.permissionKey = {};
    this.permissionSize = 256;
    this.footprint = "0";
}

Auth.prototype.register = function (m, permissions) {
    var arr = _.values(permissions);
    if (!arr.length) { return; }
    arr = arr.filter(i => i.id);

    for(let i=0; i<arr.length; i++){
        this.permissionKey[arr[i].id] = this.permissionCount++;
    }
    this.permissions.push({
        name: m,
        items: arr
    });
    while(this.permissionSize < this.permissionCount){
        this.permissionSize += 8;
    }
    let fpstring = Object.keys(this.permissionKey).join(";");
    this.footprint = crypto.createHash('md5').update(fpstring).digest('hex');
}

Auth.prototype.authenticated = function (req, res, next) {
    if (!req.user) {
        if (!req.session.return_url){
            req.session.return_url = req.originalUrl;
        }
        return res.redirect("/system/login");
    } else {
        let url_profile = req._url('user-profile');
        if (req.user.force_change_password == true 
            && req.originalUrl != req._url('user-update-my-password')
            && url_profile != req.originalUrl){
            return res.redirect(url_profile);
        }
        next();
    }
}
Auth.prototype._get_action_id = function(action){
    switch(typeof action){
        case "string": return this.permissionKey[action];
        case "number": return action;
        case "object": return this.permissionKey[action.id];
        default: return -1;
    }
}
Auth.prototype.grant = function(user, action){
    if (!user.permissions) {
        user.permissions = new BitArray(this.permissionSize);
    }
    let id = this._get_action_id(action);
    if (id >= 0){
        user.permissions.set(id, true);
    }
}
Auth.prototype.user_can = function(user, action){
    if (!user) return false;
    if (user.admin === true) return true;
    if (!user.permissions) return false;
    if (typeof action === "string"){
        let _act = this.permissionKey[action];
        return user.permissions.get(_act);
    }
    if (typeof action === "number") {
        return user.permissions.get(action);
    }
    if (typeof action === "object") {
        let _act = this.permissionKey[action.id];
        return user.permissions.get(_act);
    }
    return false;
}
Auth.prototype.get_permission_dict = async function(id){
    const User = this.app.db.getModel('user');
    let roles = await User.get_roles(id);
    let permissions = new BitArray(this.permissionSize);
    for (var i = 0; i < roles.length; i++) {
        var _role = roles[i];
        if (!_role.role_id_granted) {
            continue;
        }
        let grants = _role.role_id_granted.split(',');
        for (var j = 0; j < grants.length; j++) {
            permissions.set(this.permissionKey[grants[j]], true);
        }
    }
    return permissions;
}
Auth.prototype.middleware = function(){
    var self = this;
    return async function(req, res, next){
        //this might not the best place to put this config
        res.locals.basedir = self.app.view_basedir;
        //==================
        res.locals.username = 'Guest';
        req.core = self.app;
        if (req.user){
            /**
             * in case of application reload and there's changes in the module
             * or module permission, the permissions cached in invalid
             * 
             * TODO: 
             * + truong hop role thay doi phan quyen
             * + truong hop user thay doi role
             */
            res.locals.username = req.user.username;
            if (req.session.permissions && req.session.permissionfp == self.footprint && self.app.config.env != "development") {
                req.user.permissions = new BitArray(self.permissionSize, req.session.permissions);
            }else{
                var _roles = await self.app.db.search('role', [], {});
                req.user.permissions = new BitArray(self.permissionSize);
                for (var i = 0; i < _roles.length; i++) {
                    var _role = _roles[i];
                    if (!_role.granted) {
                        continue;
                    }
                    if (req.user.roles.indexOf(_role.id) >= 0) {
                        let grants = _role.granted.split(',');
                        for (var j = 0; j < grants.length; j++) {
                            req.user.permissions.set(self.permissionKey[grants[j]], true);
                        }
                    }
                }
                req.session.permissions = req.user.permissions.toHexString();
                req.session.permissionfp = self.footprint;
            }
        }

        req.allowTo = function (action) {
            if (!req.user) return false;
            if (req.user.admin === true) return true;
            if (typeof action === "string"){
                let _act = self.permissionKey[action];
                return req.user.permissions.get(_act);
            }
            if (typeof action === "number") {
                return req.user.permissions.get(action);
            }
            if (typeof action === "object") {
                let _act = self.permissionKey[action.id];
                return req.user.permissions.get(_act);
            }
            return false;
        }
        req.required = function(...actions){
            for(let i=0; i<actions.length; i++){
                if (req.allowTo(actions[i])) {return true}
            }
            let err = new AccessError("Access denied!");
            err.status = 403;
            throw err;
        }
        req.isInRole = function (role) {
            if (req.user && req.user.roles) {
                return (req.user.roles.indexOf(role) >= 0)
            }
            return false;
        }
        //
        req._usage_object = {
            _created: moment().valueOf(),
            started: new Date(),
            username: req.user ? req.user.username : 'guest',
            url: req.path,
            action: '-',
            info: {query: req.query}
        }
        function afterResponse() {
            res.removeListener('finish', afterResponse);
            res.removeListener('close', afterResponse);
    
            const Usage = self.app.db.getModel('sys.usage');
            let usage = req._usage_object;
            usage.duration = moment().valueOf() - usage._created;
            //với module api thì đến đây mới biết username.
            usage.username = req.user ? req.user.username : 'guest';
            Usage.write(usage).catch(e => {
                self.app.logger.error({err: e.message, usage}, 'usage write failed');
            });
        }
        res.on('finish', afterResponse);
        res.on('close', afterResponse);
        next();
    }
}

/** PASSPORT */
var LocalStrategy = require('passport-local').Strategy;
Auth.prototype.LocalStrategy = function(){
    let self = this;
    let strategy = new LocalStrategy(
        async function (username, password, done) {
            try {
                const User = self.app.db.getModel("user");
                const user = await User.findForAuth(username);
                if (!user) {
                    User.login_failed(username);
                    return done(null, false);
                }
                const isValid = await self.verify(user.password, password);
                if (!isValid) {
                    User.login_failed(username);
                    return done(null, false);
                }
                if (!user.password.startsWith('$argon2')) {
                    const newHash = await self.hashAsync(password);
                    await User._write({ id: user.id, password: newHash }, {}, { no_db_log: true });
                }
                User.last_login(user.id);
                done(null, user);
            } catch (error) {
                self.app.logger.error({ 
                    stack: error.stack,
                    err: error.message, username }, 'Authentication error');
                done(new Error('Authentication failed'), false);
            }
        }
    );
    return strategy;
}
Auth.prototype.serializeUser = function (user, done) {
    done(null, user.id);
}
Auth.prototype.deserializeUser = function (id, done) {
    const User = this.app.db.getModel('user');
    User.read([['id', '=', id]], {
        includes: ['party_id'],
        fields: ['account.*', 'party_id.avatar']
    }).then(function (users) {
        let user = users[0];
        if (user){
            delete user.password;
            user.avatar = user.party_id_avatar || '/themes/metronic/media/users/default.jpg';
            done(null, user);
        }else{
            done(new Error("User not found"));
        }
    }).catch(function (e) {
        done(e);
    });
}

/********/
var sjcl = require('sjcl');
const moment = require('moment');

var kdfbinary = function (password, salt, iterations, length) {
    length = length || 512;
    salt = sjcl.codec.base64.toBits(salt);
    var hash = sjcl.hash.sha256.hash(sjcl.hash.sha256.hash(password));
    var prff = function (key) {
        return new sjcl.misc.hmac(hash, sjcl.hash.sha1);
    };
    return sjcl.misc.pbkdf2(hash, salt, iterations, length, prff);
};
var sha256 = function (data) {
    return Buffer.from(crypto.createHash('sha256').update(data).digest('binary'), 'binary');
};
var sha256sha256 = function (data) {
    return sha256(sha256(data));
};

// Legacy sync hash — kept only for verifying old stored hashes during login migration
Auth.prototype.hash = function(text){
    if (!text) {
        throw new Error('Expect string for hash');
    }
    var kdfb = kdfbinary(text, this.config.secret, this.config.iterations);
    var kdfb64 = sjcl.codec.base64.fromBits(kdfb);
    var keyBuf = Buffer.from(kdfb64);
    var passphrase = sha256sha256(keyBuf).toString('base64');
    return passphrase;
}

// New async hash using argon2id — use this for all new password writes
Auth.prototype.hashAsync = async function(text){
    if (!text) throw new Error('Expect string for hash');
    return argon2.hash(text, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3 });
}

// Verify password against stored hash — handles both argon2id and legacy pbkdf2
Auth.prototype.verify = async function(storedHash, plaintext){
    if (!storedHash || !plaintext) return false;
    if (storedHash.startsWith('$argon2')) {
        return argon2.verify(storedHash, plaintext);
    }
    return storedHash === this.hash(plaintext);
}

module.exports = Auth;

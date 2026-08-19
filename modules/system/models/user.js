const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

/**
 * Loại tài khoản trên bảng credential dùng chung `account`.
 * SYSTEM: nhân sự nội bộ + tài khoản tích hợp — được vào web quản trị.
 * MEMBER: tài khoản App BTNET Member (link qua bt_member_account) — CHỈ dùng trên app,
 *         bị chặn ở web quản trị (system/home.processLogin + middleware /system).
 */
const ACCOUNT_TYPE = {SYSTEM: 'system', MEMBER: 'member'};

class User extends Model {
    constructor(db){
        let party = db.getModel("res.party");
        super("account", {
            id: {pk: true, datatype: "serial"},
            name: {datatype: "VARCHAR(100)", label: "Tên"},
            username: {datatype: "VARCHAR(50)", unique: true, required: true, label: "Tên đăng nhập"},
            password: {datatype: "VARCHAR(250)", required: true, label: "Mật khẩu"},
            email: {datatype: "VARCHAR(355)", unique: true, label: "Email"},
            active: {datatype: "BOOLEAN", required: true, label: "Hoạt động"},
            admin: {datatype: "BOOLEAN", required: true, importable: false},
            last_login: {datatype: "TIMESTAMP"},
            party_id: {datatype: DATATYPES.INTEGER, relationship: {model: party}, required: true, unique: true},
            is_external: {datatype: DATATYPES.BOOLEAN, required: true, label: "Portal User"},
            // 'system' = nhân sự nội bộ/tích hợp, 'member' = tài khoản App BTNET Member.
            // Bất biến sau khi tạo (xem write()) — đổi loại tài khoản = đổi ranh giới truy cập.
            account_type: {datatype: "VARCHAR(20)", required: true, label: "Loại tài khoản", default: "'system'"},
            force_change_password: {datatype: "BOOLEAN", label: "Phải đổi mật khẩu", default: false},
            login_failure_count: {datatype: DATATYPES.INTEGER, label: "Login Failure", default: 0},
            // Định danh ĐỐI NGOẠI của tài khoản — claim `sub` trong IdToken cấp cho các app
            // SSO (ADR-0005). Không dùng `id` vì id là serial: lộ ra ngoài là lộ quy mô hệ
            // thống và cho phép dò tài khoản. Sinh 1 lần lúc tạo hàng, sau đó BẤT BIẾN —
            // đổi sso_sub = mọi RP coi như một người dùng khác.
            // Phải khai ở đây dù migration đã tạo cột: `db sync` DROP mọi cột model không biết.
            sso_sub: {datatype: "UUID", required: true, unique: true, importable: false,
                label: "SSO Subject", default: "gen_random_uuid()"},
        }, db)
        this.roles = new Model("account_role", {
            role_id: {pk: true, datatype: 'integer', relationship: {model: 'role', ondelete: 'CASCADE'}},
            user_id: {pk: true, datatype: 'integer', relationship: {model: this, ondelete: 'CASCADE'}},
        }, db);
        //xuat hien trong system logs
        this.roles.name = 'account.role';

        this.auth = db.app.auth;
        this.party = party;
        this._query_search_fields = ['name', 'username', 'email'];
    }

    permissions(){
        return {
            suggest: true,
            read: auth.MANAGER.id,
            write: auth.MANAGER.id
        }
    }

    async init(){
        await super.init()
        await this.roles.init();
    }
    async sync(){
        await super.sync()
        await this.roles.sync();
    }

    importable_fields(){
        let fields = super.importable_fields();
        fields.push({field: 'mobile', label: 'Số điện thoại'});
        return fields;
    }
    async get_roles(id){
        return this.roles.search([['user_id', '=', id]], {
            includes: ['role_id'],
            fields: ['account_role.*', 'role_id.name', 'role_id.granted']
        })
    }
    async write_external(args){
        delete args.admin;
        if (args.password){
            args.password = await this.auth.hashAsync(args.password);
        }else{
            delete args.password;
        }
        args.is_external = true;
        args.admin = false;
        return super.write(args)
    }

    last_login(id){
        return super._write({id: id, login_failure_count: 0, last_login: new Date()}, {}, {no_db_log: true})
    }
    async login_failed(username){
        let user = await this.first([['username', '=', username], ['active', '=', true]]);
        if (user){
            const Settings = this.db.getModel('res.setting');
            let max_failure_count = await Settings.readInt('sys.login.max_failure', 5);
            await this._write({
                id: user.id, 
                login_failure_count: user.login_failure_count + 1,
                active: (user.login_failure_count >= max_failure_count) ? false : undefined
            }, {}, {no_db_log: true});
        }
    }
    async check_password_policy(pass){
        const Settings = this.db.getModel('res.setting');
        let settings = await Settings.read_to_object('sys.password.policy');
        settings = Object.assign({
            'sys.password.policy.length': 10,
            'sys.password.policy.blacklist': '12345'
        }, settings);
        if (pass.length < parseInt(settings['sys.password.policy.length'])){
            throw new Error("Mật khẩu phải dài ít nhất "+settings['sys.password.policy.length']+" ký tự");
        }
        const blacklist = settings['sys.password.policy.blacklist'].split(';').filter(i => i != '');
        for(let b of blacklist){
            if (pass.indexOf(b) >= 0){
                throw new Error('Mật khẩu chứa cụm từ không an toàn');
            }
        }
    }
    async write(args, options){
        options = options || {};
        if (!options.create_admin){
            args.admin = false;
        }
        if (args.id){
            //khong cap nhat truong nay
            delete args.admin;
        }
        // sso_sub do DB sinh và bất biến. Cho ghi qua /model/write là mở đường cho hai chuyện:
        // gán trùng sub của người khác (mạo danh trên mọi app SSO), hoặc đổi sub để cắt đứt
        // liên kết tài khoản ở phía RP. Không có luồng nghiệp vụ nào cần sửa cột này.
        delete args.sso_sub;
        if (args.password){
            await this.check_password_policy(args.password);
            args.password = await this.auth.hashAsync(args.password);
        }else{
            delete args.password;
        }
        let roles = args.roles;
        let _client = await this.pool.connect();
        try{
            await _client.query("BEGIN");
            if (args.id){
                delete args.party_id;
                delete args.is_external;
                // Loại tài khoản bất biến: chặn nâng member → system (hoặc ngược lại) qua
                // /model/write chung. Đổi loại phải xoá + tạo lại có chủ đích.
                delete args.account_type;
                if (args.name){
                    let user = await this.findById(args.id);
                    await this.party.write({
                        name: args.name,
                        mobile: args.mobile,
                        avatar: args.avatar,
                        id: user.party_id
                    }, {_client});
                }
            }else{
                args.is_external = false;
                // Mặc định 'system': chỉ nơi provisioning member (bt.member.admin) mới được
                // khai báo 'member' — mọi đường tạo user khác không thể vô tình sinh member.
                args.account_type = args.account_type === ACCOUNT_TYPE.MEMBER
                    ? ACCOUNT_TYPE.MEMBER
                    : ACCOUNT_TYPE.SYSTEM;
                let party = await this.party.write({
                    name: args.name,
                    mobile: args.mobile
                }, {_client});
                args.party_id = party.id;
            }
            options._client = _client;
            let user = await super.write(args, options)
            //delete current roles
            if (args.roles){
                await this.roles.remove([['user_id', '=', user.id]], {_client});
                //insert new record
                for(let i=0; i<roles.length; i++){
                    await this.roles.write({user_id: user.id, role_id: roles[i]}, {return: false, _client});
                }
            }
            await _client.query("COMMIT");
            _client.emit('committed');
            return user;
        }catch(e){
            await _client.query("ROLLBACK");
            this.log.error({err: e.message}, 'user create transaction failed');
            throw e;
        }finally {
            _client.release();
        }
    }

    /**
     * Find user for tag
     * @param {*} domains 
     * @param {*} options 
     * @returns 
     */
    async suggest(domains, options){
        return super.search(domains, {
            q: options.q,
            limit: options.limit,
            fields: ['name', 'email', 'id', 'party_id']
        });
    }

    async search(domains, options){
        options = options || {};
        if (!options.fields){
            options.fields = this.columns;
        }
        options.fields = options.fields.filter(f => f != 'password');
        return super.search(domains, options);
    }

    /**
     * Read user including password hash — ONLY for authentication flows.
     * Bypasses the default password-stripping `search()` override.
     * Never expose the returned object to API responses.
     */
    async findForAuth(username){
        const rs = await this.pool.query({
            // account_type: cổng chặn member đăng nhập web quản trị nằm ngay sau bước xác thực
            // (passport LocalStrategy trả về CHÍNH dòng này) → phải có sẵn ở đây.
            text: `SELECT id, username, password, active, is_external, account_type, party_id, login_failure_count FROM ${this.tableName} WHERE username=$1 AND active=true LIMIT 1`,
            values: [username],
        });
        return rs.rows[0] || null;
    }
    async read(domains, options){
        let results = await this.search(domains, options);
        for(let i=0; i<results.length; i++){
            delete results[i].password;
            if (true){
                let roles = await this.roles.search([['user_id', '=', results[i].id]]);
                results[i].roles = roles.map(r => r.role_id);
            }
        }
        return results;
    }
}

module.exports = User;
module.exports.ACCOUNT_TYPE = ACCOUNT_TYPE;

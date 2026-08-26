const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

/**
 * Loại tài khoản trên bảng credential dùng chung `account`.
 * SYSTEM: nhân sự nội bộ + tài khoản tích hợp — được vào web quản trị.
 * MEMBER: tài khoản App BTNET Member (link qua bt_member_account) — CHỈ dùng trên app.
 * SSO:    tài khoản chỉ để đăng nhập vào ứng dụng liên kết qua OpenID Connect (ADR-0005).
 *
 * MEMBER và SSO đều bị chặn khỏi web quản trị — xem canUseAdminWeb().
 */
const ACCOUNT_TYPE = {SYSTEM: 'system', MEMBER: 'member', SSO: 'sso'};
const ACCOUNT_TYPES = Object.values(ACCOUNT_TYPE);

/**
 * Tài khoản có được vào web quản trị (/system) không?
 *
 * Viết dạng DANH SÁCH TRẮNG chứ không phải "chặn member": thêm loại tài khoản mới sau này
 * sẽ mặc định BỊ CHẶN thay vì mặc định được vào. Sai sót kiểu đó im lặng và chỉ lộ ra khi
 * ai đó đã vào được chỗ không nên vào.
 *
 * Cùng triết lý fail-closed với modules/api/api_scope.js (mọi account_type khác 'system'
 * đều là tài khoản bị giới hạn).
 */
function canUseAdminWeb(accountType) {
    // Giá trị TRỐNG = tài khoản chưa phân loại, coi như 'system'. Cột account_type là
    // NOT NULL DEFAULT 'system' nên trong DB không bao giờ trống; trường hợp này chỉ xảy ra
    // khi một đường code nạp user với tập cột rút gọn. Chặn ở đó là khoá nhầm nhân sự nội bộ
    // vì lý do không liên quan. Quyết định này có sẵn từ đợt phân loại member
    // (modules/btnet/test/test_member_account_type.js) — giữ nguyên.
    if (accountType === undefined || accountType === null || accountType === '') { return true }
    return accountType === ACCOUNT_TYPE.SYSTEM;
}

/**
 * Chuẩn hoá account_type lúc TẠO tài khoản.
 * Không khai gì = 'system' (giữ nguyên hành vi cũ). Khai sai thì NÉM, không im lặng đổi về
 * 'system': gõ nhầm 'ssoo' mà lặng lẽ thành tài khoản system là vô tình cấp quyền vào web
 * quản trị. Tách ra hàm riêng để kiểm thử được mà không phải dựng cả đường ghi DB.
 */
function normalizeAccountType(value) {
    if (value === undefined || value === null || value === '') {
        return ACCOUNT_TYPE.SYSTEM;
    }
    if (!ACCOUNT_TYPES.includes(value)) {
        throw new Error(`Loại tài khoản "${value}" không hợp lệ (${ACCOUNT_TYPES.join(' | ')})`);
    }
    return value;
}

/** Lý do từ chối, nói đúng "sai kênh đăng nhập" thay vì để người dùng tưởng sai mật khẩu. */
function adminWebDeniedMessage(accountType) {
    switch (accountType) {
        case ACCOUNT_TYPE.MEMBER:
            return 'Tài khoản thành viên chỉ đăng nhập trên ứng dụng BTNET Member';
        case ACCOUNT_TYPE.SSO:
            return 'Tài khoản SSO chỉ dùng để đăng nhập vào ứng dụng liên kết, không dùng cho trang quản trị';
        default:
            return 'Tài khoản này không được truy cập trang quản trị';
    }
}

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
            // computed: giá trị do DEFAULT gen_random_uuid() của Postgres sinh, KHÔNG đến từ
            // args. Thiếu cờ này thì validate() coi required là "client phải gửi lên" và mọi
            // lần tạo tài khoản đều chết với 'Trường "SSO Subject" là bắt buộc' — trong khi
            // write() lại cố tình delete args.sso_sub. computed chỉ tha bước kiểm bắt buộc;
            // DDL vẫn là UUID NOT NULL UNIQUE DEFAULT gen_random_uuid().
            sso_sub: {datatype: "UUID", required: true, computed: true, unique: true, importable: false,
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
                args.account_type = normalizeAccountType(args.account_type);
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
            // Danh sách cột ở đây là HỢP ĐỒNG, không phải tối ưu vặt: passport LocalStrategy
            // trả về CHÍNH dòng này và express gán nó thành req.user cho hết request đăng
            // nhập. Cột nào thiếu ở đây thì mọi thứ chạy ngay sau bước xác thực đều thấy
            // undefined, trong khi các request sau lại thấy đủ (deserializeUser đọc account.*)
            // — sai lệch chỉ lộ ra ở đúng luồng đăng nhập, rất khó truy.
            //   account_type — cổng chặn member đăng nhập web quản trị nằm ngay sau bước này.
            //   sso_sub      — accountId của phiên OIDC, lấy ngay trong POST /sso/interaction.
            //   admin        — nhánh admin đi qua mọi cổng phân quyền (core/auth.allowTo).
            // Thêm cột mới vào bảng account mà luồng login cần đọc thì phải bổ sung vào đây.
            text: `SELECT id, username, password, active, admin, is_external, account_type, sso_sub, party_id, login_failure_count FROM ${this.tableName} WHERE username=$1 AND active=true LIMIT 1`,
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
module.exports.ACCOUNT_TYPES = ACCOUNT_TYPES;
module.exports.canUseAdminWeb = canUseAdminWeb;
module.exports.normalizeAccountType = normalizeAccountType;
module.exports.adminWebDeniedMessage = adminWebDeniedMessage;

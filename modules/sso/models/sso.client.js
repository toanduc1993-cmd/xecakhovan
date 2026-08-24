const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { validate: validateRedirectUri } = require('../lib/redirect_uri');
const required = true;

// Lấy thẳng từ nguồn sự thật thay vì chép lại: chép lại thì thêm loại tài khoản mới ở
// system mà quên sửa ở đây là màn cấu hình client thiếu lựa chọn, im lặng.
// Import file model trực tiếp (không qua db.getModel) nên không phụ thuộc thứ tự nạp module
// — cùng cách modules/api/api_scope.js đang làm.
const { ACCOUNT_TYPES } = require('../../system/models/user');

const AUTH_METHODS = ['client_secret_basic', 'none'];
const APPLICATION_TYPES = ['web', 'native'];

// Cột JSONB phải tự JSON.stringify trước khi đưa xuống pg.
//
// Framework chỉ serialize JSONB ở nhánh upsert của base.js (_upsert → to_value); nhánh
// INSERT/UPDATE thường thì `sql.values = fields.map(f => args[f])` — mảng JS đi thẳng vào
// pg, và pg chuyển mảng thành ARRAY LITERAL của Postgres (`{"system"}`), không phải JSON
// → 'invalid input syntax for type json'.
//
// Đây là hụt của framework chứ không riêng model này; các model khác đã tự vá tương tự
// (rt.route.line.js, rt.visit.js). Vá tại tầng model để MỌI đường ghi (màn quản trị, script,
// /model/write) đều đi qua một chỗ.
const JSONB_FIELDS = ['allowed_account_types', 'post_logout_redirect_uris'];

function serializeJsonb(args) {
    for (const f of JSONB_FIELDS) {
        // undefined = không đụng tới cột; null = xoá giá trị. Cả hai đều không stringify.
        if (args[f] !== undefined && args[f] !== null && typeof args[f] !== 'string') {
            args[f] = JSON.stringify(args[f]);
        }
    }
    return args;
}

/**
 * sso_client — ứng dụng RP được phép dùng tài khoản lilog để đăng nhập (ADR-0005).
 *
 * KHÔNG đi qua storage adapter của oidc-provider: client được nạp tĩnh vào provider lúc boot
 * (lib/clients.js) và nạp lại sau mỗi lần CRUD. Client là dữ liệu quản trị, đổi vài lần một
 * năm — nạp tĩnh cho phép provider validate metadata ngay lúc khởi động thay vì lúc có request.
 *
 * client_secret KHÔNG lưu plaintext: cột client_secret_enc chứa bản AES-256-GCM, KEK derive
 * từ config.security.secret (lib/secretbox.js).
 */
class SsoClient extends Model {
    constructor(db) {
        super('sso_client', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            client_id: { datatype: DATATYPES.SHORT_STRING, required, unique: true, label: 'Client ID' },
            client_name: { datatype: DATATYPES.STRING, required, label: 'Tên ứng dụng' },
            // NULL với public client (SPA/native) — loại này không giữ được bí mật nên
            // không cấp secret, bảo vệ bằng PKCE.
            client_secret_enc: { datatype: DATATYPES.TEXT, label: 'Client secret (đã mã hoá)', importable: false },
            application_type: { datatype: DATATYPES.SHORT_STRING, required, label: 'Loại ứng dụng', default: "'web'" },
            token_endpoint_auth_method: { datatype: DATATYPES.SHORT_STRING, required, label: 'Xác thực client', default: "'client_secret_basic'" },
            // Chặn tài khoản App Member đăng nhập app nội bộ và ngược lại.
            allowed_account_types: { datatype: DATATYPES.JSONB, label: 'Loại tài khoản được phép' },
            // Permission user phải có mới vào được app này. NULL = mọi tài khoản hợp lệ.
            required_permission: { datatype: DATATYPES.SHORT_STRING, label: 'Quyền bắt buộc' },
            // App nội bộ (first party) bỏ qua màn consent — người dùng không cần "cho phép"
            // hệ thống của chính công ty đọc hồ sơ của họ.
            first_party: { datatype: DATATYPES.BOOLEAN, required, label: 'Ứng dụng nội bộ', default: true },
            post_logout_redirect_uris: { datatype: DATATYPES.JSONB, label: 'URL sau đăng xuất' },
            backchannel_logout_uri: { datatype: DATATYPES.STRING_LONG, label: 'Back-channel logout URI' },
            active: { datatype: DATATYPES.BOOLEAN, required, label: 'Hoạt động', default: true },
        }, db);
    }

    /** Bảng redirect_uri là model riêng (models/sso.client.redirect.uri.js) — lấy lazy. */
    get redirect_uris() {
        return this.db.getModel('sso.client.redirect.uri');
    }

    permissions() {
        return {
            read: auth.VIEW_CLIENT.id,
            write: auth.MANAGE_CLIENT.id,
        };
    }


    async write(args, opts) {
        if (args.token_endpoint_auth_method && !AUTH_METHODS.includes(args.token_endpoint_auth_method)) {
            throw new Error(`Cách xác thực client "${args.token_endpoint_auth_method}" không hợp lệ (${AUTH_METHODS.join(' | ')})`);
        }
        if (args.application_type && !APPLICATION_TYPES.includes(args.application_type)) {
            throw new Error(`Loại ứng dụng "${args.application_type}" không hợp lệ (${APPLICATION_TYPES.join(' | ')})`);
        }
        if (args.allowed_account_types !== undefined && args.allowed_account_types !== null) {
            const types = args.allowed_account_types;
            if (!Array.isArray(types) || !types.length) {
                throw new Error('allowed_account_types phải là mảng không rỗng');
            }
            const bad = types.filter((t) => !ACCOUNT_TYPES.includes(t));
            if (bad.length) {
                throw new Error(`Loại tài khoản không hợp lệ: ${bad.join(', ')} (${ACCOUNT_TYPES.join(' | ')})`);
            }
        }
        if (Array.isArray(args.post_logout_redirect_uris)) {
            args.post_logout_redirect_uris.forEach((u) => validateRedirectUri(u));
        }
        if (args.backchannel_logout_uri) {
            validateRedirectUri(args.backchannel_logout_uri, { allowInsecureLocalhost: true });
        }
        // client_id là danh tính đối ngoại, RP đã cấu hình cứng — đổi là làm chết mọi RP đang chạy.
        if (args.id && args.client_id) {
            const current = await this.findById(args.id, { fields: ['client_id'] });
            if (current && current.client_id !== args.client_id) {
                throw new Error('Không được đổi client_id sau khi tạo. Tạo client mới rồi chuyển RP sang.');
            }
        }
        // Stringify SAU khi validate — validate cần thấy mảng thật.
        return this._write(serializeJsonb(args), opts);
    }

    /** Danh sách redirect_uri của một client, dùng cho lib/clients.js và màn quản trị. */
    async get_redirect_uris(clientRowId) {
        const rows = await this.redirect_uris.search([['client_id', '=', clientRowId]], { fields: ['uri'] });
        return rows.map((r) => r.uri);
    }

    /** Thay toàn bộ danh sách redirect_uri. Validate từng URI trước khi ghi. */
    async set_redirect_uris(clientRowId, uris) {
        if (!Array.isArray(uris) || !uris.length) {
            throw new Error('Client phải có ít nhất 1 redirect_uri');
        }
        const seen = new Set();
        for (const uri of uris) {
            validateRedirectUri(uri);
            if (seen.has(uri)) { throw new Error(`redirect_uri "${uri}" bị khai báo trùng`); }
            seen.add(uri);
        }
        await this.redirect_uris.remove([['client_id', '=', clientRowId]]);
        for (const uri of seen) {
            await this.redirect_uris.write({ client_id: clientRowId, uri });
        }
        return [...seen];
    }
}

module.exports = SsoClient;
module.exports.ACCOUNT_TYPES = ACCOUNT_TYPES;
module.exports.AUTH_METHODS = AUTH_METHODS;
module.exports.APPLICATION_TYPES = APPLICATION_TYPES;
module.exports.JSONB_FIELDS = JSONB_FIELDS;
module.exports.serializeJsonb = serializeJsonb;

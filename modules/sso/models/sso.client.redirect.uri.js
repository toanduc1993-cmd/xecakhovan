const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { validate: validateRedirectUri } = require('../lib/redirect_uri');
const required = true;

/**
 * sso_client_redirect_uri — nơi RP được phép nhận authorization code.
 *
 * Tách thành model riêng (thay vì bảng con dựng trong constructor như account_role của model
 * user) để `db sync` / `db --init` nhìn thấy và tạo bảng. Bảng con khai trong constructor
 * KHÔNG nằm trong db.models nên không có đường nào dựng schema cho nó.
 *
 * Bảng riêng thay vì cột mảng trên sso_client: redirect_uri phải khớp TUYỆT ĐỐI khi cấp code,
 * tra bằng index rẻ hơn quét mảng, và mỗi lần thêm/bớt URI để lại vết trong audit log.
 */
class SsoClientRedirectUri extends Model {
    constructor(db) {
        super('sso_client_redirect_uri', {
            client_id: {
                pk: true,
                datatype: DATATYPES.INTEGER,
                // Chuỗi tên model: phân giải lazy nên không phụ thuộc thứ tự đăng ký.
                relationship: { model: 'sso.client', ondelete: 'CASCADE' },
                label: 'Ứng dụng',
            },
            uri: { pk: true, datatype: DATATYPES.STRING_LONG, required, label: 'Redirect URI' },
        }, db);
    }

    /**
     * Khai tường minh, KHÔNG để rơi về mặc định của base: `Model.permissions()` ở base gọi
     * `_base_permissions()` nhưng không return, nên model không override sẽ trả undefined —
     * để bảng này lộ ra route /model/* với quyền không xác định là mở đường cho người có
     * quyền chung sửa nơi authorization code được gửi tới.
     */
    permissions() {
        return {
            read: auth.VIEW_CLIENT.id,
            write: auth.MANAGE_CLIENT.id,
        };
    }

    async write(args, opts) {
        if (args.uri) { validateRedirectUri(args.uri) }
        return this._write(args, opts);
    }
}

module.exports = SsoClientRedirectUri;

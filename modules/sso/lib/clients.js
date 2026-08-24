/**
 * Nạp danh sách RP từ bảng sso_client vào oidc-provider.
 *
 * Client được nạp TĨNH lúc boot (config `clients`) thay vì qua storage adapter, vì:
 *  - client là dữ liệu quản trị, đổi vài lần một năm — không cần đọc DB mỗi request;
 *  - nạp tĩnh thì oidc-provider validate metadata NGAY lúc khởi động, sai cấu hình lộ ra
 *    ở log boot chứ không đợi tới lúc một RP thật gặp lỗi 500.
 * Đổi lại: mỗi lần CRUD client trên web quản trị phải dựng lại provider (xem lib/provider.js)
 * — và phải dựng lại ở MỌI tiến trình, không chỉ tiến trình phục vụ request quản trị. Việc
 * đó đi qua kênh pub/sub `sso:clients-changed` (lib/provider.listen/broadcast); thiếu nó thì
 * client mới chỉ tồn tại ở đúng một worker, các worker khác báo "client_id không tồn tại"
 * trong khi bảng sso_client có đủ.
 */
const secretbox = require('./secretbox');
const keys = require('./keys');
const { SCOPES } = require('./account');

// Chỉ authorization_code. KHÔNG implicit, KHÔNG password grant, KHÔNG client_credentials —
// mọi luồng đó đều đưa token đi qua chỗ không nên đi, hoặc bỏ qua sự có mặt của người dùng.
const RESPONSE_TYPES = ['code'];
const GRANT_TYPES = ['authorization_code', 'refresh_token'];

// Thuộc tính riêng của lilog. Phải khai báo ở configuration.extraClientMetadata.properties,
// nếu không oidc-provider sẽ LOẠI BỎ chúng khỏi metadata và checkClientAccess() luôn thấy
// undefined → mọi kiểm soát truy cập biến mất trong im lặng.
const EXTRA_PROPERTIES = ['allowed_account_types', 'required_permission', 'first_party'];

function toMetadata(row, redirectUris, appSecret) {
    if (!redirectUris.length) {
        throw new Error(`SSO client "${row.client_id}" không có redirect_uri nào — bỏ qua khi nạp`);
    }

    const isPublic = row.token_endpoint_auth_method === 'none';
    const meta = {
        client_id: row.client_id,
        client_name: row.client_name,
        application_type: row.application_type || 'web',
        token_endpoint_auth_method: row.token_endpoint_auth_method || 'client_secret_basic',
        redirect_uris: redirectUris,
        response_types: RESPONSE_TYPES,
        grant_types: GRANT_TYPES,
        scope: SCOPES.join(' '),
        post_logout_redirect_uris: Array.isArray(row.post_logout_redirect_uris) ? row.post_logout_redirect_uris : [],
        // Thuộc tính riêng — dùng ở lib/account.checkClientAccess và interaction.js.
        allowed_account_types: Array.isArray(row.allowed_account_types) ? row.allowed_account_types : null,
        required_permission: row.required_permission || null,
        first_party: row.first_party !== false,
    };

    if (row.backchannel_logout_uri) {
        meta.backchannel_logout_uri = row.backchannel_logout_uri;
        // Yêu cầu sid trong logout token: RP cần biết PHIÊN nào bị đăng xuất, không phải
        // đăng xuất người dùng khỏi mọi phiên của họ trên app đó.
        meta.backchannel_logout_session_required = true;
    }

    if (!isPublic) {
        if (!row.client_secret_enc) {
            throw new Error(`SSO client "${row.client_id}" dùng ${meta.token_endpoint_auth_method} nhưng chưa có client_secret`);
        }
        // Ném nếu KEK sai hoặc bản ghi bị sửa — sai ở đây phải làm client đó không nạp được,
        // chứ không phải nạp lên với secret rác rồi RP xác thực thất bại khó hiểu.
        meta.client_secret = secretbox.open(appSecret, row.client_secret_enc);
    } else if (row.client_secret_enc) {
        throw new Error(`SSO client "${row.client_id}" là public client (auth_method=none) nhưng lại có client_secret — cấu hình mâu thuẫn`);
    }

    return meta;
}

/**
 * Đọc mọi client đang bật. Client hỏng cấu hình bị BỎ QUA kèm log lỗi thay vì làm sập boot:
 * một RP khai sai không được kéo theo mọi RP khác ngừng đăng nhập.
 */
async function loadAll(app) {
    const { secret } = keys.fromConfig(app.config);
    const Client = app.db.getModel('sso.client');
    const rows = await Client.search([['active', '=', true]], { limit: 500 });

    const out = [];
    for (const row of rows) {
        try {
            const uris = await Client.get_redirect_uris(row.id);
            out.push(toMetadata(row, uris, secret));
        } catch (e) {
            app.logger.error({ err: e.message, client_id: row.client_id },
                'SSO: bỏ qua client cấu hình sai khi nạp vào provider');
        }
    }
    app.logger.info({ count: out.length, total: rows.length }, 'SSO: đã nạp client');
    return out;
}

module.exports = { loadAll, toMetadata, EXTRA_PROPERTIES, RESPONSE_TYPES, GRANT_TYPES };

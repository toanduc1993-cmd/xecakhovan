/**
 * Module SSO (ADR-0005) — lilog làm OpenID Provider cho các app khác.
 *
 * 1) account.sso_sub — định danh đối ngoại của người dùng (claim `sub` trong IdToken).
 *    KHÔNG dùng account.id làm `sub`: id là serial, lộ ra ngoài cho app bên thứ ba là để lộ
 *    quy mô hệ thống và cho phép dò tài khoản. UUID ngẫu nhiên cắt hẳn suy luận đó.
 *    DEFAULT gen_random_uuid() nên Postgres điền sẵn cho mọi hàng cũ NGAY TRONG DDL —
 *    migration này không đụng tới dữ liệu, không backfill.
 *
 * 2) sso_client / sso_client_redirect_uri — danh sách app RP được phép dùng tài khoản lilog.
 *    client_secret lưu ở dạng đã mã hoá AES-256-GCM (modules/sso/lib/secretbox.js), KEK derive
 *    từ config.security.secret — không có secret plaintext nào nằm trong DB.
 *
 * Cột/bảng ở đây phải khớp với model modules/sso/models/sso.client.js và khai báo sso_sub
 * trong modules/system/models/user.js: `db sync` sẽ DROP mọi cột có trong DB mà model không
 * khai báo.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');

    // gen_random_uuid() là hàm lõi từ PostgreSQL 13. Giữ pgcrypto cho môi trường cũ hơn;
    // ifNotExists nên chạy lại vô hại, và nếu role không có quyền tạo extension mà server
    // đã là PG13+ thì bỏ dòng này đi vẫn chạy đúng.
    pgm.createExtension('pgcrypto', { ifNotExists: true });

    pgm.addColumns('account', {
        sso_sub: { type: 'uuid', notNull: true, default: pgm.func('gen_random_uuid()') },
    }, { ifNotExists: true });
    // findAccount() tra theo sso_sub ở mỗi lần cấp token → index bắt buộc.
    // UNIQUE vì `sub` phải định danh duy nhất một chủ thể.
    pgm.createIndex('account', 'sso_sub', { unique: true, name: 'uq_account_sso_sub', ifNotExists: true });

    pgm.createTable('sso_client', {
        id: 'id',
        client_id: { type: 'varchar(50)', notNull: true, unique: true },
        client_name: { type: 'varchar(250)', notNull: true },
        // NULL với public client (SPA/native): loại này không giữ được bí mật nên không cấp
        // secret, bảo vệ bằng PKCE.
        client_secret_enc: { type: 'text' },
        application_type: { type: 'varchar(50)', notNull: true, default: 'web' },
        token_endpoint_auth_method: { type: 'varchar(50)', notNull: true, default: 'client_secret_basic' },
        // Chặn tài khoản App Member đăng nhập app nội bộ và ngược lại.
        allowed_account_types: { type: 'jsonb' },
        // Permission user phải có mới vào được app này. NULL = mọi tài khoản hợp lệ.
        required_permission: { type: 'varchar(50)' },
        // App nội bộ bỏ qua màn consent — không bắt nhân viên "cho phép" hệ thống của chính
        // công ty đọc hồ sơ của họ.
        first_party: { type: 'boolean', notNull: true, default: true },
        post_logout_redirect_uris: { type: 'jsonb' },
        backchannel_logout_uri: { type: 'varchar(1250)' },
        active: { type: 'boolean', notNull: true, default: true },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    }, { ifNotExists: true });
    pgm.createIndex('sso_client', 'created_at', { name: 'idx_sso_client_created_at', ifNotExists: true });

    // Bảng riêng thay vì cột mảng: redirect_uri phải khớp TUYỆT ĐỐI khi cấp code, tra bằng
    // index rẻ hơn quét mảng, và mỗi lần thêm/bớt URI để lại vết trong audit log của model.
    pgm.createTable('sso_client_redirect_uri', {
        client_id: { type: 'integer', notNull: true, references: 'sso_client', onDelete: 'CASCADE' },
        uri: { type: 'varchar(1250)', notNull: true },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    }, { ifNotExists: true });
    // PK (client_id, uri) đã index sẵn client_id ở cột trái nhất — không cần index riêng.
    pgm.addConstraint('sso_client_redirect_uri', 'pk_sso_client_redirect_uri', {
        primaryKey: ['client_id', 'uri'],
    });
};

exports.down = (pgm) => {
    pgm.dropTable('sso_client_redirect_uri', { ifExists: true });
    pgm.dropTable('sso_client', { ifExists: true });
    pgm.dropIndex('account', 'sso_sub', { name: 'uq_account_sso_sub', ifExists: true });
    pgm.dropColumns('account', ['sso_sub'], { ifExists: true });
};

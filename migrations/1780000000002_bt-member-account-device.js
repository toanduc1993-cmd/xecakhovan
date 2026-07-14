/**
 * ADR-0001 — Xác thực thành viên: user (account) liên kết wh.customer.
 *  - bt_member_account: ánh xạ 1-1 account(user) ↔ wh_customer + nhóm + khu vực đang chọn + ép đổi MK.
 *  - bt_member_device: FCM device token theo member (push notification, ADR §3.7 plan).
 * Integer PK theo ngoại lệ ADR-0002.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');

    pgm.createTable('bt_member_account', {
        id: 'id',
        user_id: { type: 'integer', notNull: true, unique: true, references: 'account', onDelete: 'CASCADE' },
        customer_id: { type: 'integer', notNull: true, references: 'wh_customer' },
        group_id: { type: 'integer', references: 'sale_customer_group' }, // nhóm thành viên (N1–N4 → group thực)
        current_region_id: { type: 'integer', references: 'bt_region' },  // khu vực đang chọn
        must_change_password: { type: 'boolean', notNull: true, default: true }, // ép đổi MK lần đầu (ACC-03)
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('bt_member_account', 'customer_id');
    pgm.createIndex('bt_member_account', 'created_at');

    pgm.createTable('bt_member_device', {
        id: 'id',
        customer_id: { type: 'integer', notNull: true, references: 'wh_customer', onDelete: 'CASCADE' },
        token: { type: 'varchar(255)', notNull: true, unique: true }, // FCM registration token
        platform: { type: 'varchar(20)' }, // android | ios
        enabled: { type: 'boolean', notNull: true, default: true },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('bt_member_device', 'customer_id');
    pgm.createIndex('bt_member_device', 'created_at');
};

exports.down = (pgm) => {
    pgm.dropTable('bt_member_device');
    pgm.dropTable('bt_member_account');
};

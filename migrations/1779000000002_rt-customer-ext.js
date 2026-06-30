/**
 * DMS · Quản lý điểm bán — rt_customer_ext: hồ sơ điểm bán mở rộng (1-1 với wh_customer).
 * Giữ các trường DMS KHÔNG có sẵn trên wh_customer (theo khach_hang.xlsx): loại KH, trạng thái,
 * địa chỉ giao hàng, khu vực, người liên hệ, chức vụ. Tách riêng để không đụng model dùng chung.
 * Khớp models/rt.customer.ext.js. customer unique (1-1), xoá KH → xoá ext.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');
    pgm.createTable('rt_customer_ext', {
        id: 'id',
        customer: { type: 'integer', notNull: true, unique: true, references: 'wh_customer', onDelete: 'CASCADE' },
        customer_type: { type: 'varchar(100)' },
        status: { type: 'varchar(50)', notNull: true, default: 'active' },
        delivery_address: { type: 'varchar(1250)' },
        area: { type: 'varchar(100)' },
        contact_name: { type: 'varchar(250)' },
        contact_title: { type: 'varchar(100)' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
};

exports.down = (pgm) => {
    pgm.dropTable('rt_customer_ext');
};

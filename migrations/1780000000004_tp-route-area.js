/**
 * Tuyến giao hàng — khai báo theo VÙNG ĐỊA CHỈ (thay cho gán tuyến theo khách hàng).
 *  - Bảng mới `tp_route_area`: (route, province_id, ward_id) — ward_id NULL = cả tỉnh.
 *  - Bỏ huyện (VN từ 1.7.2025).
 *  - Cột `wh_customer.route` GIỮ TẠM (deprecate mềm) — sẽ drop ở migration Contract sau.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.createTable('tp_route_area', {
        id: 'id',
        route: { type: 'integer', notNull: true, references: 'tp_route', onDelete: 'CASCADE' },
        province_id: { type: 'integer', notNull: true },
        ward_id: { type: 'integer' },
        active: { type: 'boolean', notNull: true, default: true },
        created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
        updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    });
    pgm.addConstraint('tp_route_area', 'tp_route_area_uniq', {
        unique: ['route', 'province_id', 'ward_id'],
    });
    pgm.createIndex('tp_route_area', ['province_id', 'ward_id']);
    pgm.createIndex('tp_route_area', 'route');
};

exports.down = (pgm) => {
    pgm.dropTable('tp_route_area');
};

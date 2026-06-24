/**
 * Realign wh_customer (TechLead):
 *  - Nhóm thành viên đã quản lý ở sale_customer_group(.member) → bỏ cột trùng nhom_member/member_sub_type.
 *  - Toạ độ điểm bán gắn ở res.address (lat/lng) → bỏ cột lat/lng trực tiếp trên wh_customer.
 *  - Giữ created_by_saleman (truy vết CVKD tạo).
 * Pilot: KHÔNG di trú dữ liệu nhóm cũ (gán lại qua màn quản lý nhóm KH); KH tạo từ App nay
 * bắt buộc gắn res.address chuẩn (ward_id) — toạ độ lưu trên address.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.dropIndex('wh_customer', 'nhom_member', { ifExists: true });
    pgm.dropColumn('wh_customer', ['nhom_member', 'member_sub_type', 'lat', 'lng'], { ifExists: true });
};

exports.down = (pgm) => {
    pgm.addColumn('wh_customer', {
        nhom_member: { type: 'varchar(5)' },
        member_sub_type: { type: 'varchar(20)' },
        lat: { type: 'double precision' },
        lng: { type: 'double precision' },
    });
    pgm.createIndex('wh_customer', 'nhom_member', { where: 'nhom_member IS NOT NULL' });
};

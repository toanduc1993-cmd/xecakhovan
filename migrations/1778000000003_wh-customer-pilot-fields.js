/**
 * R-BE-4 (Pilot) — Mở rộng wh_customer cho phân nhóm thành viên + truy vết người tạo (K4).
 * nhom_member N1..N4, member_sub_type (GT/Horeca/Sỉ nhỏ/Affiliate/Rượu), created_by_saleman → account.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('wh_customer', {
        nhom_member: { type: 'varchar(5)' },
        member_sub_type: { type: 'varchar(20)' },
        created_by_saleman: { type: 'integer' },
    });
    pgm.createIndex('wh_customer', 'created_by_saleman', { where: 'created_by_saleman IS NOT NULL' });
    pgm.createIndex('wh_customer', 'nhom_member', { where: 'nhom_member IS NOT NULL' });
};

exports.down = (pgm) => {
    pgm.dropColumn('wh_customer', ['nhom_member', 'member_sub_type', 'created_by_saleman']);
};

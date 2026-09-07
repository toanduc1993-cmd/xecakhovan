/**
 * C2 (đợt 2 yêu cầu KH — DMS) — Loại điểm bán BTNET / VNPOST trên rt_customer_ext:
 *   pos_type      'btnet' | 'vnpost' — nullable, KHÔNG seed (rỗng ⇒ btnet khi đọc). VNPOST vào qua import.
 *   external_code mã đơn vị VNPOST 6 số — KHOÁ GHÉP tồn kho btcom26 (C3). Chỉ dùng khi pos_type='vnpost';
 *                 unique trong phạm vi vnpost (index partial). Không ép vào wh_customer.code.
 * Chỉ thêm cột + index, an toàn chạy lại (ifNotExists).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumns('rt_customer_ext', {
        pos_type: { type: 'varchar(50)' },
        external_code: { type: 'varchar(50)' },
    }, { ifNotExists: true });
    pgm.createIndex('rt_customer_ext', ['external_code'], {
        name: 'rt_customer_ext_vnpost_external_code_key',
        unique: true,
        where: "pos_type = 'vnpost' AND external_code IS NOT NULL",
        ifNotExists: true,
    });
    pgm.createIndex('rt_customer_ext', ['pos_type'], { name: 'rt_customer_ext_pos_type_idx', ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropIndex('rt_customer_ext', ['pos_type'], { name: 'rt_customer_ext_pos_type_idx', ifExists: true });
    pgm.dropIndex('rt_customer_ext', ['external_code'], { name: 'rt_customer_ext_vnpost_external_code_key', ifExists: true });
    pgm.dropColumns('rt_customer_ext', ['pos_type', 'external_code'], { ifExists: true });
};

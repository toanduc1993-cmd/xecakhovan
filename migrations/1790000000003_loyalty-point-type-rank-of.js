/**
 * Loyalty — nối loại điểm XÉT HẠNG với loại điểm TIÊU DÙNG tương ứng.
 *
 * Trước đó việc ghép cặp dựa vào quy ước mã (<mã>_XH), là thứ gãy im lặng khi ai đó
 * đổi mã: màn thành viên vẫn hiện dòng nhưng mất cột điểm xét hạng và mất hạng, không
 * có lỗi nào báo. `rank_of` biến sợi dây đó thành FK thật.
 *
 * Chiều trỏ: loại RANK trỏ về loại SPEND của nó (rank_of = id loại tiêu dùng).
 * NULL = chưa nối (loại tiêu dùng luôn NULL).
 *
 * ON DELETE SET NULL chứ không CASCADE: xoá loại điểm tiêu dùng không được kéo theo
 * cả sổ cái xét hạng.
 *
 * KHÔNG backfill ở đây (migration không vá dữ liệu) — cặp đang có được nối bởi
 * scripts/split_rank_point_type.js ở chế độ resume.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('loyalty_point_type', {
        rank_of: {
            type: 'integer',
            notNull: false,
            references: 'loyalty_point_type',
            onDelete: 'SET NULL',
        },
    });
    pgm.createIndex('loyalty_point_type', 'rank_of', {
        name: 'idx_loyalty_point_type_rank_of',
        where: 'rank_of IS NOT NULL',
    });
};

exports.down = (pgm) => {
    pgm.dropIndex('loyalty_point_type', 'rank_of', { name: 'idx_loyalty_point_type_rank_of' });
    pgm.dropColumn('loyalty_point_type', 'rank_of');
};

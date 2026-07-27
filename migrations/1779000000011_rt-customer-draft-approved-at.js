/**
 * Lịch sử phê duyệt — rt_customer_draft thêm approved_at (thời điểm duyệt/từ chối).
 * Cho nhất quán với rt_offroute (đã có cột này). KHÔNG dùng updated_at làm mốc duyệt
 * vì nó bị ghi đè bởi MỌI lần write. Khớp models/rt.customer.draft.js.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumns('rt_customer_draft', {
        approved_at: { type: 'timestamptz' },
    });
};

exports.down = (pgm) => {
    pgm.dropColumns('rt_customer_draft', ['approved_at']);
};

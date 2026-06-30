/**
 * E-BE-8 — Thêm reject_reason cho rt_offroute & rt_customer_draft (lý do từ chối khi duyệt).
 * Hiển thị lại cho App qua sync_delta.approvals (customer_draft.reason).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('rt_offroute', { reject_reason: { type: 'varchar(1250)' } });
    pgm.addColumn('rt_customer_draft', { reject_reason: { type: 'varchar(1250)' } });
};

exports.down = (pgm) => {
    pgm.dropColumn('rt_offroute', 'reject_reason');
    pgm.dropColumn('rt_customer_draft', 'reject_reason');
};

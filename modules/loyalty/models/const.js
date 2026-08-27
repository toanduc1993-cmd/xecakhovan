const TRIGGERS = {
    ORDER_CREATED:      'order_created',
    BIRTHDAY:           'birthday',
    ESTABLISHED_DATE:   'established_date',
    MEMBER_ANNIVERSARY: 'member_anniversary',
    MANUAL:             'manual',
};

// Payment status của transaction điểm.
//   PAID    — không gắn với đơn hàng cần thanh toán (anniversary, manual, ...).
//   AWAIT   — đơn hàng chưa thanh toán.
//   PARTIAL — đơn hàng đã thanh toán 1 phần.
//   COMPLETED — đơn hàng đã thanh toán đủ.
const PAYMENT_STATUS = {
    PAID:      'paid',
    AWAIT:     'await',
    PARTIAL:   'partial',
    COMPLETED: 'completed',
};

// Map từ sale_order.payment_status → loyalty PAYMENT_STATUS.
const SALE_PAYMENT_STATUS_MAP = {
    1:  PAYMENT_STATUS.AWAIT,
    20: PAYMENT_STATUS.PARTIAL,
    80: PAYMENT_STATUS.COMPLETED,
};

// Phân loại loại điểm (loyalty_point_type.kind).
//   SPEND — điểm tiêu dùng: đổi quà, trừ vào đơn.
//   RANK  — điểm xét hạng: chỉ dùng xếp hạng thành viên, KHÔNG tiêu được.
// Sổ cái điểm xét hạng là SUM(points) thuần — remaining/FEFO/maturity/expiry vô nghĩa ở đó.
const POINT_KIND = {
    SPEND: 'spend',
    RANK:  'rank',
};

/** @param {{kind?: string}} pt bản ghi loyalty.point.type */
function is_rank(pt) {
    return !!pt && pt.kind === POINT_KIND.RANK;
}

const CONDITIONS_LOGIC = {
    AND: 'AND',
    OR:  'OR',
};

const REASONS = {
    PROGRAM_AWARD:        'program_award',
    MANUAL_ADJUST:        'manual_adjust',
    REDEEM:               'redeem',
    RETURN_DEDUCT:        'return_deduct',
    EXPIRY_DEDUCT:        'expiry_deduct',
    INACTIVITY_CLEAR:     'inactivity_clear',
    ORDER_PAYMENT:        'order_payment',
    ORDER_PAYMENT_REFUND: 'order_payment_refund',
};

module.exports = {
    TRIGGERS,
    POINT_KIND,
    is_rank,
    CONDITIONS_LOGIC,
    REASONS,
    PAYMENT_STATUS,
    SALE_PAYMENT_STATUS_MAP,
};

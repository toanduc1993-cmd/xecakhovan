const TRIGGERS = {
    ORDER_CREATED:    'order_created',
    BIRTHDAY:         'birthday',
    ESTABLISHED_DATE: 'established_date',
    MANUAL:           'manual',
};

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
    ORDER_PAYMENT:        'order_payment',
    ORDER_PAYMENT_REFUND: 'order_payment_refund',
};

module.exports = {
    TRIGGERS,
    CONDITIONS_LOGIC,
    REASONS,
};

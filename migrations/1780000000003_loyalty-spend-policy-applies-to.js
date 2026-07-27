/**
 * Loyalty spend policy — scope hẹp:
 *  - Thêm cột `applies_to` ('all_spend' | 'specific_rewards') trên loyalty_spend_policy.
 *      + 'all_spend' (default): áp cho MỌI lần tiêu điểm (đổi quà + trừ vào đơn).
 *      + 'specific_rewards': chỉ áp cho các quà được liệt kê ở bảng bridge, chỉ khi đổi quà.
 *  - Tạo bảng bridge N-N `loyalty_spend_policy_reward` (policy, reward_item).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('loyalty_spend_policy', {
        applies_to: {
            type: 'varchar(32)',
            notNull: true,
            default: 'all_spend',
        },
    });

    pgm.createTable('loyalty_spend_policy_reward', {
        id: 'id',
        policy: { type: 'integer', notNull: true, references: 'loyalty_spend_policy', onDelete: 'CASCADE' },
        reward_item: { type: 'integer', notNull: true, references: 'loyalty_reward_item', onDelete: 'CASCADE' },
        created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
        updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    });
    pgm.addConstraint('loyalty_spend_policy_reward', 'loyalty_spend_policy_reward_uniq', {
        unique: ['policy', 'reward_item'],
    });
    pgm.createIndex('loyalty_spend_policy_reward', 'policy');
    pgm.createIndex('loyalty_spend_policy_reward', 'reward_item');
};

exports.down = (pgm) => {
    pgm.dropTable('loyalty_spend_policy_reward');
    pgm.dropColumn('loyalty_spend_policy', 'applies_to');
};
